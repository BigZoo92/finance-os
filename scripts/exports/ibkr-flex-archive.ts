#!/usr/bin/env bun
/**
 * IBKR Flex raw archive (strictly read-only: Flex Web Service SendRequest and
 * GetStatement GETs only).
 *
 * Runs every configured Flex query (IBKR_FLEX_TOKEN, IBKR_FLEX_QUERY_IDS,
 * validated by packages/env) and stores the full statement XML, byte for
 * byte, in a content-addressed store under the output directory:
 *   <output-dir>/raw-artifacts/<sha256[0..2]>/<sha256>       exact XML
 *   <output-dir>/raw-artifacts/<sha256[0..2]>/<sha256>.json  description
 *   <output-dir>/ibkr-flex-archive-<timestamp>.json         run manifest
 * Re-running is idempotent: an unchanged statement keeps its address.
 *
 * Longer history: one Flex request covers at most 365 days. Pass
 * --from/--to to split a longer period into consecutive periods of at most
 * 365 days, requested with IBKR's From/To Date override (fd/td) of each
 * configured query's saved period; reports start 30 s apart to respect the
 * Flex rate limits (1 request per second, 10 per minute). Alternatively,
 * save one Activity Flex query per calendar year (Custom Date Range) in
 * Client Portal, list their ids in IBKR_FLEX_QUERY_IDS and run without
 * --from/--to. History before the account opened is simply empty.
 *
 * Usage:
 *   bun scripts/exports/ibkr-flex-archive.ts <output-dir> [--from=YYYY-MM-DD --to=YYYY-MM-DD]
 *
 * The token and the full query ids are never printed or stored (query ids
 * appear masked, e.g. ***736). Exit codes: 0 every report archived,
 * 1 some reports failed (the others are archived), 2 usage or configuration
 * error, 3 refused (safe mode or provider disabled).
 */
import { join } from 'node:path'
import { getWorkerEnv } from '../../packages/env/src/index'
import {
  archiveIbkrFlexStatements,
  IBKR_FLEX_ARCHIVE_RETRY_POLICY,
  type IbkrFlexArchiveProgressEvent,
  splitIbkrFlexDateRange,
} from '../../packages/external-investments/src/ibkr-flex-archive'
import { createIbkrFlexClient } from '../../packages/external-investments/src/ibkr-flex-client'
import { createFileSystemRawArtifactSink } from '../../packages/external-investments/src/raw-artifact-sink'
import type { Sleep } from '../../packages/external-investments/src/request-pacer'
import type { ExternalInvestmentFetch } from '../../packages/external-investments/src/types'
import {
  assertProviderCallsAllowed,
  CliError,
  createInterruptSignal,
  createSecretScrubber,
  describeCliFailure,
  type ExternalInvestmentSwitches,
  fileTimestamp,
  loadValidatedEnv,
  parseCliArgs,
  parseUtcDate,
  prepareOutputDirectory,
  singleValue,
  type WorkerEnv,
  writePrivateFile,
} from './cli-support'

const USAGE =
  'Usage: bun scripts/exports/ibkr-flex-archive.ts <output-dir> [--from=YYYY-MM-DD --to=YYYY-MM-DD]'

export type IbkrArchiveEnv = ExternalInvestmentSwitches &
  Pick<
    WorkerEnv,
    | 'IBKR_FLEX_ENABLED'
    | 'IBKR_FLEX_TOKEN'
    | 'IBKR_FLEX_QUERY_IDS'
    | 'IBKR_FLEX_BASE_URL'
    | 'IBKR_FLEX_USER_AGENT'
    | 'IBKR_FLEX_TIMEOUT_MS'
  >

export type IbkrFlexArchiveCliDependencies = {
  loadEnv?: () => IbkrArchiveEnv
  fetchImpl?: ExternalInvestmentFetch
  log?: (line: string) => void
  print?: (line: string) => void
  now?: () => Date
  cwd?: string
  sleep?: Sleep
}

const formatRange = (range: { fromDate: string; toDate: string } | null) =>
  range ? `${range.fromDate}..${range.toDate}` : 'saved period'

const describeProgress = (event: IbkrFlexArchiveProgressEvent) => {
  switch (event.type) {
    case 'report_started':
      return `[ibkr] query ${event.queryIdMasked} ${formatRange(event.requestedRange)}: requesting`
    case 'report_archived':
      return `[ibkr] query ${event.entry.queryIdMasked} ${formatRange(event.entry.requestedRange)}: archived ${event.entry.sha256.slice(0, 12)} (${event.entry.size} bytes)`
    case 'report_failed':
      return `[ibkr] query ${event.failure.queryIdMasked} ${formatRange(event.failure.requestedRange)}: ${event.failure.code} ${event.failure.message}`
  }
}

