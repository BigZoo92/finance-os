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
 *   --isins=ISIN[,ISIN]     EODHD: only these listings (by ISIN)
 *   --symbols=SYM[,SYM]     EODHD: only these listings (by EODHD symbol); with
 *                           --isins, the union
 *   --max-calls=N           EODHD: at most N calls in this run (within the budget)
 *   --eodhd-state=PATH      EODHD: last fetch dates per symbol (default
 *                           data/market-cache/eodhd-state.json, shared by runs)
 *   --no-ledger             EODHD: do not read DATABASE_URL (no held lines, local
 *                           call ledger in the state file)
 *
 * EODHD budget (free plan: 20 calls a day). The run never sends more than
 * EODHD_DAILY_CALL_BUDGET calls a UTC day (default 20), counted in the shared
 * `provider_call_budget` ledger when DATABASE_URL is set (the API's quote
 * refresh books the same ledger), else in the state file. Listings held in
 * the ledger go first, then the stalest; corporate events only when due
 * (`planEodhdRefresh`). Calls are booked before they are sent, a failed call
 * stays booked and is never retried, and EODHD requests make one attempt.
 *
 * Environment (server-side only, never printed): EODHD_API_KEY (EODHD is
 * skipped when absent), EODHD_DAILY_CALL_BUDGET, DATABASE_URL (optional, read
 * only for holdings and the call ledger), SEC_EDGAR_USER_AGENT (EDGAR is
 * skipped when absent; it has no default). Proxies come from HTTP(S)_PROXY as
 * usual.
 *
 * Progress goes to stderr, the summary to stdout. Exit codes: 0 every
 * attempted source succeeded, 1 partial (files written, failures listed in
 * the manifest), 2 usage error.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDbClient } from '../../packages/db/src/client'
import { createProviderCallBudget, utcDay } from '../../packages/db/src/market-data/call-budget'
import { heldIsinsAsOf } from '../../packages/db/src/market-data/held-isins'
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
  planEodhdRefresh,
  type RawPayload,
  RESEARCH_UNIVERSE,
  SEC_USER_AGENT_ENV,
  SEC_WATCHLIST,
  toMarketInstrument,
  type UniverseEntry,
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
const DEFAULT_EODHD_STATE = join(DEFAULT_OUTPUT, 'eodhd-state.json')
const DEFAULT_EODHD_DAILY_CALL_BUDGET = 20
const USAGE =
  'Usage: bun scripts/market-data/fetch-history.ts [output-dir] [--only=ecb,eodhd,binance_public,kraken_public,sec_edgar] [--raw] [--threshold=0.02] [--isins=…] [--symbols=…] [--max-calls=N] [--eodhd-state=PATH] [--no-ledger]'

/** Last fetch dates per symbol and, without a database, the local call ledger. */
type EodhdStateFile = {
  symbols: Record<string, { bars: string | null; events: string | null }>
  calls?: { day: string; used: number }
}

const readEodhdState = async (path: string): Promise<EodhdStateFile> => {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as Partial<EodhdStateFile>
    return { symbols: parsed.symbols ?? {}, ...(parsed.calls ? { calls: parsed.calls } : {}) }
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return { symbols: {} }
    throw error
  }
}

