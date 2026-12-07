#!/usr/bin/env bun
/**
 * Binance full-history export (strictly read-only) for data preservation.
 *
 * Reads the Binance credentials from the server environment (validated by
 * packages/env), exports every trade, deposit, withdrawal, convert, dust,
 * distribution and fiat record reachable through the signed GET allowlist,
 * and writes two owner-only JSON files to an output directory outside the
 * repository: the export bundle and its balance reconciliation report.
 * Nothing secret is printed. A partial export is still written, and flagged
 * incomplete, when a section fails or the run is interrupted (Ctrl-C).
 *
 * Usage:
 *   bun scripts/exports/binance-history.ts <output-dir> [options]
 *
 * Options:
 *   --since=YYYY-MM-DD        first day of the windowed histories (default 2017-07-01)
 *   --until=YYYY-MM-DD        last day of the windowed histories (default: now)
 *   --all-symbols             scan every exchange symbol instead of the ones reachable
 *                             from the account's assets (slower, most exhaustive)
 *   --extra-symbol=BASE/QUOTE pair missing from exchangeInfo (delisted); repeatable
 *   --tolerance=DECIMAL       reconciliation tolerance per asset (default 0.00000001)
 *
 * Progress goes to stderr, the summary to stdout. Exit codes: 0 complete
 * export, 1 incomplete export (files written), 2 usage or configuration
 * error, 3 refused (safe mode or provider disabled).
 */
import { getWorkerEnv } from '../../packages/env/src/index'
import {
  BINANCE_HISTORY_DEFAULT_SINCE,
  BINANCE_HISTORY_EXPORT_RETRY_POLICY,
  type BinanceHistoryProgressEvent,
  type BinanceSymbolDefinition,
  exportBinanceHistory,
  reconcileBinanceHistory,
} from '../../packages/external-investments/src/binance-history-export'
import { createBinanceReadonlyClient } from '../../packages/external-investments/src/binance-readonly-client'
import { parseDecimalUnits } from '../../packages/external-investments/src/decimal'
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
  'Usage: bun scripts/exports/binance-history.ts <output-dir> [--since=YYYY-MM-DD] [--until=YYYY-MM-DD] [--all-symbols] [--extra-symbol=BASE/QUOTE]... [--tolerance=0.00000001]'

export type BinanceExportEnv = ExternalInvestmentSwitches &
  Pick<
    WorkerEnv,
    | 'BINANCE_SPOT_ENABLED'
    | 'BINANCE_SPOT_API_KEY'
    | 'BINANCE_SPOT_API_SECRET'
    | 'BINANCE_SPOT_BASE_URL'
    | 'BINANCE_SPOT_RECV_WINDOW_MS'
    | 'BINANCE_SPOT_TIMEOUT_MS'
  >

export type BinanceHistoryCliDependencies = {
  loadEnv?: () => BinanceExportEnv
  fetchImpl?: ExternalInvestmentFetch
  /** Progress lines (stderr by default). */
  log?: (line: string) => void
  /** Summary lines (stdout by default). */
  print?: (line: string) => void
  now?: () => Date
  cwd?: string
  sleep?: Sleep
}

const parseExtraSymbol = (value: string): BinanceSymbolDefinition => {
  const match = /^([A-Za-z0-9]{1,20})\/([A-Za-z0-9]{1,20})$/.exec(value)
  if (!match?.[1] || !match[2]) {
    throw new CliError('--extra-symbol must look like BASE/QUOTE (for example BCC/BTC).')
  }
  const baseAsset = match[1].toUpperCase()
  const quoteAsset = match[2].toUpperCase()
  return { symbol: `${baseAsset}${quoteAsset}`, baseAsset, quoteAsset }
}

const describeProgress = (event: BinanceHistoryProgressEvent) => {
  switch (event.type) {
    case 'section_started':
      return `[binance] ${event.section}: started`
    case 'section_finished':
      return `[binance] ${event.section}: ${event.status} (${event.requests} requests, ${event.records} records, ${event.failures} failures)`
    case 'trades_progress':
      return `[binance] trades: ${event.scannedSymbols} symbols scanned, ${event.pendingSymbols} pending, ${event.symbolsWithTrades} with trades, ${event.trades} trades`
    case 'failure':
      return `[binance] ${event.section}: ${event.failure.code} on ${event.failure.scope}${
        event.stops ? ` (stops the ${event.stops})` : ''
      }`
  }
}

/**
 * Binance rejects signed requests stamped more than 1 s ahead of its clock or
 * older than recvWindow: requests are signed with the local clock corrected by
 * the offset to the exchange (public GET /api/v3/time), 0 when unavailable.
 */
const measureClockOffset = async (
  client: Pick<ReturnType<typeof createBinanceReadonlyClient>, 'getServerTime'>,
  localNow: () => number,
  progress: (line: string) => void
) => {
  try {
    const before = localNow()
    const { serverTime } = await client.getServerTime()
    const offset = Number.isFinite(serverTime)
      ? serverTime - Math.round((before + localNow()) / 2)
      : 0
    if (Math.abs(offset) >= 500) {
      progress(
        `[binance] local clock is ${offset} ms off Binance; signing with the corrected time.`
      )
    }
    return offset
  } catch (error) {
    progress(
      `[binance] could not read the exchange clock (${describeCliFailure(error)}); signing with the local clock.`
    )
    return 0
  }
}

