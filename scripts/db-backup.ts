#!/usr/bin/env bun
/**
 * PostgreSQL backup with a verified restore.
 *
 *   bun scripts/db-backup.ts backup --container=<pg container> --database=finance_os \
 *     --user=finance_os --out=/secure/backups
 *   bun scripts/db-backup.ts verify --container=<pg container> --user=finance_os \
 *     --dump=/secure/backups/finance_os-<timestamp>.dump
 *
 * `backup` runs pg_dump (custom format) inside the PostgreSQL container, so no
 * password or client tools are needed on the host, and writes next to the
 * dump: a SHA-256 checksum and a manifest with the exact row count of every
 * table, the applied migrations and the append-only triggers, read before
 * and after the dump (a backup taken under live writes records both).
 *
 * `verify` restores the dump into a scratch database on the given server and
 * checks it: checksum, pg_restore exit code, row counts within the manifest's
 * before/after range, migrations, append-only triggers and the hash chain of
 * the decision journal recomputed from the restored rows. It drops the scratch
 * database afterwards and writes a `.verify.json` report. A backup counts as
 * usable only once `verify` has passed: creating the dump proves nothing.
 *
 * `verify` also recomputes the content hash of every restored ledger
 * transaction (`ledger_hashes`). Both commands keep `backup-status.json` in
 * the output directory (latest backup, latest verification) for the
 * ops-alerts monitor, and with `--record` append the run to `ops_backup_run`
 * in the source database, which production health alerts on.
 *
 *   bun scripts/db-backup.ts drill --container=<pg container> --user=finance_os \
 *     --database-url=postgres://…/<any database> --out=/tmp/finance-os-drill
 *
 * `drill` is the automated restore drill (CI runs it against its PostgreSQL):
 * it creates a disposable database, applies the migrations, writes a ledger,
 * a hash-chained decision journal and a graph journal, backs it up, verifies
 * the restore (counts, triggers, decision chain, ledger hashes), proves the
 * verification rejects a corrupted copy of the dump, and drops everything.
 *
 *   bun scripts/db-backup.ts basebackup --container=<pg container> --user=finance_os \
 *     --out=/secure/backups
 *
 * `basebackup` writes a physical base backup (`pg_basebackup`, tar, gzip,
 * with the WAL needed for consistency): with the WAL archive it is the
 * starting point of a point-in-time restore (docs/operations.md). It verifies
 * the new backup, keeps the newest `--retain` (default 2) base backups of the
 * output directory and prunes the archived WAL older than the oldest one kept
 * (`pg_archivecleanup -x .gz`), so the archive stays bounded.
 *
 * Dumps contain personal financial data: the output directory must be outside
 * the repository; files are owner-only and never overwritten.
 */