const writeEodhdState = async (path: string, state: EodhdStateFile) => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(state, null, 2)}\n`)
}

const listArg = (arg: string, name: string) =>
  new Set(
    arg
      .slice(name.length + 3)
      .split(',')
      .map(value => value.trim().toUpperCase())
      .filter(value => value.length > 0)
  )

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
  let isins: Set<string> | null = null
  let symbols: Set<string> | null = null
  let maxCalls: number | null = null
  let eodhdState = DEFAULT_EODHD_STATE
  let ledger = true
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else if (arg === '--raw') {
      raw = true
    } else if (arg === '--no-ledger') {
      ledger = false
    } else if (arg.startsWith('--isins=')) {
      isins = listArg(arg, 'isins')
    } else if (arg.startsWith('--symbols=')) {
      symbols = listArg(arg, 'symbols')
    } else if (arg.startsWith('--max-calls=')) {
      maxCalls = Number(arg.slice('--max-calls='.length))
      if (!(Number.isInteger(maxCalls) && maxCalls >= 0))
        throw new Error('--max-calls must be a non-negative integer')
    } else if (arg.startsWith('--eodhd-state=')) {
      eodhdState = resolve(arg.slice('--eodhd-state='.length))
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
  return { output, only, raw, threshold, isins, symbols, maxCalls, eodhdState, ledger }
}

const dailyBudgetFromEnv = () => {
  const raw = process.env.EODHD_DAILY_CALL_BUDGET?.trim()
  if (!raw) return DEFAULT_EODHD_DAILY_CALL_BUDGET
  const value = Number(raw)
  if (!(Number.isInteger(value) && value >= 0))
    throw new Error('EODHD_DAILY_CALL_BUDGET must be a non-negative integer')
  return value
}

type EodhdBudgetOutcome = {
  dailyLimit: number
  ledger: 'database' | 'state_file'
  usedBefore: number
  callsLeft: number
  heldListings: number
  planned: Array<{ symbol: string; held: boolean; events: boolean; calls: number }>
  booked: number
  deferred: string[]
  refused: string[]
  note?: string
}

/**
 * Plans the EODHD listings within today's budget, books each listing's calls
 * in the ledger before sending them and stops at the first refused booking
 * (another caller spent the budget): nothing is retried.
 */
const fetchEodhdWithinBudget = async (
  args: ReturnType<typeof parseArgs>,
  log: (line: string) => void,
  fetchOne: (entry: UniverseEntry, symbol: string, withEvents: boolean) => Promise<boolean>
): Promise<EodhdBudgetOutcome> => {
  const dailyLimit = dailyBudgetFromEnv()
  const today = utcDay(new Date())
  const state = await readEodhdState(args.eodhdState)
  const databaseUrl = args.ledger ? process.env.DATABASE_URL?.trim() : undefined
  const db = databaseUrl ? createDbClient(databaseUrl) : null
  const outcome: EodhdBudgetOutcome = {
    dailyLimit,
    ledger: db ? 'database' : 'state_file',
    usedBefore: 0,
    callsLeft: 0,
    heldListings: 0,
    planned: [],
    booked: 0,
    deferred: [],
    refused: [],
  }
  try {
    let heldIsins: string[] = []
    let reserve: (calls: number) => Promise<boolean>
    if (db) {
      try {
        const shared = createProviderCallBudget(db.db, { provider: 'eodhd', dailyLimit })
        heldIsins = await heldIsinsAsOf(db.db, new Date())
        outcome.usedBefore = await shared.used()
        reserve = shared.reserve
      } catch {
        // The shared ledger is the only guarantee against overspending with the API's refresh.
        outcome.note = 'call ledger unreachable (DATABASE_URL): EODHD not called'
        log(`[eodhd] ${outcome.note}`)
        return outcome
      }
    } else {
      let used = state.calls?.day === today ? state.calls.used : 0
      outcome.usedBefore = used
      reserve = async calls => {
        if (!(calls > 0) || used + calls > dailyLimit) return false
        used += calls
        state.calls = { day: today, used }
        await writeEodhdState(args.eodhdState, state)
        return true
      }
    }
    outcome.callsLeft = Math.max(
      0,
      Math.min(dailyLimit - outcome.usedBefore, args.maxCalls ?? Number.POSITIVE_INFINITY)
    )
    const plan = planEodhdRefresh({
      entries: RESEARCH_UNIVERSE,
      heldIsins: new Set(heldIsins),
      state: state.symbols,
      callsLeft: outcome.callsLeft,
      today,
      ...(args.isins || args.symbols
        ? {
            only: {
              ...(args.isins ? { isins: args.isins } : {}),
              ...(args.symbols ? { symbols: args.symbols } : {}),
            },
          }
        : {}),
    })
    outcome.heldListings = plan.items.filter(item => item.held).length
    outcome.planned = plan.items.map(({ symbol, held, events, calls }) => ({
      symbol,
      held,
      events,
      calls,
    }))
    outcome.deferred = [...plan.deferred]
    log(
      `[eodhd] budget ${dailyLimit}/day (${outcome.ledger}), ${outcome.usedBefore} already used, ${outcome.callsLeft} for this run: ${plan.items.length} listings (${outcome.heldListings} held), ${plan.deferred.length} deferred`
    )
    for (const [index, item] of plan.items.entries()) {
      const entry = RESEARCH_UNIVERSE.find(candidate => candidate.id === item.entryId)
      if (!entry) continue
      if (!(await reserve(item.calls))) {
        outcome.refused = plan.items.slice(index).map(rest => rest.symbol)
        outcome.note = `daily budget reached by another caller: ${outcome.refused.length} listings not called`
        log(`[eodhd] ${outcome.note}`)
        break
      }
      outcome.booked += item.calls
      const ok = await fetchOne(entry, item.symbol, item.events)
      if (ok) {
        state.symbols[item.symbol] = {
          bars: today,
          events: item.events ? today : (state.symbols[item.symbol]?.events ?? null),
        }
      }
      await writeEodhdState(args.eodhdState, state)
    }
    return outcome
  } finally {
    await db?.close()
  }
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
  let eodhdBudget: EodhdBudgetOutcome | null = null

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
      // One attempt per request: a retry would be another billed call.
      const eodhdClient = createHttpClient({ timeoutMs: 60_000, maxAttempts: 1 })
      const outcome = await fetchEodhdWithinBudget(args, log, async (entry, symbol, withEvents) => {
        if (entry.calendar === 'CRYPTO') return false
        try {
          const result = await fetchEodhdDailyHistory(eodhdClient, {
            symbol,
            instrumentId: entry.id,
            calendar: entry.calendar,
            currency: entry.currency,
            apiKey,
            events: withEvents,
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
          return true
        } catch (error) {
          fail('eodhd', symbol, error)
          return false
        }
      })
      eodhdBudget = outcome
      if (outcome.note) reports.eodhd.note = outcome.note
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
    eodhdBudget,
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