export const runBinanceHistoryCli = async (
  argv: readonly string[],
  {
    loadEnv = getWorkerEnv,
    fetchImpl,
    log = line => process.stderr.write(`${line}\n`),
    print = line => process.stdout.write(`${line}\n`),
    now = () => new Date(),
    cwd,
    sleep,
  }: BinanceHistoryCliDependencies = {}
) => {
  const args = parseCliArgs(argv, {
    valueOptions: ['since', 'until', 'extra-symbol', 'tolerance'],
    flagOptions: ['all-symbols'],
  })
  if (args.flags.has('help')) {
    print(USAGE)
    return 0
  }
  const [requestedDirectory, ...unexpected] = args.positionals
  if (!requestedDirectory || unexpected.length > 0) {
    throw new CliError(USAGE)
  }
  const sinceValue = singleValue(args, 'since')
  const untilValue = singleValue(args, 'until')
  const since = sinceValue ? parseUtcDate(sinceValue, 'since') : BINANCE_HISTORY_DEFAULT_SINCE
  const until = Math.min(
    untilValue ? parseUtcDate(untilValue, 'until', true) : Number.POSITIVE_INFINITY,
    now().getTime()
  )
  if (since > until) {
    throw new CliError('--since must not be after --until or in the future.')
  }
  const tolerance = singleValue(args, 'tolerance') ?? '0.00000001'
  const toleranceUnits = parseDecimalUnits(tolerance)
  if (toleranceUnits === null || toleranceUnits < 0n) {
    throw new CliError('--tolerance must be a non-negative decimal.')
  }
  const extraSymbols = (args.values.get('extra-symbol') ?? []).map(parseExtraSymbol)

  const env = loadValidatedEnv(loadEnv)
  assertProviderCallsAllowed(env, {
    name: 'BINANCE_SPOT_ENABLED',
    enabled: env.BINANCE_SPOT_ENABLED,
  })
  const apiKey = env.BINANCE_SPOT_API_KEY?.trim()
  const apiSecret = env.BINANCE_SPOT_API_SECRET?.trim()
  if (!apiKey || !apiSecret) {
    throw new CliError('BINANCE_SPOT_API_KEY and BINANCE_SPOT_API_SECRET are not both configured.')
  }
  const scrub = createSecretScrubber([apiKey, apiSecret])
  const progress = (line: string) => log(scrub(line))
  const summary = (line: string) => print(scrub(line))
  const outputDirectory = await prepareOutputDirectory(requestedDirectory, cwd ? { cwd } : {})

  const interrupt = createInterruptSignal(progress)
  try {
    const clientConfig = {
      apiKey,
      apiSecret,
      baseUrl: env.BINANCE_SPOT_BASE_URL,
      recvWindowMs: env.BINANCE_SPOT_RECV_WINDOW_MS,
      timeoutMs: env.BINANCE_SPOT_TIMEOUT_MS,
      retry: BINANCE_HISTORY_EXPORT_RETRY_POLICY,
      signal: interrupt.signal,
      ...(fetchImpl ? { fetchImpl } : {}),
    }
    const clockOffsetMs = await measureClockOffset(
      createBinanceReadonlyClient(clientConfig),
      () => now().getTime(),
      progress
    )
    const client = createBinanceReadonlyClient({
      ...clientConfig,
      now: () => now().getTime() + clockOffsetMs,
    })
    progress(
      `[binance] read-only export of ${new Date(since).toISOString()} .. ${new Date(until).toISOString()} into ${outputDirectory}`
    )
    const bundle = await exportBinanceHistory({
      client,
      since,
      until,
      scanAllSymbols: args.flags.has('all-symbols'),
      extraSymbols,
      signal: interrupt.signal,
      now: () => now().getTime(),
      onProgress: event => progress(describeProgress(event)),
      ...(sleep ? { sleep } : {}),
    })
    const report = reconcileBinanceHistory(bundle, { tolerance, now: () => now().getTime() })

    const stamp = fileTimestamp(new Date(bundle.generatedAt))
    const bundlePath = await writePrivateFile(
      outputDirectory,
      `binance-history-${stamp}.json`,
      `${scrub(JSON.stringify(bundle, null, 2))}\n`
    )
    const reportPath = await writePrivateFile(
      outputDirectory,
      `binance-reconciliation-${stamp}.json`,
      `${scrub(JSON.stringify(report, null, 2))}\n`
    )

    summary(
      `Binance export ${bundle.complete ? 'complete' : 'INCOMPLETE'}${
        bundle.stopReason ? ` (stopped: ${bundle.stopReason})` : ''
      }`
    )
    if (bundle.stopReason?.endsWith('during account')) {
      summary(
        '  hint: check the API key (read permission, IP restriction), the system clock and Binance availability.'
      )
    }
    for (const [name, section] of Object.entries(bundle.sections)) {
      summary(
        `  ${name.padEnd(15)} ${section.status.padEnd(9)} ${section.records} records, ${section.failures.length} failures`
      )
    }
    summary(
      `Reconciliation: ${report.matchedCount} assets matched, ${report.unexplainedCount} unexplained (tolerance ${report.tolerance})`
    )
    for (const row of report.unexplained) {
      summary(
        `  ${row.asset.padEnd(10)} spot ${row.actual}, recomputed ${row.recomputed}, difference ${row.difference}`
      )
    }
    for (const warning of report.warnings) {
      summary(`  warning: ${warning}`)
    }
    summary(`Bundle:         ${bundlePath}`)
    summary(`Reconciliation: ${reportPath}`)
    return bundle.complete ? 0 : 1
  } finally {
    interrupt.dispose()
  }
}

if (import.meta.main) {
  runBinanceHistoryCli(process.argv.slice(2)).then(
    exitCode => process.exit(exitCode),
    (error: unknown) => {
      process.stderr.write(`binance-history: ${describeCliFailure(error)}\n`)
      process.exit(error instanceof CliError ? error.exitCode : 2)
    }
  )
}