import { createHash } from 'node:crypto'
import { copyFile, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { createDbClient } from '../packages/db/src/client'
import { createDecisionRepository, verifyEpisodeRows } from '../packages/db/src/decision/repository'
import {
  createLedgerRepository,
  transactionContentHash,
  type LedgerTransactionInput,
} from '../packages/db/src/ledger/repository'
import { runMigrations } from '../packages/db/src/migrate'
import { createGraphJournalRepository } from '../packages/db/src/research/repository'
import {
  CliError,
  fileTimestamp,
  parseCliArgs,
  prepareOutputDirectory,
  singleValue,
  writePrivateFile,
} from './exports/cli-support'

type TableCounts = Record<string, number>

export type BackupManifest = {
  format: 'finance-os-pg-backup/1'
  createdAt: string
  database: string
  serverVersion: string
  dumpFile: string
  sizeBytes: number
  sha256: string
  /** Exact counts read before and after the dump. */
  counts: { before: TableCounts; after: TableCounts }
  migrations: { count: number; lastHash: string | null }
  appendOnlyTriggers: number
  decisionEpisodes: number
  /** Hash of the latest decision episode: an anchor of the journal outside the database. */
  decisionChainHead: string | null
}

export type VerifyCheck = { check: string; passed: boolean; detail: string }

const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/
const CONTAINER = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/

const required = (value: string | null, name: string, pattern: RegExp) => {
  if (!value || !pattern.test(value)) {
    throw new CliError(`--${name} is required and must be a plain identifier.`)
  }
  return value
}

/** Streams a child output into a file chunk by chunk (large dumps never sit in memory). */
const drainToFile = async (stream: ReadableStream<Uint8Array>, path: string) => {
  const sink = Bun.file(path).writer()
  for await (const chunk of stream) {
    sink.write(chunk)
    await sink.flush()
  }
  await sink.end()
  return ''
}

const run = async (command: string[], options: { stdin?: Blob; stdoutFile?: string } = {}) => {
  const child = Bun.spawn(command, {
    stdin: options.stdin ?? 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const stdoutPromise = options.stdoutFile
    ? drainToFile(child.stdout, options.stdoutFile)
    : new Response(child.stdout).text()
  const [stdout, stderr, exitCode] = await Promise.all([
    stdoutPromise,
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, exitCode }
}

const psql = async (container: string, user: string, database: string, sql: string) => {
  const result = await run([
    'docker',
    'exec',
    container,
    'psql',
    '-X',
    '-At',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    user,
    '-d',
    database,
    '-c',
    sql,
  ])
  if (result.exitCode !== 0) {
    throw new CliError(`psql failed (${result.exitCode}): ${result.stderr.trim().slice(0, 300)}`, 1)
  }
  return result.stdout.trim()
}

/** SQL string literal (single quotes doubled); values here are generated, never user text. */
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`

export type BackupStatus = {
  format: 'finance-os-backup-status/1'
  latestBackup?: { completedAt: string; dumpFile: string; database: string }
  latestVerify?: { completedAt: string; dumpFile: string; passed: boolean }
}

/** `backup-status.json` next to the dumps: the latest backup and verification (read by ops-alerts). */
export const updateBackupStatus = async (
  directory: string,
  patch: Omit<BackupStatus, 'format'>
): Promise<BackupStatus> => {
  const path = join(directory, 'backup-status.json')
  let current: BackupStatus = { format: 'finance-os-backup-status/1' }
  try {
    current = { ...current, ...(JSON.parse(await readFile(path, 'utf8')) as BackupStatus) }
  } catch {
    // First run, or an unreadable file: rewritten below.
  }
  const next: BackupStatus = { ...current, ...patch, format: 'finance-os-backup-status/1' }
  const temporary = `${path}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
  await rename(temporary, path)
  return next
}

/**
 * Appends the run to `ops_backup_run` in the source database. Fail soft: the
 * backup or verification already happened; only the record is missing, which
 * production health then reports as an old backup.
 */
const recordRun = async (
  container: string,
  user: string,
  database: string,
  run: {
    kind: 'backup' | 'verify'
    passed: boolean
    dumpFile: string
    completedAt: Date
    detail: Record<string, unknown>
  }
) => {
  try {
    await psql(
      container,
      user,
      database,
      `insert into ops_backup_run (kind, passed, dump_file, detail, completed_at) values (${literal(run.kind)}, ${run.passed}, ${literal(run.dumpFile)}, ${literal(JSON.stringify(run.detail))}::jsonb, ${literal(run.completedAt.toISOString())}::timestamptz)`
    )
    return true
  } catch (error) {
    console.error(
      `warning: the ${run.kind} run could not be recorded in ${database}: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown error'}`
    )
    return false
  }
}

const COUNTS_SQL = `
select table_schema || '.' || table_name || '|' ||
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables
where table_type = 'BASE TABLE' and table_schema in ('public', 'drizzle')
order by 1`

export const parseCounts = (output: string): TableCounts =>
  Object.fromEntries(
    output
      .split('\n')
      .filter(Boolean)
      .map(line => {
        const [table, count] = line.split('|')
        return [table ?? '', Number(count)]
      })
  )

const readState = async (container: string, user: string, database: string) => {
  const [counts, migrations, triggers, version, chainHead] = await Promise.all([
    psql(container, user, database, COUNTS_SQL),
    psql(
      container,
      user,
      database,
      `select count(*) || '|' || coalesce((select hash from drizzle.__drizzle_migrations order by created_at desc, id desc limit 1), '') from drizzle.__drizzle_migrations`
    ).catch(() => '0|'),
    psql(
      container,
      user,
      database,
      `select count(*) from pg_trigger where not tgisinternal and tgname like '%\\_append\\_only' escape '\\'`
    ),
    psql(container, user, database, 'show server_version'),
    psql(
      container,
      user,
      database,
      "select coalesce((select hash from decision_episode order by recorded_at desc, id desc limit 1), '')"
    ).catch(() => ''),
  ])
  const [migrationCount, lastHash] = migrations.split('|')
  return {
    counts: parseCounts(counts),
    migrations: { count: Number(migrationCount), lastHash: lastHash ? lastHash : null },
    appendOnlyTriggers: Number(triggers),
    serverVersion: version,
    chainHead: chainHead ? chainHead : null,
  }
}

const sha256File = async (path: string) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')

export const backup = async (input: {
  container: string
  database: string
  user: string
  out: string
  now?: Date
  /** Append the run to `ops_backup_run` in the backed-up database. */
  record?: boolean
}) => {
  const directory = await prepareOutputDirectory(input.out)
  const stamp = fileTimestamp(input.now ?? new Date())
  const dumpName = `${input.database}-${stamp}.dump`
  const dumpPath = join(directory, dumpName)
  // Reserve the name owner-only; pg_dump output then replaces the empty file.
  await writePrivateFile(directory, dumpName, '')

  const before = await readState(input.container, input.user, input.database)
  const dump = await run(
    [
      'docker',
      'exec',
      input.container,
      'pg_dump',
      '-U',
      input.user,
      '-d',
      input.database,
      '-Fc',
      '-Z',
      '6',
    ],
    { stdoutFile: dumpPath }
  )
  if (dump.exitCode !== 0) {
    throw new CliError(`pg_dump failed (${dump.exitCode}): ${dump.stderr.trim().slice(0, 300)}`, 1)
  }
  const after = await readState(input.container, input.user, input.database)
  const sizeBytes = (await stat(dumpPath)).size
  const sha256 = await sha256File(dumpPath)
  const manifest: BackupManifest = {
    format: 'finance-os-pg-backup/1',
    createdAt: (input.now ?? new Date()).toISOString(),
    database: input.database,
    serverVersion: after.serverVersion,
    dumpFile: dumpName,
    sizeBytes,
    sha256,
    counts: { before: before.counts, after: after.counts },
    migrations: after.migrations,
    appendOnlyTriggers: after.appendOnlyTriggers,
    decisionEpisodes: after.counts['public.decision_episode'] ?? 0,
    decisionChainHead: after.chainHead,
  }
  await writePrivateFile(directory, `${dumpName}.sha256`, `${sha256}  ${dumpName}\n`)
  await updateBackupStatus(directory, {
    latestBackup: { completedAt: manifest.createdAt, dumpFile: dumpName, database: input.database },
  })
  if (input.record) {
    await recordRun(input.container, input.user, input.database, {
      kind: 'backup',
      passed: true,
      dumpFile: dumpName,
      completedAt: new Date(manifest.createdAt),
      detail: {
        sizeBytes,
        sha256Prefix: sha256.slice(0, 12),
        tables: Object.keys(after.counts).length,
      },
    })
  }
  await writePrivateFile(
    directory,
    `${dumpName}.manifest.json`,
    `${JSON.stringify(manifest, null, 2)}\n`
  )
  return { dumpPath, manifest }
}

/** Restored counts must lie between the counts read before and after the dump. */
export const compareCounts = (manifest: BackupManifest, restored: TableCounts): VerifyCheck[] => {
  const tables = [
    ...new Set([...Object.keys(manifest.counts.after), ...Object.keys(restored)]),
  ].sort()
  return tables.map(table => {
    const low = Math.min(manifest.counts.before[table] ?? 0, manifest.counts.after[table] ?? 0)
    const high = Math.max(manifest.counts.before[table] ?? 0, manifest.counts.after[table] ?? 0)
    const count = restored[table]
    const passed =
      count !== undefined && count >= low && count <= high && table in manifest.counts.after
    return {
      check: `rows:${table}`,
      passed,
      detail: `${count ?? 'missing'} restored, expected ${low === high ? low : `${low}-${high}`}`,
    }
  })
}

type JsonEpisode = {
  id: string
  kind: 'cycle' | 'flash' | 'replay'
  trigger: Record<string, unknown>
  decided_at: string
  knowledge_watermark: string
  engine_version: string
  code_commit: string | null
  policy_version_id: number | null
  household_profile_version_id: number | null
  rules: Array<{ ruleKey: string; version: number }>
  graph_snapshot_id: string | null
  inputs: Record<string, unknown>
  candidates: unknown[]
  decision: Record<string, unknown>
  risk_gate: Record<string, unknown>
  graph_results: Record<string, unknown> | null
  data_quality: Record<string, unknown>
  prev_hash: string | null
  hash: string
  recorded_at: string
}

type JsonRecommendation = {
  id: string
  episode_id: string
  book: 'core' | 'satellite'
  action: string
  wrapper: string | null
  account_id: string | null
  instrument_id: string | null
  amount_eur: string | null
  priority: number
  payload: Record<string, unknown>
  review_at: string | null
  expires_at: string | null
}

type EpisodeRows = Parameters<typeof verifyEpisodeRows>[0]
type RecommendationRows = Parameters<typeof verifyEpisodeRows>[1]

/** Recomputes the decision journal's hash chain from the restored rows. */
const verifyRestoredChain = async (container: string, user: string, database: string) => {
  const episodes = JSON.parse(
    await psql(
      container,
      user,
      database,
      `select coalesce(json_agg(e order by e.recorded_at, e.id), '[]') from decision_episode e`
    )
  ) as JsonEpisode[]
  const recommendations = JSON.parse(
    await psql(
      container,
      user,
      database,
      `select coalesce(json_agg(json_build_object('id', r.id, 'episode_id', r.episode_id, 'book', r.book, 'action', r.action, 'wrapper', r.wrapper, 'account_id', r.account_id, 'instrument_id', r.instrument_id, 'amount_eur', r.amount_eur::text, 'priority', r.priority, 'payload', r.payload, 'review_at', r.review_at::text, 'expires_at', r.expires_at)), '[]') from decision_recommendation r`
    )
  ) as JsonRecommendation[]
  // Only the fields the chain hashes are mapped; the casts bridge the JSON
  // export to the row types of the pure verifier.
  const episodeRows = episodes.map(episode => ({
    id: episode.id,
    kind: episode.kind,
    trigger: episode.trigger,
    decidedAt: new Date(episode.decided_at),
    knowledgeWatermark: new Date(episode.knowledge_watermark),
    engineVersion: episode.engine_version,
    codeCommit: episode.code_commit,
    policyVersionId: episode.policy_version_id,
    householdProfileVersionId: episode.household_profile_version_id,
    rules: episode.rules,
    graphSnapshotId: episode.graph_snapshot_id,
    inputs: episode.inputs,
    candidates: episode.candidates,
    decision: episode.decision,
    riskGate: episode.risk_gate,
    graphResults: episode.graph_results,
    dataQuality: episode.data_quality,
    prevHash: episode.prev_hash,
    hash: episode.hash,
    recordedAt: new Date(episode.recorded_at),
  })) as unknown as EpisodeRows
  const recommendationRows = recommendations.map(recommendation => ({
    id: recommendation.id,
    episodeId: recommendation.episode_id,
    book: recommendation.book,
    action: recommendation.action,
    wrapper: recommendation.wrapper,
    accountId: recommendation.account_id,
    instrumentId: recommendation.instrument_id,
    amountEur: recommendation.amount_eur,
    priority: recommendation.priority,
    payload: recommendation.payload,
    reviewAt: recommendation.review_at,
    expiresAt: recommendation.expires_at ? new Date(recommendation.expires_at) : null,
  })) as unknown as RecommendationRows
  return verifyEpisodeRows(episodeRows, recommendationRows)
}

type JsonTransaction = {
  content_hash: string
  account_id: string
  instrument_id: string | null
  kind: LedgerTransactionInput['kind']
  quantity: string | null
  unit_price: string | null
  gross_amount: string | null
  fees: string | null
  taxes: string | null
  currency: string
  counter_instrument_id: string | null
  counter_quantity: string | null
  occurred_at: string
  settled_at: string | null
  label: string | null
  category: string | null
  is_void: boolean
}

/** Recomputes the content hash of every restored ledger transaction (the ledger's own integrity). */
export const verifyLedgerHashes = async (container: string, user: string, database: string) => {
  const rows = JSON.parse(
    await psql(
      container,
      user,
      database,
      `select coalesce(json_agg(json_build_object('content_hash', t.content_hash, 'account_id', t.account_id, 'instrument_id', t.instrument_id, 'kind', t.kind, 'quantity', t.quantity::text, 'unit_price', t.unit_price::text, 'gross_amount', t.gross_amount::text, 'fees', t.fees::text, 'taxes', t.taxes::text, 'currency', t.currency, 'counter_instrument_id', t.counter_instrument_id, 'counter_quantity', t.counter_quantity::text, 'occurred_at', t.occurred_at, 'settled_at', t.settled_at, 'label', t.label, 'category', t.category, 'is_void', t.is_void)), '[]') from ledger_transaction t`
    )
  ) as JsonTransaction[]
  const mismatches = rows.filter(
    row =>
      transactionContentHash({
        sourceKey: '',
        source: 'manual',
        availableAt: new Date(0),
        accountId: row.account_id,
        instrumentId: row.instrument_id,
        kind: row.kind,
        quantity: row.quantity,
        unitPrice: row.unit_price,
        grossAmount: row.gross_amount,
        fees: row.fees,
        taxes: row.taxes,
        currency: row.currency,
        counterInstrumentId: row.counter_instrument_id,
        counterQuantity: row.counter_quantity,
        occurredAt: new Date(row.occurred_at),
        settledAt: row.settled_at ? new Date(row.settled_at) : null,
        label: row.label,
        category: row.category,
        isVoid: row.is_void,
      }) !== row.content_hash
  ).length
  return { checked: rows.length, mismatches }
}

export const verify = async (input: {
  container: string
  user: string
  dump: string
  keep?: boolean
  now?: Date
  /** Append the result to `ops_backup_run` in the database the dump came from. */
  record?: boolean
}) => {
  const manifestPath = `${input.dump}.manifest.json`
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BackupManifest
  const checks: VerifyCheck[] = []
  const sha256 = await sha256File(input.dump)
  checks.push({
    check: 'checksum',
    passed: sha256 === manifest.sha256,
    detail: sha256 === manifest.sha256 ? 'matches the manifest' : 'differs from the manifest',
  })

  const scratch = `restore_check_${fileTimestamp(input.now ?? new Date())
    .toLowerCase()
    .replaceAll('-', '_')}`
  await psql(input.container, input.user, 'postgres', `create database "${scratch}"`)
  try {
    const restore = await run(
      [
        'docker',
        'exec',
        '-i',
        input.container,
        'pg_restore',
        '-U',
        input.user,
        '-d',
        scratch,
        '--no-owner',
        '--exit-on-error',
      ],
      { stdin: Bun.file(input.dump) }
    )
    checks.push({
      check: 'pg_restore',
      passed: restore.exitCode === 0,
      detail: restore.exitCode === 0 ? 'exit 0' : restore.stderr.trim().slice(0, 300),
    })
    if (restore.exitCode === 0) {
      const restored = await readState(input.container, input.user, scratch)
      checks.push(...compareCounts(manifest, restored.counts))
      checks.push({
        check: 'migrations',
        passed:
          restored.migrations.count === manifest.migrations.count &&
          restored.migrations.lastHash === manifest.migrations.lastHash,
        detail: `${restored.migrations.count} applied, last ${restored.migrations.lastHash ?? 'none'}`,
      })
      checks.push({
        check: 'append_only_triggers',
        passed: restored.appendOnlyTriggers === manifest.appendOnlyTriggers,
        detail: `${restored.appendOnlyTriggers} restored, ${manifest.appendOnlyTriggers} expected`,
      })
      checks.push({
        check: 'decision_chain_head',
        passed: restored.chainHead === (manifest.decisionChainHead ?? null),
        detail: `head ${restored.chainHead?.slice(0, 12) ?? 'none'}, manifest ${manifest.decisionChainHead?.slice(0, 12) ?? 'none'}`,
      })
      const chain = await verifyRestoredChain(input.container, input.user, scratch)
      checks.push({
        check: 'decision_chain',
        passed: chain.problems.length === 0,
        detail: `${chain.checked} episodes recomputed, ${chain.problems.length} problems`,
      })
      const ledger = await verifyLedgerHashes(input.container, input.user, scratch)
      checks.push({
        check: 'ledger_hashes',
        passed: ledger.mismatches === 0,
        detail: `${ledger.checked} transactions recomputed, ${ledger.mismatches} mismatches`,
      })
    }
  } finally {
    if (!input.keep) {
      await psql(
        input.container,
        input.user,
        'postgres',
        `drop database if exists "${scratch}" with (force)`
      )
    }
  }
  const report = {
    verifiedAt: (input.now ?? new Date()).toISOString(),
    dumpFile: basename(input.dump),
    scratchDatabase: input.keep ? scratch : null,
    passed: checks.every(check => check.passed),
    checks,
  }
  await writePrivateFile(
    dirname(input.dump),
    `${basename(input.dump)}.verify-${fileTimestamp(input.now ?? new Date())}.json`,
    `${JSON.stringify(report, null, 2)}\n`
  )
  await updateBackupStatus(dirname(input.dump), {
    latestVerify: {
      completedAt: report.verifiedAt,
      dumpFile: report.dumpFile,
      passed: report.passed,
    },
  })
  if (input.record) {
    await recordRun(input.container, input.user, manifest.database, {
      kind: 'verify',
      passed: report.passed,
      dumpFile: report.dumpFile,
      completedAt: new Date(report.verifiedAt),
      detail: { failed: report.checks.filter(check => !check.passed).map(check => check.check) },
    })
  }
  return report
}

/** Deterministic drill content: a ledger, a hash-chained decision journal, a graph journal. */
const seedDrill = async (databaseUrl: string, now: Date) => {
  const client = createDbClient(databaseUrl)
  try {
    const ledger = createLedgerRepository(client.db)
    await ledger.upsertAccount({
      id: 'drill-current',
      wrapper: 'CURRENT',
      displayName: 'Drill account',
      currency: 'EUR',
      source: 'manual',
    })
    await ledger.recordTransactions(
      Array.from({ length: 12 }, (_, index) => ({
        sourceKey: `drill:${index}`,
        accountId: 'drill-current',
        kind: 'BANK_EXPENSE' as const,
        grossAmount: `-${100 + index}.25`,
        currency: 'EUR',
        occurredAt: new Date(now.getTime() - (index + 1) * 86_400_000),
        source: 'manual' as const,
        availableAt: new Date(now.getTime() - index * 86_400_000),
        label: `drill ${index}`,
      }))
    )
    const decision = createDecisionRepository(client.db)
    for (let index = 0; index < 3; index += 1) {
      await decision.appendEpisode({
        id: `drill-episode-${index}`,
        kind: 'cycle',
        trigger: { drill: true },
        decidedAt: new Date(now.getTime() - (3 - index) * 3_600_000),
        knowledgeWatermark: new Date(now.getTime() - (3 - index) * 3_600_000),
        engineVersion: 'drill',
        rules: [],
        inputs: { index },
        candidates: [],
        decision: { headline: `drill ${index}` },
        riskGate: {},
        dataQuality: {},
        recommendations: [
          {
            id: `drill-episode-${index}:r1`,
            book: 'core',
            action: 'HOLD',
            amountEur: '800.50',
            priority: 1,
            payload: { index },
          },
        ],
      })
    }
    const graph = createGraphJournalRepository(client.db)
    await graph.recordEpisode({
      id: 'drill-graph-episode',
      sourceKind: 'ledger',
      sourceRef: 'drill',
      title: 'Drill',
      availableAt: now,
      firstSeenAt: now,
      independenceGroup: 'ledger',
      partition: 'household',
    })
    await graph.assert({
      subjectType: 'Account',
      subjectId: 'drill-current',
      predicate: 'IS_WRAPPER',
      objectType: 'Wrapper',
      objectId: 'CURRENT',
      status: 'AUTHORITATIVE_FACT',
      partition: 'household',
      episodeId: 'drill-graph-episode',
      method: 'ledger',
    })
  } finally {
    await client.close()
  }
}

/**
 * The automated restore drill: disposable database → migrations → content →
 * backup → verified restore → a corrupted copy must be rejected → cleanup.
 */
export const drill = async (input: {
  container: string
  user: string
  /** Any database URL of the same server (credentials and host are reused). */
  databaseUrl: string
  out: string
  now?: Date
}) => {
  const now = input.now ?? new Date()
  const source = `drill_source_${fileTimestamp(now).toLowerCase().replaceAll('-', '_')}`
  await psql(input.container, input.user, 'postgres', `create database "${source}"`)
  try {
    const url = new URL(input.databaseUrl)
    url.pathname = `/${source}`
    await runMigrations({ databaseUrl: url.toString() })
    await seedDrill(url.toString(), now)
    const { dumpPath, manifest } = await backup({
      container: input.container,
      user: input.user,
      database: source,
      out: input.out,
      now,
    })
    const report = await verify({
      container: input.container,
      user: input.user,
      dump: dumpPath,
      now,
    })
    // The verification must bite: one flipped byte in a copy of the dump is rejected.
    const tampered = `${dumpPath}.tampered.dump`
    const bytes = new Uint8Array(await readFile(dumpPath))
    const middle = Math.floor(bytes.length / 2)
    bytes[middle] = (bytes[middle] ?? 0) ^ 0xff
    await writeFile(tampered, bytes, { flag: 'wx', mode: 0o600 })
    await copyFile(`${dumpPath}.manifest.json`, `${tampered}.manifest.json`)
    const tamperedReport = await verify({
      container: input.container,
      user: input.user,
      dump: tampered,
      now: new Date(now.getTime() + 1_000),
    })
    const rejected = !tamperedReport.passed
    return {
      passed: report.passed && rejected && manifest.decisionEpisodes === 3,
      manifest,
      report,
      tamperedRejected: rejected,
    }
  } finally {
    await psql(
      input.container,
      input.user,
      'postgres',
      `drop database if exists "${source}" with (force)`
    )
  }
}

/** The WAL archive volume of docker-compose.prod.yml, inside the PostgreSQL container. */
export const DEFAULT_WAL_ARCHIVE = '/var/lib/postgresql/wal-archive'
export const DEFAULT_BASE_BACKUP_RETAIN = 2
const BASE_BACKUP_NAME = /^base-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.tar\.gz$/
const WAL_SEGMENT = /^[0-9A-F]{24}$/
const ARCHIVE_PATH = /^\/[a-zA-Z0-9_./-]+$/

export type BaseBackupLabel = { startSegment: string; timeline: number }

/** `backup_label` of a base backup: the first WAL segment a restore from it needs. */
export const parseBackupLabel = (label: string): BaseBackupLabel => {
  const startSegment = /^START WAL LOCATION: [0-9A-F]+\/[0-9A-F]+ \(file ([0-9A-F]{24})\)$/m.exec(
    label
  )?.[1]
  if (!startSegment) {
    throw new CliError('backup_label has no START WAL LOCATION: not a base backup.', 1)
  }
  const timeline = /^START TIMELINE: (\d+)$/m.exec(label)?.[1]
  return {
    startSegment,
    timeline: timeline ? Number(timeline) : Number.parseInt(startSegment.slice(0, 8), 16),
  }
}

export type BaseBackupRetention = { keep: string[]; remove: string[]; oldestKept: string }

/**
 * Keeps the newest `retain` base backups of a directory (their names sort by
 * time) and lists the older ones to delete. Other files are never touched.
 */
export const planBaseBackupRetention = (
  names: readonly string[],
  retain: number
): BaseBackupRetention => {
  if (!Number.isInteger(retain) || retain < 1) {
    throw new CliError('--retain must be a whole number of base backups, at least 1.')
  }
  const backups = names.filter(name => BASE_BACKUP_NAME.test(name)).sort()
  const oldestKept = backups.at(-Math.min(retain, backups.length))
  if (!oldestKept) throw new CliError('No base backup in the output directory.', 1)
  const cut = Math.max(0, backups.length - retain)
  return { keep: backups.slice(cut), remove: backups.slice(0, cut), oldestKept }
}

/**
 * `pg_archivecleanup` deletes every archived segment, compressed (`.gz`) or
 * not, strictly older than `startSegment` (the first segment the oldest kept
 * base backup needs); history files and newer segments stay.
 */
export const walCleanupCommand = (container: string, archive: string, startSegment: string) => {
  if (!WAL_SEGMENT.test(startSegment)) throw new CliError('Invalid WAL segment name.', 1)
  if (!ARCHIVE_PATH.test(archive) || archive.includes('..')) {
    throw new CliError('--wal-archive must be an absolute path inside the container.')
  }
  return [
    'docker',
    'exec',
    '-u',
    'postgres',
    container,
    'pg_archivecleanup',
    '-d',
    '-x',
    '.gz',
    archive,
    startSegment,
  ]
}

/** Reads a member of a `.tar.gz` base backup inside the container (no tools needed on the host). */
const readTarMember = (container: string, path: string, member: string) =>
  run(['docker', 'exec', '-i', container, 'tar', '-xzOf', '-', member], { stdin: Bun.file(path) })

const readBaseBackupLabel = async (container: string, path: string) => {
  const result = await readTarMember(container, path, 'backup_label')
  if (result.exitCode !== 0) {
    throw new CliError(`${basename(path)}: backup_label unreadable, the base backup is damaged.`, 1)
  }
  return parseBackupLabel(result.stdout)
}

/**
 * A base backup counts only once verified: checksum, the whole archive
 * decompresses and lists, and it holds `backup_label`, `global/pg_control`
 * and the WAL from its start segment (`-X fetch`).
 */
export const verifyBaseBackup = async (container: string, path: string, sha256: string) => {
  if ((await sha256File(path)) !== sha256) {
    throw new CliError(`${basename(path)}: checksum mismatch.`, 1)
  }
  const listing = await run(['docker', 'exec', '-i', container, 'tar', '-tzf', '-'], {
    stdin: Bun.file(path),
  })
  if (listing.exitCode !== 0) {
    throw new CliError(`${basename(path)}: the archive does not decompress completely.`, 1)
  }
  const members = new Set(listing.stdout.split('\n').map(line => line.trim().replace(/^\.\//, '')))
  const label = await readBaseBackupLabel(container, path)
  for (const member of ['backup_label', 'global/pg_control', `pg_wal/${label.startSegment}`]) {
    if (!members.has(member)) throw new CliError(`${basename(path)}: ${member} missing.`, 1)
  }
  return label
}

/**
 * Bounded retention after a verified base backup: deletes the base backups
 * beyond the newest `retain`, then the archived WAL older than the start
 * segment of the oldest one kept. Nothing is deleted when that backup's label
 * cannot be read, so the WAL a kept backup needs is never removed.
 */
const applyBaseBackupRetention = async (input: {
  container: string
  directory: string
  retain: number
  walArchive: string
}) => {
  const plan = planBaseBackupRetention(await readdir(input.directory), input.retain)
  const oldest = await readBaseBackupLabel(input.container, join(input.directory, plan.oldestKept))
  for (const name of plan.remove) {
    await rm(join(input.directory, name), { force: true })
    await rm(join(input.directory, `${name}.sha256`), { force: true })
  }
  const cleanup = await run(
    walCleanupCommand(input.container, input.walArchive, oldest.startSegment)
  )
  if (cleanup.exitCode !== 0) {
    throw new CliError(
      `pg_archivecleanup failed (${cleanup.exitCode}): ${cleanup.stderr.trim().slice(0, 300)}`,
      1
    )
  }
  return {
    ...plan,
    oldestStartSegment: oldest.startSegment,
    walFilesRemoved: cleanup.stderr.split('\n').filter(line => line.includes('removing file'))
      .length,
  }
}

/** Physical base backup for point-in-time recovery (tar, gzip, with the WAL it needs). */
export const basebackup = async (input: {
  container: string
  user: string
  out: string
  now?: Date
  /** Base backups kept in `out` after this one is verified (older ones and their WAL are pruned). */
  retain?: number
  walArchive?: string
}) => {
  const directory = await prepareOutputDirectory(input.out)
  const name = `base-${fileTimestamp(input.now ?? new Date())}.tar.gz`
  const path = join(directory, name)
  await writePrivateFile(directory, name, '')
  const result = await run(
    [
      'docker',
      'exec',
      input.container,
      'pg_basebackup',
      '-U',
      input.user,
      '-D',
      '-',
      '-F',
      't',
      '-X',
      'fetch',
      '-z',
      '--checkpoint=fast',
    ],
    { stdoutFile: path }
  )
  if (result.exitCode !== 0) {
    throw new CliError(
      `pg_basebackup failed (${result.exitCode}): ${result.stderr.trim().slice(0, 300)}`,
      1
    )
  }
  const sha256 = await sha256File(path)
  await writePrivateFile(directory, `${name}.sha256`, `${sha256}  ${name}\n`)
  const label = await verifyBaseBackup(input.container, path, sha256)
  const retention = await applyBaseBackupRetention({
    container: input.container,
    directory,
    retain: input.retain ?? DEFAULT_BASE_BACKUP_RETAIN,
    walArchive: input.walArchive ?? DEFAULT_WAL_ARCHIVE,
  })
  return { path, sizeBytes: (await stat(path)).size, sha256, label, retention }
}

const HELP = `Usage:
  bun scripts/db-backup.ts backup --container=NAME --database=DB --user=USER --out=DIR [--record]
  bun scripts/db-backup.ts verify --container=NAME --user=USER --dump=FILE [--keep] [--record]
  bun scripts/db-backup.ts drill --container=NAME --user=USER --database-url=URL --out=DIR
  bun scripts/db-backup.ts basebackup --container=NAME --user=USER --out=DIR [--retain=${DEFAULT_BASE_BACKUP_RETAIN}] [--wal-archive=${DEFAULT_WAL_ARCHIVE}]`

const main = async () => {
  const args = parseCliArgs(process.argv.slice(2), {
    valueOptions: [
      'container',
      'database',
      'user',
      'out',
      'dump',
      'database-url',
      'retain',
      'wal-archive',
    ],
    flagOptions: ['keep', 'record'],
  })
  const [command] = args.positionals
  if (args.flags.has('help') || !command) {
    console.log(HELP)
    return 0
  }
  const container = required(singleValue(args, 'container'), 'container', CONTAINER)
  const user = required(singleValue(args, 'user'), 'user', IDENTIFIER)
  if (command === 'backup') {
    const result = await backup({
      container,
      user,
      database: required(singleValue(args, 'database'), 'database', IDENTIFIER),
      out: singleValue(args, 'out') ?? '',
      record: args.flags.has('record'),
    })
    console.log(
      `backup written: ${result.dumpPath} (${result.manifest.sizeBytes} bytes, sha256 ${result.manifest.sha256.slice(0, 12)}…). Not usable until verify passes.`
    )
    return 0
  }
  if (command === 'verify') {
    const dump = singleValue(args, 'dump')
    if (!dump) throw new CliError('--dump is required.')
    const report = await verify({
      container,
      user,
      dump,
      keep: args.flags.has('keep'),
      record: args.flags.has('record'),
    })
    for (const check of report.checks.filter(
      item => !item.passed || !item.check.startsWith('rows:')
    )) {
      console.log(`${check.passed ? 'ok  ' : 'FAIL'} ${check.check}: ${check.detail}`)
    }
    const rows = report.checks.filter(item => item.check.startsWith('rows:'))
    console.log(
      rows.length === 0
        ? 'FAIL row counts: not checked (restore failed)'
        : `${rows.every(item => item.passed) ? 'ok  ' : 'FAIL'} row counts: ${rows.length} tables`
    )
    console.log(report.passed ? 'RESTORE VERIFIED' : 'RESTORE NOT VERIFIED')
    return report.passed ? 0 : 1
  }
  if (command === 'drill') {
    const databaseUrl = singleValue(args, 'database-url')
    if (!databaseUrl) throw new CliError('--database-url is required.')
    const result = await drill({
      container,
      user,
      databaseUrl,
      out: singleValue(args, 'out') ?? '',
    })
    for (const check of result.report.checks.filter(item => !item.check.startsWith('rows:'))) {
      console.log(`${check.passed ? 'ok  ' : 'FAIL'} ${check.check}: ${check.detail}`)
    }
    const rows = result.report.checks.filter(item => item.check.startsWith('rows:'))
    console.log(
      `${rows.length > 0 && rows.every(item => item.passed) ? 'ok  ' : 'FAIL'} row counts: ${rows.length} tables`
    )
    console.log(
      `${result.tamperedRejected ? 'ok  ' : 'FAIL'} corrupted dump rejected by verification`
    )
    console.log(result.passed ? 'RESTORE DRILL PASSED' : 'RESTORE DRILL FAILED')
    return result.passed ? 0 : 1
  }
  if (command === 'basebackup') {
    const retain = singleValue(args, 'retain')
    const walArchive = singleValue(args, 'wal-archive')
    const result = await basebackup({
      container,
      user,
      out: singleValue(args, 'out') ?? '',
      ...(retain === null ? {} : { retain: /^\d+$/.test(retain) ? Number(retain) : Number.NaN }),
      ...(walArchive === null ? {} : { walArchive }),
    })
    console.log(
      `base backup written and verified: ${result.path} (${result.sizeBytes} bytes, sha256 ${result.sha256.slice(0, 12)}…, starts at WAL ${result.label.startSegment})`
    )
    console.log(
      `retention: ${result.retention.keep.length} base backup(s) kept, ${result.retention.remove.length} removed; ${result.retention.walFilesRemoved} archived WAL file(s) older than ${result.retention.oldestStartSegment} pruned`
    )
    return 0
  }
  throw new CliError(`Unknown command ${command}. Run with --help.`)
}

if (import.meta.main) {
  main()
    .then(code => process.exit(code))
    .catch(error => {
      console.error(error instanceof CliError ? error.message : 'db-backup failed unexpectedly')
      process.exit(error instanceof CliError ? error.exitCode : 1)
    })
}
