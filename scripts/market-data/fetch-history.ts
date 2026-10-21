#!/usr/bin/env bun
/**
 * Full-history fetch of the AlphaFabric research universe from every
 * market-data adapter whose terms permit automated collection and private
 * storage (packages/market-data registry): ECB, EODHD (paid key), Binance
 * public, Kraken public, SEC EDGAR. Yahoo and FRED are not permitted and have
 * no adapter. Writes one JSONL file per record kind and a manifest (provider,
 * fetch instants, counts, SHA-256 of every raw payload) into the output
 * directory. The data is private (Binance, Kraken and EODHD forbid
 * redistribution): the default directory `data/market-cache/` is ignored by
 * version control and nothing here is ever committed. Owner CSV imports live
 * in `manual-*.jsonl` files that this script never touches.
 *
 * Usage:
 *   bun scripts/market-data/fetch-history.ts [output-dir] [options]
 *
 * Options:
 *   --only=SOURCE[,SOURCE]  ecb, eodhd, binance_public, kraken_public, sec_edgar
 *   --raw                   also store each raw payload as raw/<sha256>
 *   --threshold=DECIMAL     crypto cross-check relative deviation (default 0.02)
 *
 * Environment (server-side only, never printed): EODHD_API_KEY (EODHD is
 * skipped when absent), SEC_EDGAR_USER_AGENT (EDGAR is skipped when absent;
 * it has no default). Proxies come from HTTP(S)_PROXY as usual.
 *
 * Progress goes to stderr, the summary to stdout. Exit codes: 0 every
 * attempted source succeeded, 1 partial (files written, failures listed in
 * the manifest), 2 usage error.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  CorporateEvent,
  DailyBar,
  FxObservation,
  MarketInstrument,
  SeriesObservation,
} from '../../packages/finance-engine/src/market/types'
import {
  compareCloseSeries,
  createHttpClient,
  describeMarketDataError,
  ECB_SERIES,
  EODHD_API_KEY_ENV,
  EODHD_EXCHANGE_CALENDAR,
  fetchBinanceDailyHistory,
  fetchEcbFx,
  fetchEcbSeries,
  fetchEodhdDailyHistory,
  fetchKrakenDailyHistory,
  fetchSecFilings,
  type FetchResult,
  type FilingRecord,
  type MarketDataSource,
  type RawPayload,
  RESEARCH_UNIVERSE,
  SEC_USER_AGENT_ENV,
  SEC_WATCHLIST,
  toMarketInstrument,
} from '../../packages/market-data/src/index'

type FetchSource = Exclude<MarketDataSource, 'manual_csv'>

const SOURCES: readonly FetchSource[] = [
  'ecb',
  'eodhd',
  'binance_public',
  'kraken_public',
  'sec_edgar',
]
const REPOSITORY_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const DEFAULT_OUTPUT = join(REPOSITORY_ROOT, 'data', 'market-cache')
const USAGE =
  'Usage: bun scripts/market-data/fetch-history.ts [output-dir] [--only=ecb,eodhd,binance_public,kraken_public,sec_edgar] [--raw] [--threshold=0.02]'

type SourceReport = {
  status: 'ok' | 'partial' | 'failed' | 'skipped'
  firstRequestAt: string | null
  lastRequestAt: string | null
  requests: number
  records: number
  errors: string[]
  note?: string
}

type RangeSummary = {
  id: string
  source: string
  count: number
  first: string | null
  last: string | null
}

const parseArgs = (argv: readonly string[]) => {
  let output = DEFAULT_OUTPUT
  let only = new Set<FetchSource>(SOURCES)
  let raw = false
  let threshold = 0.02
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else if (arg === '--raw') {
      raw = true
    } else if (arg.startsWith('--only=')) {
      const names = arg.slice('--only='.length).split(',')
      const unknown = names.filter(name => !(SOURCES as readonly string[]).includes(name))
      if (unknown.length > 0)
        throw new Error(`Unknown or not permitted source(s): ${unknown.join(', ')}`)
      only = new Set(names as FetchSource[])
    } else if (arg.startsWith('--threshold=')) {
      threshold = Number(arg.slice('--threshold='.length))
      if (!(threshold > 0 && threshold < 1)) throw new Error('--threshold must be in (0, 1)')
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg.split('=')[0]}`)
    } else {
      output = resolve(arg)
    }
  }
  return { output, only, raw, threshold }
}

const range = <T>(
  id: string,
  source: string,
  rows: readonly T[],
  key: (row: T) => string
): RangeSummary => {
  const keys = rows.map(key).sort()
  return { id, source, count: rows.length, first: keys[0] ?? null, last: keys.at(-1) ?? null }
}

const toJsonl = (rows: readonly unknown[]) =>
  rows.map(row => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : '')

const main = async () => {
  let args: ReturnType<typeof parseArgs>
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : 'invalid arguments'}\n${USAGE}`)
    return 2
  }
  const log = (line: string) => process.stderr.write(`${line}\n`)
  const startedAt = new Date().toISOString()
  const client = createHttpClient({ timeoutMs: 60_000 })
  const nowMs = Date.now()

  const instruments: MarketInstrument[] = []
  const bars: DailyBar[] = []
  const crossCheckBars: DailyBar[] = []
  const events: CorporateEvent[] = []
  const fx: FxObservation[] = []
  const series: SeriesObservation[] = []
  const filings: FilingRecord[] = []
  const payloads: RawPayload[] = []
  const barRanges: RangeSummary[] = []
  const seriesRanges: RangeSummary[] = []
  const symbolChecks: Record<string, unknown>[] = []
  const crossChecks: Record<string, unknown>[] = []
  const reports = {} as Record<FetchSource, SourceReport>
  for (const source of SOURCES) {
    reports[source] = {
      status: args.only.has(source) ? 'ok' : 'skipped',
      firstRequestAt: null,
      lastRequestAt: null,
      requests: 0,
      records: 0,
      errors: [],
    }
  }

  const record = <T>(source: FetchSource, result: FetchResult<T>) => {
    const report = reports[source]
    for (const payload of result.payloads) {
      payloads.push(payload)
      report.requests += 1
      report.firstRequestAt ??= payload.receivedAt
      report.lastRequestAt = payload.receivedAt
    }
    report.records += result.records.length
    return result.records
  }
  const fail = (source: FetchSource, scope: string, error: unknown) => {
    const message = `${scope}: ${describeMarketDataError(error)}`
    reports[source].errors.push(message)
    log(`[${source}] FAILED ${message}`)
  }
  const skip = (source: FetchSource, note: string) => {
    reports[source].status = 'skipped'
    reports[source].note = note
    log(`[${source}] skipped: ${note}`)
  }

  for (const entry of RESEARCH_UNIVERSE) {
    const instrument = toMarketInstrument(entry)
    if (instrument) instruments.push(instrument)
  }
  const withoutEngineCalendar = RESEARCH_UNIVERSE.filter(entry => !toMarketInstrument(entry)).map(
    entry => entry.id
  )

  if (args.only.has('ecb')) {
    try {
      const rows = record('ecb', await fetchEcbFx(client))
      fx.push(...rows)
      for (const quote of new Set(rows.map(row => row.quote))) {
        seriesRanges.push(
          range(
            `fx:EUR/${quote}`,
            'ecb',
            rows.filter(row => row.quote === quote),
            row => row.date
          )
        )
      }
      log(`[ecb] FX ${rows.length} observations`)
    } catch (error) {
      fail('ecb', 'EXR', error)
    }
    try {
      const rows = record('ecb', await fetchEcbSeries(client))
      series.push(...rows)
      for (const definition of ECB_SERIES) {
        const own = rows.filter(row => row.seriesId === definition.seriesId)
        seriesRanges.push(range(definition.seriesId, 'ecb', own, row => row.period))
      }
      log(`[ecb] series ${rows.length} observations`)
    } catch (error) {
      fail('ecb', 'series', error)
    }
  }

  if (args.only.has('eodhd')) {
    const apiKey = process.env[EODHD_API_KEY_ENV]
    if (!apiKey?.trim()) {
      skip(
        'eodhd',
        `${EODHD_API_KEY_ENV} not set: EODHD not called (manual CSV import remains available)`
      )
    } else {
      for (const entry of RESEARCH_UNIVERSE) {
        const symbol = entry.providers.eodhd
        if (!symbol || entry.calendar === 'CRYPTO') continue
        try {
          const result = await fetchEodhdDailyHistory(client, {
            symbol,
            instrumentId: entry.id,
            calendar: entry.calendar,
            currency: entry.currency,
            apiKey,
          })
          bars.push(...record('eodhd', result))
          events.push(...result.events)
          symbolChecks.push({
            id: entry.id,
            symbol,
            calendar: entry.calendar,
            suffixCalendar: EODHD_EXCHANGE_CALENDAR[symbol.split('.').at(-1) ?? ''] ?? null,
            dividends: result.events.filter(event => event.kind === 'DIVIDEND').length,
            splits: result.events.filter(event => event.kind === 'SPLIT').length,
            rejectedDividends: result.rejectedDividends,
          })
          barRanges.push(range(entry.id, 'eodhd', result.records, row => row.session))
          log(`[eodhd] ${symbol}: ${result.records.length} bars, ${result.events.length} events`)
        } catch (error) {
          fail('eodhd', symbol, error)
        }
      }
    }
  }

  const krakenBars = new Map<string, DailyBar[]>()
  if (args.only.has('kraken_public')) {
    for (const entry of RESEARCH_UNIVERSE) {
      const pair = entry.providers.kraken
      if (!pair) continue
      try {
        const rows = record(
          'kraken_public',
          await fetchKrakenDailyHistory(client, { instrumentId: entry.id, pair })
        )
        krakenBars.set(entry.id, rows)
        // Kraken is primary only where Binance has no market; otherwise it is a cross-check.
        if (entry.providers.binance) {
          crossCheckBars.push(...rows)
        } else {
          bars.push(...rows)
          barRanges.push(range(entry.id, 'kraken_public', rows, row => row.session))
        }
        log(`[kraken_public] ${pair}: ${rows.length} bars`)
      } catch (error) {
        fail('kraken_public', pair, error)
      }
    }
  }

  if (args.only.has('binance_public')) {
    for (const entry of RESEARCH_UNIVERSE) {
      const mapping = entry.providers.binance
      if (!mapping) continue
      try {
        const rows = record(
          'binance_public',
          await fetchBinanceDailyHistory(client, { instrumentId: entry.id, mapping, nowMs })
        )
        bars.push(...rows)
        barRanges.push(range(entry.id, 'binance_public', rows, row => row.session))
        const reference = krakenBars.get(entry.id)
        if (reference) {
          const report = compareCloseSeries(rows, reference, { threshold: args.threshold })
          crossChecks.push({
            id: entry.id,
            primary: `binance_public:${mapping.symbol}`,
            reference: `kraken_public:${entry.providers.kraken}`,
            threshold: args.threshold,
            compared: report.compared,
            maxRelativeDeviation: report.maxRelativeDeviation,
            deviations: report.deviations.length,
            worst: [...report.deviations]
              .sort((a, b) => b.relativeDeviation - a.relativeDeviation)
              .slice(0, 5),
            missingInPrimary: report.missingInPrimary.length,
            missingInReference: report.missingInReference.length,
          })
        }
        log(`[binance_public] ${mapping.symbol}: ${rows.length} bars`)
      } catch (error) {
        fail('binance_public', mapping.symbol, error)
      }
    }
  }

  if (args.only.has('sec_edgar')) {
    const userAgent = process.env[SEC_USER_AGENT_ENV]
    if (!userAgent?.trim()) {
      skip('sec_edgar', `${SEC_USER_AGENT_ENV} not set: EDGAR not called`)
    } else {
      for (const registrant of SEC_WATCHLIST) {
        try {
          const result = await fetchSecFilings(client, {
            cik: registrant.cik,
            userAgent,
            includeOlder: true,
          })
          const rows = record('sec_edgar', result)
          filings.push(...rows)
          seriesRanges.push(
            range(
              `sec:${registrant.cik} ${result.entity.name}`,
              'sec_edgar',
              rows,
              row => row.filingDate
            )
          )
          log(`[sec_edgar] ${result.entity.name}: ${rows.length} filings`)
        } catch (error) {
          fail('sec_edgar', `CIK${registrant.cik}`, error)
        }
      }
    }
  }

  for (const source of SOURCES) {
    const report = reports[source]
    if (report.status !== 'skipped' && report.errors.length > 0) {
      report.status = report.requests > 0 ? 'partial' : 'failed'
    }
  }

  await mkdir(args.output, { recursive: true })
  const files: Record<string, readonly unknown[]> = {
    'instruments.jsonl': instruments,
    'bars.jsonl': bars,
    'crosscheck-bars.jsonl': crossCheckBars,
    'events.jsonl': events,
    'fx.jsonl': fx,
    'series.jsonl': series,
    'filings.jsonl': filings,
  }
  for (const [name, rows] of Object.entries(files)) {
    await writeFile(join(args.output, name), toJsonl(rows))
  }
  if (args.raw) {
    await mkdir(join(args.output, 'raw'), { recursive: true })
    for (const payload of payloads)
      await writeFile(join(args.output, 'raw', payload.sha256), payload.body)
  }
  const manifest = {
    startedAt,
    finishedAt: new Date().toISOString(),
    universe: RESEARCH_UNIVERSE.length,
    instrumentsWithoutEngineCalendar: withoutEngineCalendar,
    counts: Object.fromEntries(Object.entries(files).map(([name, rows]) => [name, rows.length])),
    sources: reports,
    bars: barRanges,
    series: seriesRanges,
    eodhdSymbolChecks: symbolChecks,
    cryptoCrossChecks: crossChecks,
    payloads: payloads.map(payload => ({
      source: payload.source,
      label: payload.label,
      receivedAt: payload.receivedAt,
      status: payload.status,
      contentType: payload.contentType,
      bytes: payload.body.byteLength,
      sha256: payload.sha256,
    })),
  }
  await writeFile(join(args.output, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

  console.log(`Wrote ${args.output}`)
  for (const [name, rows] of Object.entries(files)) console.log(`  ${name}: ${rows.length}`)
  for (const source of SOURCES) {
    const report = reports[source]
    console.log(
      `  ${source}: ${report.status} (${report.requests} requests, ${report.records} records, ${report.errors.length} errors)${
        report.note ? ` ${report.note}` : ''
      }`
    )
  }
  for (const row of [...barRanges, ...seriesRanges]) {
    console.log(`  ${row.id} [${row.source}] ${row.count} ${row.first ?? '-'} → ${row.last ?? '-'}`)
  }
  for (const check of crossChecks) {
    console.log(
      `  cross-check ${String(check.id)}: ${String(check.compared)} sessions, max deviation ${Number(check.maxRelativeDeviation).toFixed(4)}, ${String(check.deviations)} above threshold`
    )
  }
  return SOURCES.some(source => ['partial', 'failed'].includes(reports[source].status)) ? 1 : 0
}

process.exitCode = await main()