export const runIbkrFlexArchiveCli = async (
  argv: readonly string[],
  {
    loadEnv = getWorkerEnv,
    fetchImpl,
    log = line => process.stderr.write(`${line}\n`),
    print = line => process.stdout.write(`${line}\n`),
    now = () => new Date(),
    cwd,
    sleep,
  }: IbkrFlexArchiveCliDependencies = {}
) => {
  const args = parseCliArgs(argv, { valueOptions: ['from', 'to'], flagOptions: [] })
  if (args.flags.has('help')) {
    print(USAGE)
    return 0
  }
  const [requestedDirectory, ...unexpected] = args.positionals
  if (!requestedDirectory || unexpected.length > 0) {
    throw new CliError(USAGE)
  }
  const from = singleValue(args, 'from')
  const to = singleValue(args, 'to')
  if ((from === null) !== (to === null)) {
    throw new CliError('--from and --to must be given together.')
  }
  let range: { from: string; to: string } | null = null
  if (from !== null && to !== null) {
    parseUtcDate(from, 'from')
    if (parseUtcDate(to, 'to') > now().getTime()) {
      throw new CliError('--to must not be in the future.')
    }
    try {
      splitIbkrFlexDateRange(from, to)
    } catch {
      throw new CliError('--from must not be after --to.')
    }
    range = { from, to }
  }

  const env = loadValidatedEnv(loadEnv)
  assertProviderCallsAllowed(env, { name: 'IBKR_FLEX_ENABLED', enabled: env.IBKR_FLEX_ENABLED })
  const token = env.IBKR_FLEX_TOKEN?.trim()
  const queryIds = [...new Set(env.IBKR_FLEX_QUERY_IDS.map(queryId => queryId.trim()))].filter(
    Boolean
  )
  if (!token || queryIds.length === 0) {
    throw new CliError('IBKR_FLEX_TOKEN and IBKR_FLEX_QUERY_IDS are not both configured.')
  }
  const scrub = createSecretScrubber([token])
  const progress = (line: string) => log(scrub(line))
  const summary = (line: string) => print(scrub(line))
  const outputDirectory = await prepareOutputDirectory(requestedDirectory, cwd ? { cwd } : {})

  const interrupt = createInterruptSignal(progress)
  try {
    const client = createIbkrFlexClient({
      token,
      baseUrl: env.IBKR_FLEX_BASE_URL,
      userAgent: env.IBKR_FLEX_USER_AGENT,
      timeoutMs: env.IBKR_FLEX_TIMEOUT_MS,
      retry: IBKR_FLEX_ARCHIVE_RETRY_POLICY,
      signal: interrupt.signal,
      ...(fetchImpl ? { fetchImpl } : {}),
    })
    const sinkRoot = join(outputDirectory, 'raw-artifacts')
    progress(`[ibkr] read-only Flex archive of ${queryIds.length} query(ies) into ${sinkRoot}`)
    const result = await archiveIbkrFlexStatements({
      client,
      sink: createFileSystemRawArtifactSink({ root: sinkRoot }),
      queryIds,
      ...(range ? { range } : {}),
      signal: interrupt.signal,
      now,
      onProgress: event => progress(describeProgress(event)),
      ...(sleep ? { sleep } : {}),
    })
    const manifestPath = await writePrivateFile(
      outputDirectory,
      `ibkr-flex-archive-${fileTimestamp(new Date(result.generatedAt))}.json`,
      `${scrub(JSON.stringify({ ...result, artifactRoot: 'raw-artifacts' }, null, 2))}\n`
    )

    const outcome = result.complete ? 'complete' : result.cancelled ? 'CANCELLED' : 'INCOMPLETE'
    summary(
      `IBKR Flex archive ${outcome}: ${result.entries.length} statement(s) archived, ${result.failures.length} failure(s)`
    )
    for (const entry of result.entries) {
      summary(
        `  ${entry.queryIdMasked} ${formatRange(entry.requestedRange)} ${entry.sha256} ${entry.size} bytes, accounts ${entry.accountIds.join(', ') || 'none'}`
      )
    }
    for (const failure of result.failures) {
      summary(
        `  ${failure.queryIdMasked} ${formatRange(failure.requestedRange)} FAILED ${failure.code}: ${failure.message}`
      )
    }
    summary(`Artifacts: ${sinkRoot}`)
    summary(`Manifest:  ${manifestPath}`)
    return result.complete ? 0 : 1
  } finally {
    interrupt.dispose()
  }
}

if (import.meta.main) {
  runIbkrFlexArchiveCli(process.argv.slice(2)).then(
    exitCode => process.exit(exitCode),
    (error: unknown) => {
      process.stderr.write(`ibkr-flex-archive: ${describeCliFailure(error)}\n`)
      process.exit(error instanceof CliError ? error.exitCode : 2)
    }
  )
}
