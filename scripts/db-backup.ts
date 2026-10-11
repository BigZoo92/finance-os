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
 * Dumps contain personal financial data: the output directory must be outside
 * the repository; files are owner-only and never overwritten.
 */
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { verifyEpisodeRows } from '../packages/db/src/decision/repository'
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

export const verify = async (input: {
  container: string
  user: string
  dump: string
  keep?: boolean
  now?: Date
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
  return report
}

const HELP = `Usage:
  bun scripts/db-backup.ts backup --container=NAME --database=DB --user=USER --out=DIR
  bun scripts/db-backup.ts verify --container=NAME --user=USER --dump=FILE [--keep]`

const main = async () => {
  const args = parseCliArgs(process.argv.slice(2), {
    valueOptions: ['container', 'database', 'user', 'out', 'dump'],
    flagOptions: ['keep'],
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
    })
    console.log(
      `backup written: ${result.dumpPath} (${result.manifest.sizeBytes} bytes, sha256 ${result.manifest.sha256.slice(0, 12)}…). Not usable until verify passes.`
    )
    return 0
  }
  if (command === 'verify') {
    const dump = singleValue(args, 'dump')
    if (!dump) throw new CliError('--dump is required.')
    const report = await verify({ container, user, dump, keep: args.flags.has('keep') })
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
