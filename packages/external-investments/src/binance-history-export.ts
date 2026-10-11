import type { ProviderRetryPolicy } from '@finance-os/provider-runtime/policy'
import type {
  BinanceAccountInfo,
  BinanceAssetDividend,
  BinanceCashFlow,
  BinanceConvertTrade,
  BinanceDustLogEntry,
  BinanceFiatHistoryPage,
  BinanceFiatOrder,
  BinanceFiatPayment,
  BinanceFiatTransactionType,
  BinanceTrade,
  createBinanceReadonlyClient,
} from './binance-readonly-client'
import { absDecimalUnits, formatDecimalUnits, parseDecimalUnits } from './decimal'
import {
  ExternalInvestmentProviderError,
  toExternalInvestmentErrorCode,
  toSafeExternalInvestmentErrorMessage,
} from './errors'
import { abortableSleep, createRequestPacer, isAbortError, type Sleep } from './request-pacer'
import type { ExternalInvestmentErrorCode } from './types'

/**
 * Full Binance history export for data preservation (French crypto tax,
 * article 150 VH bis: total acquisition price since the origin).
 *
 * Strictly read-only: every call goes through the signed GET allowlist of
 * `createBinanceReadonlyClient`. Sections:
 * - trades: every symbol touching an asset seen in balances or histories, any
 *   quote asset and any status (delisted pairs included), paged with `fromId`
 *   until exhaustion; assets met in trades extend the scan transitively;
 * - deposits, withdrawals, convert, dust, distributions, fiat orders and fiat
 *   payments: walked in windows that respect each endpoint's documented
 *   maximum interval, from `since` (default: Binance's launch) to `until`.
 * Requests are spaced from each endpoint's documented weight so the export
 * stays under the published limits; transient failures (429, 5xx, timeouts)
 * are retried by the provider operation policy configured on the client.
 */

export type BinanceHistoryClient = Pick<
  ReturnType<typeof createBinanceReadonlyClient>,
  | 'getAccountInfo'
  | 'getExchangeInfo'
  | 'getTrades'
  | 'getDeposits'
  | 'getWithdrawals'
  | 'getConvertTradeFlow'
  | 'getDustLog'
  | 'getAssetDividends'
  | 'getFiatOrders'
  | 'getFiatPayments'
>

export type BinanceSymbolDefinition = { symbol: string; baseAsset: string; quoteAsset: string }

export type BinanceHistorySection =
  | 'account'
  | 'exchangeInfo'
  | 'trades'
  | 'deposits'
  | 'withdrawals'
  | 'convertTrades'
  | 'dustLog'
  | 'assetDividends'
  | 'fiatOrders'
  | 'fiatPayments'

export type BinanceHistoryFailure = {
  scope: string
  code: ExternalInvestmentErrorCode
  statusCode: number | null
  message: string
}

export type BinanceHistorySectionReport = {
  status: 'complete' | 'partial' | 'failed' | 'not_run'
  requests: number
  records: number
  failures: BinanceHistoryFailure[]
  notes: string[]
}

export type BinanceHistoryBalance = { asset: string; free: string; locked: string }

export type BinanceHistoryExportBundle = {
  schemaVersion: 'finance-os.binance-history-export.v1'
  provider: 'binance'
  generatedAt: string
  range: { since: string; until: string }
  /** True only when every section completed without failure or interruption. */
  complete: boolean
  stopReason: string | null
  account: {
    snapshotAt: string | null
    accountType: string | null
    /** Spot balances (free + locked) that are not zero. */
    balances: BinanceHistoryBalance[]
  }
  symbols: {
    mode: 'discovered' | 'all_exchange_symbols'
    exchangeSymbolCount: number
    /** Assets whose symbols were scanned. */
    assets: string[]
    scanned: string[]
    /** Base and quote of every symbol with at least one trade. */
    traded: BinanceSymbolDefinition[]
  }
  /** Records are kept exactly as Binance returned them, unknown fields included. */
  trades: BinanceTrade[]
  deposits: BinanceCashFlow[]
  withdrawals: BinanceCashFlow[]
  convertTrades: BinanceConvertTrade[]
  dustLog: BinanceDustLogEntry[]
  assetDividends: BinanceAssetDividend[]
  fiatDeposits: BinanceFiatOrder[]
  fiatWithdrawals: BinanceFiatOrder[]
  fiatBuys: BinanceFiatPayment[]
  fiatSells: BinanceFiatPayment[]
  sections: Record<BinanceHistorySection, BinanceHistorySectionReport>
}

export type BinanceHistoryProgressEvent =
  | { type: 'section_started'; section: BinanceHistorySection }
  | {
      type: 'section_finished'
      section: BinanceHistorySection
      status: BinanceHistorySectionReport['status']
      requests: number
      records: number
      failures: number
    }
  | {
      type: 'trades_progress'
      scannedSymbols: number
      pendingSymbols: number
      symbolsWithTrades: number
      trades: number
    }
  | {
      type: 'failure'
      section: BinanceHistorySection
      failure: BinanceHistoryFailure
      stops: 'run' | 'section' | null
    }

export type BinanceHistoryExportOptions = {
  /** A read-only client, ideally configured with BINANCE_HISTORY_EXPORT_RETRY_POLICY. */
  client: BinanceHistoryClient
  /** Earliest instant covered by the windowed sections (epoch ms). Default: 2017-07-01. */
  since?: number
  /** Latest instant covered by the windowed sections (epoch ms). Default: now. */
  until?: number
  /** Scan every exchange symbol instead of the symbols reachable from the account's assets. */
  scanAllSymbols?: boolean
  /** Pairs absent from exchangeInfo (long-delisted), scanned when their assets are reached. */
  extraSymbols?: readonly BinanceSymbolDefinition[]
  now?: () => number
  sleep?: Sleep
  signal?: AbortSignal
  onProgress?: (event: BinanceHistoryProgressEvent) => void
}

/**
 * Retry policy for export clients: transient failures (429, 5xx, timeouts) are
 * retried after about 15 s, 30 s and 60 s, past a one-minute rate-limit window.
 */
export const BINANCE_HISTORY_EXPORT_RETRY_POLICY: ProviderRetryPolicy = {
  maxAttempts: 4,
  baseDelayMs: 15_000,
  maxDelayMs: 60_000,
}

const DAY_MS = 86_400_000
/** Binance opened in July 2017: the default start covers the exchange's whole lifetime. */
export const BINANCE_HISTORY_DEFAULT_SINCE = Date.UTC(2017, 6, 1)
/** Binance only returns dust conversions after 2020-12-01 (documented). */
const DUST_LOG_EARLIEST = Date.UTC(2020, 11, 1)

// Windows are inclusive [start, start + length - 1], so each interval stays
// strictly below the documented maximum.
/** Deposit and withdrawal history: "must be less than 90 days". */
const CAPITAL_WINDOW_MS = 90 * DAY_MS
/** Convert trade history: "the maximum interval ... is 30 days". */
const CONVERT_WINDOW_MS = 30 * DAY_MS
/** Asset dividend record: "cannot be more than 180 days". */
const DIVIDEND_WINDOW_MS = 180 * DAY_MS
/**
 * The dust log and fiat histories document no maximum interval; the 90-day
 * convention of the capital endpoints guards against an undocumented cap.
 */
const UNDOCUMENTED_RANGE_WINDOW_MS = 90 * DAY_MS
/** A truncated window is halved down to this length before giving up. */
const MIN_SPLIT_WINDOW_MS = 60 * 60 * 1000
/** Safety stop for offset or page pagination inside one window. */
const MAX_PAGES_PER_WINDOW = 100

const TRADES_PAGE_LIMIT = 1000
const CAPITAL_PAGE_LIMIT = 1000
const CONVERT_PAGE_LIMIT = 1000
const DIVIDEND_PAGE_LIMIT = 500
/** "Only return last 100 records" (dust log). */
const DUST_LOG_RECORD_CAP = 100
const FIAT_PAGE_ROWS = 500

const PATHS = {
  myTrades: '/api/v3/myTrades',
  deposits: '/sapi/v1/capital/deposit/hisrec',
  withdrawals: '/sapi/v1/capital/withdraw/history',
  convertTrades: '/sapi/v1/convert/tradeFlow',
  dustLog: '/sapi/v1/asset/dribblet',
  assetDividends: '/sapi/v1/asset/assetDividend',
  fiatOrders: '/sapi/v1/fiat/orders',
  fiatPayments: '/sapi/v1/fiat/payments',
} as const

/** Share of each documented limit the export allows itself, leaving room for the worker sync. */
const RATE_LIMIT_BUDGET_RATIO = 0.8
const MIN_REQUEST_INTERVAL_MS = 100
/** Every /sapi endpoint has its own per-minute budget (documented in "General Info"). */
const SAPI_IP_LIMIT_PER_MINUTE = 12_000
const SAPI_UID_LIMIT_PER_MINUTE = 180_000
/** Conservative REQUEST_WEIGHT budget when exchangeInfo announces none. */
const FALLBACK_REQUEST_WEIGHT_PER_MINUTE = 1200

const pacingInterval = (weight: number, limitPerMinute: number) =>
  Math.max(
    MIN_REQUEST_INTERVAL_MS,
    Math.ceil((weight * 60_000) / (limitPerMinute * RATE_LIMIT_BUDGET_RATIO))
  )

/**
 * Minimum spacing (ms) between two calls of each endpoint, from the documented
 * weights (developers.binance.com, read 2026-10-10): myTrades 20 (IP, shared
 * /api/v3 REQUEST_WEIGHT budget), deposit history 1 (IP), withdraw history
 * 18,000 (UID), convert tradeFlow 3,000 (UID), dust log 1 (IP), asset
 * dividend 10 (IP), fiat orders 45,000 (UID), fiat payments 1 (IP).
 */
export const computeBinanceHistoryPacing = (requestWeightPerMinute: number) => ({
  [PATHS.myTrades]: pacingInterval(20, requestWeightPerMinute),
  [PATHS.deposits]: pacingInterval(1, SAPI_IP_LIMIT_PER_MINUTE),
  [PATHS.withdrawals]: pacingInterval(18_000, SAPI_UID_LIMIT_PER_MINUTE),
  [PATHS.convertTrades]: pacingInterval(3_000, SAPI_UID_LIMIT_PER_MINUTE),
  [PATHS.dustLog]: pacingInterval(1, SAPI_IP_LIMIT_PER_MINUTE),
  [PATHS.assetDividends]: pacingInterval(10, SAPI_IP_LIMIT_PER_MINUTE),
  [PATHS.fiatOrders]: pacingInterval(45_000, SAPI_UID_LIMIT_PER_MINUTE),
  [PATHS.fiatPayments]: pacingInterval(1, SAPI_IP_LIMIT_PER_MINUTE),
})

export type TimeWindow = { startTime: number; endTime: number }

/** Consecutive inclusive windows of at most `windowMs` covering [since, until], oldest first. */
export const splitTimeRange = (since: number, until: number, windowMs: number): TimeWindow[] => {
  if (!(windowMs >= 1) || !Number.isFinite(since) || !Number.isFinite(until)) {
    throw new RangeError('splitTimeRange needs finite bounds and a positive window.')
  }
  const windows: TimeWindow[] = []
  for (let startTime = since; startTime <= until; startTime += windowMs) {
    windows.push({ startTime, endTime: Math.min(startTime + windowMs - 1, until) })
  }
  return windows
}

const SECTIONS: readonly BinanceHistorySection[] = [
  'account',
  'exchangeInfo',
  'trades',
  'deposits',
  'withdrawals',
  'convertTrades',
  'dustLog',
  'assetDividends',
  'fiatOrders',
  'fiatPayments',
]

type SectionState = {
  started: boolean
  requests: number
  succeeded: number
  records: number
  failures: BinanceHistoryFailure[]
  notes: string[]
  interrupted: boolean
  halted: boolean
}

const createSectionState = (): SectionState => ({
  started: false,
  requests: 0,
  succeeded: 0,
  records: 0,
  failures: [],
  notes: [],
  interrupted: false,
  halted: false,
})

const sectionStatus = (state: SectionState): BinanceHistorySectionReport['status'] => {
  if (!state.started || (state.interrupted && state.requests === 0)) return 'not_run'
  if (state.failures.length === 0 && !state.interrupted) return 'complete'
  return state.succeeded === 0 ? 'failed' : 'partial'
}

/** Thrown by the request helper once the run or the section is stopping; never escapes. */
class ExportStoppedError extends Error {
  constructor() {
    super('Binance history export stopped.')
    this.name = 'ExportStoppedError'
  }
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const schemaError = (message: string) =>
  new ExternalInvestmentProviderError({
    provider: 'binance',
    code: 'PROVIDER_SCHEMA_CHANGED',
    message,
  })

const expectArray = <T>(value: unknown, label: string): T[] => {
  if (!Array.isArray(value)) {
    throw schemaError(`Binance ${label} returned an unexpected payload.`)
  }
  return value as T[]
}

const expectObject = (value: unknown, label: string) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw schemaError(`Binance ${label} returned an unexpected payload.`)
  }
  return value as Record<string, unknown>
}

const isoTime = (epochMs: number) => new Date(epochMs).toISOString()
const windowScope = (window: TimeWindow) =>
  `${isoTime(window.startTime)}..${isoTime(window.endTime)}`

const normalizeAsset = (value: unknown) =>
  typeof value === 'string' ? value.trim().toUpperCase() : ''

/** Stable record key: the provider identifier when present, else the record itself. */
const recordKey = (identifier: unknown, record: unknown) =>
  (typeof identifier === 'string' && identifier.length > 0) || typeof identifier === 'number'
    ? String(identifier)
    : JSON.stringify(record)

/** Simple Earn flexible positions show up in Spot balances as `LD<asset>`. */
const SIMPLE_EARN_ASSET_PATTERN = /^LD[A-Z0-9]{2,}$/

const readRequestWeightPerMinute = (exchangeInfo: Record<string, unknown>) => {
  const rateLimits = Array.isArray(exchangeInfo.rateLimits) ? exchangeInfo.rateLimits : []
  for (const entry of rateLimits) {
    const limit = asRecord(entry)
    if (
      limit.rateLimitType === 'REQUEST_WEIGHT' &&
      limit.interval === 'MINUTE' &&
      limit.intervalNum === 1 &&
      typeof limit.limit === 'number' &&
      limit.limit > 0
    ) {
      return limit.limit
    }
  }
  return null
}

const readExchangeSymbols = (exchangeInfo: Record<string, unknown>) => {
  const symbols = Array.isArray(exchangeInfo.symbols) ? exchangeInfo.symbols : []
  return symbols.flatMap((entry): BinanceSymbolDefinition[] => {
    const symbol = asRecord(entry)
    const id = normalizeAsset(symbol.symbol)
    const baseAsset = normalizeAsset(symbol.baseAsset)
    const quoteAsset = normalizeAsset(symbol.quoteAsset)
    // Every status is kept: delisted (BREAK) pairs still hold historical trades.
    return id && baseAsset && quoteAsset ? [{ symbol: id, baseAsset, quoteAsset }] : []
  })
}

const readNonZeroBalances = (accountInfo: BinanceAccountInfo): BinanceHistoryBalance[] =>
  expectArray<unknown>(accountInfo.balances ?? [], 'account balances').flatMap(entry => {
    const balance = asRecord(entry)
    const asset = normalizeAsset(balance.asset)
    const free = parseDecimalUnits(balance.free)
    const locked = parseDecimalUnits(balance.locked)
    if (!asset || free === null || locked === null || free + locked === 0n) {
      return []
    }
    return [{ asset, free: String(balance.free), locked: String(balance.locked) }]
  })

const nextTradeId = (page: readonly BinanceTrade[], fromId: number) => {
  let maxId = -1
  for (const trade of page) {
    const id = Number(trade.id)
    if (Number.isSafeInteger(id) && id > maxId) {
      maxId = id
    }
  }
  if (maxId < fromId) {
    throw schemaError('Binance myTrades pagination did not advance past fromId.')
  }
  return maxId + 1
}

const cashFlowKey = (flow: BinanceCashFlow) =>
  recordKey(
    flow.id,
    `${flow.txId ?? ''}:${flow.coin}:${flow.amount}:${flow.insertTime ?? flow.applyTime ?? ''}`
  )

const cashFlowTime = (flow: BinanceCashFlow) =>
  typeof flow.insertTime === 'number' ? isoTime(flow.insertTime) : String(flow.applyTime ?? '')

/** Sorts by time, then by key, so exports of the same data are byte-identical. */
const byTimeThenKey =
  <T>(time: (item: T) => number | string, key: (item: T) => string) =>
  (left: T, right: T) => {
    const leftTime = time(left)
    const rightTime = time(right)
    if (leftTime !== rightTime) {
      return leftTime < rightTime ? -1 : 1
    }
    return key(left).localeCompare(key(right))
  }

export const exportBinanceHistory = async ({
  client,
  since = BINANCE_HISTORY_DEFAULT_SINCE,
  until: requestedUntil,
  scanAllSymbols = false,
  extraSymbols = [],
  now = () => Date.now(),
  sleep = abortableSleep,
  signal,
  onProgress,
}: BinanceHistoryExportOptions): Promise<BinanceHistoryExportBundle> => {
  const startedAt = now()
  const until = requestedUntil ?? startedAt
  if (!Number.isFinite(since) || !Number.isFinite(until) || since > until) {
    throw new RangeError('Binance history export needs since <= until.')
  }

  const pace = createRequestPacer({ now, sleep })
  const states = Object.fromEntries(
    SECTIONS.map(section => [section, createSectionState()])
  ) as Record<BinanceHistorySection, SectionState>
  let stopReason: string | null = null
  const isStopping = () => stopReason !== null || signal?.aborted === true

  const startSection = (section: BinanceHistorySection) => {
    states[section].started = true
    onProgress?.({ type: 'section_started', section })
  }

  const finishSection = (section: BinanceHistorySection) => {
    const state = states[section]
    onProgress?.({
      type: 'section_finished',
      section,
      status: sectionStatus(state),
      requests: state.requests,
      records: state.records,
      failures: state.failures.length,
    })
  }

  /** One paced provider call, counted against its section. */
  const request = async <T>(
    section: BinanceHistorySection,
    pacing: { path: string; intervalMs: number } | null,
    call: () => Promise<T>
  ) => {
    const state = states[section]
    if (isStopping() || state.halted) throw new ExportStoppedError()
    if (pacing) await pace(pacing.path, pacing.intervalMs, signal)
    if (isStopping() || state.halted) throw new ExportStoppedError()
    state.requests += 1
    const value = await call()
    state.succeeded += 1
    return value
  }

  /** Records a failure and decides whether the scope, the section or the whole run stops. */
  const handleFailure = (
    section: BinanceHistorySection,
    scope: string,
    error: unknown
  ): 'continue' | 'halt' => {
    const state = states[section]
    if (error instanceof ExportStoppedError || isAbortError(error) || signal?.aborted) {
      state.interrupted = true
      if (stopReason === null && (signal?.aborted || isAbortError(error))) {
        stopReason = 'cancelled'
      }
      return 'halt'
    }
    const failure: BinanceHistoryFailure = {
      scope,
      code: toExternalInvestmentErrorCode(error),
      statusCode: error instanceof ExternalInvestmentProviderError ? error.statusCode : null,
      message: toSafeExternalInvestmentErrorMessage(error).slice(0, 300),
    }
    state.failures.push(failure)
    let stops: 'run' | 'section' | null = null
    if (section === 'account') {
      // The first signed call validates key, permissions, IP restriction and
      // clock: when it fails after the policy's retries, every later call would too.
      stops = 'run'
    } else if (error instanceof ExternalInvestmentProviderError) {
      if (error.statusCode === 418 || error.code === 'PROVIDER_PERMISSION_UNSAFE') {
        // 418: the IP is banned; every further request would extend the ban.
        stops = 'run'
      } else if (
        error.code === 'PROVIDER_CREDENTIALS_INVALID' ||
        error.code === 'PROVIDER_RATE_LIMITED'
      ) {
        // An endpoint-specific 401/403, or still limited after the policy's
        // back-off: stop hitting this endpoint, keep the other sections going.
        stops = 'section'
      }
    }
    onProgress?.({ type: 'failure', section, failure, stops })
    if (stops === 'run') {
      const status = failure.statusCode === null ? '' : ` (HTTP ${failure.statusCode})`
      stopReason ??= `${failure.code}${status} during ${section}`
      return 'halt'
    }
    if (stops === 'section') {
      state.halted = true
      return 'halt'
    }
    return 'continue'
  }

  /**
   * Fetches windows oldest first. A window reported as truncated is halved
   * and refetched, down to MIN_SPLIT_WINDOW_MS.
   */
  const collectWindows = async <T>({
    section,
    scopePrefix,
    windows,
    fetchWindow,
    onItems,
  }: {
    section: BinanceHistorySection
    scopePrefix: string
    windows: readonly TimeWindow[]
    fetchWindow: (window: TimeWindow) => Promise<{ items: T[]; truncated: boolean }>
    onItems: (items: readonly T[]) => void
  }) => {
    const state = states[section]
    const pending = [...windows].reverse()
    while (pending.length > 0 && !state.halted && !isStopping()) {
      const window = pending.pop()
      if (!window) break
      try {
        const { items, truncated } = await fetchWindow(window)
        const length = window.endTime - window.startTime + 1
        if (truncated && length > MIN_SPLIT_WINDOW_MS) {
          const middle = window.startTime + Math.floor(length / 2)
          pending.push(
            { startTime: middle, endTime: window.endTime },
            { startTime: window.startTime, endTime: middle - 1 }
          )
          continue
        }
        if (truncated) {
          state.failures.push({
            scope: `${scopePrefix}${windowScope(window)}`,
            code: 'PROVIDER_PARTIAL_DATA',
            statusCode: null,
            message: 'Window still hit the page limit at the minimum split size.',
          })
        }
        onItems(items)
      } catch (error) {
        if (handleFailure(section, `${scopePrefix}${windowScope(window)}`, error) === 'halt') {
          break
        }
      }
    }
    if (pending.length > 0) {
      state.interrupted = true
      state.notes.push(`${scopePrefix}${pending.length} window(s) not fetched.`)
    }
  }

  // --- Account snapshot and symbol metadata ----------------------------------
  const account: BinanceHistoryExportBundle['account'] = {
    snapshotAt: null,
    accountType: null,
    balances: [],
  }
  startSection('account')
  try {
    const accountInfo = expectObject(
      await request('account', null, () => client.getAccountInfo()),
      'account'
    ) as BinanceAccountInfo
    account.snapshotAt = isoTime(now())
    account.accountType =
      typeof accountInfo.accountType === 'string' ? accountInfo.accountType : null
    account.balances = readNonZeroBalances(accountInfo)
    states.account.records = account.balances.length
  } catch (error) {
    handleFailure('account', 'account', error)
  }
  finishSection('account')

  const symbolsByAsset = new Map<string, BinanceSymbolDefinition[]>()
  const allSymbols = new Map<string, BinanceSymbolDefinition>()
  const indexSymbol = (definition: BinanceSymbolDefinition) => {
    if (allSymbols.has(definition.symbol)) return
    allSymbols.set(definition.symbol, definition)
    for (const asset of new Set([definition.baseAsset, definition.quoteAsset])) {
      const definitions = symbolsByAsset.get(asset)
      if (definitions) {
        definitions.push(definition)
      } else {
        symbolsByAsset.set(asset, [definition])
      }
    }
  }
  let exchangeSymbolCount = 0
  let requestWeightPerMinute = FALLBACK_REQUEST_WEIGHT_PER_MINUTE
  if (!isStopping()) {
    startSection('exchangeInfo')
    try {
      const exchangeInfo = expectObject(
        await request('exchangeInfo', null, () => client.getExchangeInfo()),
        'exchangeInfo'
      )
      for (const definition of readExchangeSymbols(exchangeInfo)) {
        indexSymbol(definition)
      }
      exchangeSymbolCount = allSymbols.size
      requestWeightPerMinute = readRequestWeightPerMinute(exchangeInfo) ?? requestWeightPerMinute
      states.exchangeInfo.records = exchangeSymbolCount
    } catch (error) {
      handleFailure('exchangeInfo', 'exchangeInfo', error)
    }
    finishSection('exchangeInfo')
  }
  for (const definition of extraSymbols) {
    const symbol = normalizeAsset(definition.symbol)
    const baseAsset = normalizeAsset(definition.baseAsset)
    const quoteAsset = normalizeAsset(definition.quoteAsset)
    if (symbol && baseAsset && quoteAsset) {
      indexSymbol({ symbol, baseAsset, quoteAsset })
    }
  }
  for (const definitions of symbolsByAsset.values()) {
    definitions.sort((left, right) => left.symbol.localeCompare(right.symbol))
  }
  const pacing = computeBinanceHistoryPacing(requestWeightPerMinute)
  const paced = (path: keyof typeof pacing) => ({ path, intervalMs: pacing[path] })

  // --- Trades: transitive closure over the assets met ------------------------
  const knownAssets = new Set<string>()
  const scanned = new Set<string>()
  const queued = new Set<string>()
  const queue: BinanceSymbolDefinition[] = []
  const traded = new Map<string, BinanceSymbolDefinition>()
  const trades: BinanceTrade[] = []
  const seenTrades = new Set<string>()

  const enqueue = (definition: BinanceSymbolDefinition) => {
    if (scanned.has(definition.symbol) || queued.has(definition.symbol)) return
    queued.add(definition.symbol)
    queue.push(definition)
  }

  const addAssets = (assets: Iterable<unknown>) => {
    const fresh = [...new Set([...assets].map(normalizeAsset))]
      .filter(asset => asset.length > 0 && !knownAssets.has(asset))
      .sort()
    for (const asset of fresh) {
      knownAssets.add(asset)
      for (const definition of symbolsByAsset.get(asset) ?? []) {
        enqueue(definition)
      }
    }
  }

  const emitTradesProgress = () =>
    onProgress?.({
      type: 'trades_progress',
      scannedSymbols: scanned.size,
      pendingSymbols: queue.length,
      symbolsWithTrades: traded.size,
      trades: trades.length,
    })

  const drainTradeQueue = async () => {
    const state = states.trades
    while (!state.halted && !isStopping()) {
      const definition = queue.shift()
      if (!definition) return
      queued.delete(definition.symbol)
      const requestsBefore = state.requests
      let fromId = 0
      let found = 0
      let halt = false
      const commissionAssets = new Set<string>()
      try {
        for (;;) {
          const page = expectArray<BinanceTrade>(
            await request('trades', paced(PATHS.myTrades), () =>
              client.getTrades({ symbol: definition.symbol, fromId, limit: TRADES_PAGE_LIMIT })
            ),
            'myTrades'
          )
          for (const trade of page) {
            const key = `${definition.symbol}:${String(trade.id)}`
            if (seenTrades.has(key)) continue
            seenTrades.add(key)
            trades.push(trade)
            commissionAssets.add(normalizeAsset(trade.commissionAsset))
            found += 1
          }
          if (page.length < TRADES_PAGE_LIMIT) break
          fromId = nextTradeId(page, fromId)
        }
      } catch (error) {
        halt = handleFailure('trades', `${definition.symbol} fromId=${fromId}`, error) === 'halt'
      }
      if (halt && state.requests === requestsBefore) {
        // Stopped before its first request: the symbol stays pending, not scanned.
        queue.unshift(definition)
        queued.add(definition.symbol)
        return
      }
      scanned.add(definition.symbol)
      // Trades already received are kept even when a later page failed.
      if (found > 0) {
        traded.set(definition.symbol, definition)
        addAssets([definition.baseAsset, definition.quoteAsset, ...commissionAssets])
      }
      state.records = trades.length
      if (scanned.size % 25 === 0) emitTradesProgress()
      if (halt) return
    }
  }

  // --- Windowed histories ----------------------------------------------------
  const deposits = new Map<string, BinanceCashFlow>()
  const withdrawals = new Map<string, BinanceCashFlow>()
  const convertTrades = new Map<string, BinanceConvertTrade>()
  const dustLog = new Map<string, BinanceDustLogEntry>()
  const assetDividends = new Map<string, BinanceAssetDividend>()
  const fiatOrders = {
    0: new Map<string, BinanceFiatOrder>(),
    1: new Map<string, BinanceFiatOrder>(),
  }
  const fiatPayments = {
    0: new Map<string, BinanceFiatPayment>(),
    1: new Map<string, BinanceFiatPayment>(),
  }

  const runCapitalHistory = async (section: 'deposits' | 'withdrawals') => {
    const target = section === 'deposits' ? deposits : withdrawals
    const fetchPage = section === 'deposits' ? client.getDeposits : client.getWithdrawals
    await collectWindows({
      section,
      scopePrefix: '',
      windows: splitTimeRange(since, until, CAPITAL_WINDOW_MS),
      fetchWindow: async window => {
        const items: BinanceCashFlow[] = []
        for (let page = 0; page < MAX_PAGES_PER_WINDOW; page += 1) {
          const records = expectArray<BinanceCashFlow>(
            await request(section, paced(PATHS[section]), () =>
              fetchPage({
                startTime: window.startTime,
                endTime: window.endTime,
                offset: page * CAPITAL_PAGE_LIMIT,
                limit: CAPITAL_PAGE_LIMIT,
              })
            ),
            section
          )
          items.push(...records)
          if (records.length < CAPITAL_PAGE_LIMIT) return { items, truncated: false }
        }
        return { items, truncated: true }
      },
      onItems: items => {
        for (const item of items) target.set(cashFlowKey(item), item)
        states[section].records = target.size
      },
    })
  }

  const runConvertHistory = async () => {
    states.convertTrades.notes.push(
      'Convert orderId values above 2^53 lose precision once parsed; quoteId is the stable identifier.'
    )
    await collectWindows({
      section: 'convertTrades',
      scopePrefix: '',
      windows: splitTimeRange(since, until, CONVERT_WINDOW_MS),
      fetchWindow: async window => {
        const response = expectObject(
          await request('convertTrades', paced(PATHS.convertTrades), () =>
            client.getConvertTradeFlow({
              startTime: window.startTime,
              endTime: window.endTime,
              limit: CONVERT_PAGE_LIMIT,
            })
          ),
          'convert tradeFlow'
        )
        const items = expectArray<BinanceConvertTrade>(response.list ?? [], 'convert tradeFlow')
        return {
          items,
          truncated: response.moreData === true || items.length >= CONVERT_PAGE_LIMIT,
        }
      },
      onItems: items => {
        for (const item of items) convertTrades.set(recordKey(item.quoteId, item), item)
        states.convertTrades.records = convertTrades.size
      },
    })
  }

  const runDustLog = async () => {
    states.dustLog.notes.push(
      'Binance only returns dust conversions after 2020-12-01 and at most the last 100 per request.'
    )
    const dustSince = Math.max(since, DUST_LOG_EARLIEST)
    await collectWindows({
      section: 'dustLog',
      scopePrefix: '',
      windows:
        dustSince <= until ? splitTimeRange(dustSince, until, UNDOCUMENTED_RANGE_WINDOW_MS) : [],
      fetchWindow: async window => {
        const response = expectObject(
          await request('dustLog', paced(PATHS.dustLog), () =>
            client.getDustLog({ startTime: window.startTime, endTime: window.endTime })
          ),
          'dust log'
        )
        const items = expectArray<BinanceDustLogEntry>(
          response.userAssetDribblets ?? [],
          'dust log'
        )
        return { items, truncated: items.length >= DUST_LOG_RECORD_CAP }
      },
      onItems: items => {
        for (const item of items) dustLog.set(recordKey(item.transId, item), item)
        states.dustLog.records = dustLog.size
      },
    })
  }

  const runDividendHistory = () =>
    collectWindows({
      section: 'assetDividends',
      scopePrefix: '',
      windows: splitTimeRange(since, until, DIVIDEND_WINDOW_MS),
      fetchWindow: async window => {
        const response = expectObject(
          await request('assetDividends', paced(PATHS.assetDividends), () =>
            client.getAssetDividends({
              startTime: window.startTime,
              endTime: window.endTime,
              limit: DIVIDEND_PAGE_LIMIT,
            })
          ),
          'asset dividends'
        )
        const items = expectArray<BinanceAssetDividend>(response.rows ?? [], 'asset dividends')
        return { items, truncated: items.length >= DIVIDEND_PAGE_LIMIT }
      },
      onItems: items => {
        for (const item of items) {
          assetDividends.set(`${recordKey(item.tranId, item)}:${recordKey(item.id, item)}`, item)
        }
        states.assetDividends.records = assetDividends.size
      },
    })

  const runFiatHistory = async <TRecord extends { orderNo: string }>(
    section: 'fiatOrders' | 'fiatPayments',
    targets: Record<BinanceFiatTransactionType, Map<string, TRecord>>,
    fetchPage: (params: {
      transactionType: BinanceFiatTransactionType
      beginTime: number
      endTime: number
      page: number
      rows: number
    }) => Promise<BinanceFiatHistoryPage<TRecord>>
  ) => {
    for (const transactionType of [0, 1] as const) {
      await collectWindows({
        section,
        scopePrefix: `transactionType=${transactionType} `,
        windows: splitTimeRange(since, until, UNDOCUMENTED_RANGE_WINDOW_MS),
        fetchWindow: async window => {
          const items: TRecord[] = []
          for (let page = 1; page <= MAX_PAGES_PER_WINDOW; page += 1) {
            const response = expectObject(
              await request(section, paced(PATHS[section]), () =>
                fetchPage({
                  transactionType,
                  beginTime: window.startTime,
                  endTime: window.endTime,
                  page,
                  rows: FIAT_PAGE_ROWS,
                })
              ),
              section
            )
            if (response.success === false) {
              throw schemaError(`Binance ${section} reported an unsuccessful response.`)
            }
            const records = expectArray<TRecord>(response.data ?? [], section)
            items.push(...records)
            const total = typeof response.total === 'number' ? response.total : null
            if (records.length < FIAT_PAGE_ROWS || (total !== null && items.length >= total)) {
              return { items, truncated: false }
            }
          }
          return { items, truncated: true }
        },
        onItems: items => {
          for (const item of items)
            targets[transactionType].set(recordKey(item.orderNo, item), item)
          states[section].records = targets[0].size + targets[1].size
        },
      })
    }
  }

  /** Runs one section; an unexpected error is recorded instead of losing the whole export. */
  const runSection = async (section: BinanceHistorySection, run: () => Promise<void>) => {
    startSection(section)
    try {
      await run()
    } catch (error) {
      handleFailure(section, section, error)
    }
    finishSection(section)
  }

  if (!isStopping()) {
    startSection('trades')
    if (scanAllSymbols) {
      for (const definition of [...allSymbols.values()].sort((left, right) =>
        left.symbol.localeCompare(right.symbol)
      )) {
        enqueue(definition)
      }
      addAssets(symbolsByAsset.keys())
    } else {
      addAssets(
        account.balances.flatMap(balance =>
          SIMPLE_EARN_ASSET_PATTERN.test(balance.asset)
            ? [balance.asset, balance.asset.slice(2)]
            : [balance.asset]
        )
      )
    }

    // Trades on the balance assets run alongside the histories: every /sapi
    // endpoint has its own budget and /api/v3 is only used by myTrades here.
    await Promise.all([
      drainTradeQueue().catch((error: unknown) => {
        handleFailure('trades', 'trades', error)
      }),
      runSection('deposits', () => runCapitalHistory('deposits')),
      runSection('withdrawals', () => runCapitalHistory('withdrawals')),
      runSection('convertTrades', runConvertHistory),
      runSection('dustLog', runDustLog),
      runSection('assetDividends', runDividendHistory),
      runSection('fiatOrders', () =>
        runFiatHistory('fiatOrders', fiatOrders, client.getFiatOrders)
      ),
      runSection('fiatPayments', () =>
        runFiatHistory('fiatPayments', fiatPayments, client.getFiatPayments)
      ),
    ])

    // Assets only seen in the histories extend the closure.
    addAssets([
      ...[...deposits.values(), ...withdrawals.values()].map(flow => flow.coin),
      ...[...convertTrades.values()].flatMap(trade => [trade.fromAsset, trade.toAsset]),
      ...[...dustLog.values()].flatMap(entry =>
        (entry.userAssetDribbletDetails ?? []).flatMap(detail => [
          detail.fromAsset,
          detail.targetAsset ?? 'BNB',
        ])
      ),
      ...[...assetDividends.values()].map(dividend => dividend.asset),
      ...[...fiatOrders[0].values(), ...fiatOrders[1].values()].map(order => order.fiatCurrency),
      ...[...fiatPayments[0].values(), ...fiatPayments[1].values()].flatMap(payment => [
        payment.fiatCurrency,
        payment.cryptoCurrency,
      ]),
    ])
    try {
      await drainTradeQueue()
    } catch (error) {
      handleFailure('trades', 'trades', error)
    }
    if (states.exchangeInfo.failures.length > 0) {
      states.trades.notes.push('exchangeInfo was unavailable: only extra symbols could be scanned.')
    }
    if (queue.length > 0) {
      states.trades.interrupted = true
      states.trades.notes.push(`${queue.length} symbol(s) not scanned.`)
    }
    states.trades.notes.push(
      'Pairs missing from exchangeInfo (long-delisted) cannot be discovered; pass them as extra symbols.'
    )
    emitTradesProgress()
    finishSection('trades')
  }
  if (signal?.aborted) {
    stopReason ??= 'cancelled'
  }

  const sections = Object.fromEntries(
    SECTIONS.map(section => {
      const state = states[section]
      const report: BinanceHistorySectionReport = {
        status: sectionStatus(state),
        requests: state.requests,
        records: state.records,
        failures: state.failures,
        notes: state.notes,
      }
      return [section, report]
    })
  ) as Record<BinanceHistorySection, BinanceHistorySectionReport>

  const tradeSortKey = (trade: BinanceTrade) =>
    `${String(trade.symbol)}:${String(trade.id).padStart(20, '0')}`
  const fiatOrderOrder = byTimeThenKey<BinanceFiatOrder>(
    order => order.createTime,
    order => String(order.orderNo)
  )
  const fiatPaymentOrder = byTimeThenKey<BinanceFiatPayment>(
    payment => payment.createTime,
    payment => String(payment.orderNo)
  )

  return {
    schemaVersion: 'finance-os.binance-history-export.v1',
    provider: 'binance',
    generatedAt: isoTime(startedAt),
    range: { since: isoTime(since), until: isoTime(until) },
    complete:
      stopReason === null && SECTIONS.every(section => sections[section].status === 'complete'),
    stopReason,
    account,
    symbols: {
      mode: scanAllSymbols ? 'all_exchange_symbols' : 'discovered',
      exchangeSymbolCount,
      assets: [...knownAssets].sort(),
      scanned: [...scanned].sort(),
      traded: [...traded.values()].sort((left, right) => left.symbol.localeCompare(right.symbol)),
    },
    trades: trades.sort((left, right) => tradeSortKey(left).localeCompare(tradeSortKey(right))),
    deposits: [...deposits.values()].sort(byTimeThenKey(cashFlowTime, cashFlowKey)),
    withdrawals: [...withdrawals.values()].sort(byTimeThenKey(cashFlowTime, cashFlowKey)),
    convertTrades: [...convertTrades.values()].sort(
      byTimeThenKey(
        trade => trade.createTime,
        trade => String(trade.quoteId)
      )
    ),
    dustLog: [...dustLog.values()].sort(
      byTimeThenKey(
        entry => entry.operateTime,
        entry => String(entry.transId)
      )
    ),
    assetDividends: [...assetDividends.values()].sort(
      byTimeThenKey(
        dividend => dividend.divTime,
        dividend => `${String(dividend.tranId)}:${String(dividend.id)}`
      )
    ),
    fiatDeposits: [...fiatOrders[0].values()].sort(fiatOrderOrder),
    fiatWithdrawals: [...fiatOrders[1].values()].sort(fiatOrderOrder),
    fiatBuys: [...fiatPayments[0].values()].sort(fiatPaymentOrder),
    fiatSells: [...fiatPayments[1].values()].sort(fiatPaymentOrder),
    sections,
  }
}

// --- Reconciliation -----------------------------------------------------------

export type BinanceReconciliationComponent =
  | 'deposits'
  | 'withdrawals'
  | 'withdrawalFees'
  | 'tradeIn'
  | 'tradeOut'
  | 'tradeFees'
  | 'convertIn'
  | 'convertOut'
  | 'dustIn'
  | 'dustOut'
  | 'distributions'
  | 'fiatDeposits'
  | 'fiatWithdrawals'
  | 'fiatPurchases'
  | 'fiatPurchaseSpend'

export type BinanceReconciliationRow = {
  asset: string
  /** Spot free + locked at the export's balance snapshot. */
  actual: string
  /** Sum of the signed components below. */
  recomputed: string
  /** actual - recomputed. */
  difference: string
  status: 'matched' | 'unexplained'
  /** Signed totals per flow type (outflows negative); zero components are omitted. */
  components: Partial<Record<BinanceReconciliationComponent, string>>
  hints: string[]
}

export type BinanceReconciliationExclusion = { section: string; reason: string; count: number }

export type BinanceReconciliationReport = {
  schemaVersion: 'finance-os.binance-reconciliation.v1'
  generatedAt: string
  export: {
    generatedAt: string
    complete: boolean
    since: string
    until: string
    balanceSnapshotAt: string | null
  }
  tolerance: string
  matchedCount: number
  unexplainedCount: number
  assets: BinanceReconciliationRow[]
  unexplained: BinanceReconciliationRow[]
  /** Records exported but not applied to the recomputation, with the reason. */
  excluded: BinanceReconciliationExclusion[]
  warnings: string[]
  assumptions: string[]
}

/** Deposit statuses that credit the balance: 1 success, 6 credited but cannot withdraw. */
const CREDITED_DEPOSIT_STATUSES = new Set([1, 6])
/** Withdrawal status 6: completed. */
const COMPLETED_WITHDRAWAL_STATUS = 6
/** Successful statuses documented for fiat orders. */
const FIAT_ORDER_SUCCESS_STATUSES = new Set(['Successful', 'Finished'])
/** Fiat payment statuses are undocumented; these are the success values Binance uses elsewhere. */
const FIAT_PAYMENT_SUCCESS_STATUSES = new Set(['Completed', 'Successful', 'Finished'])

export const BINANCE_RECONCILIATION_ASSUMPTIONS: readonly string[] = [
  'Only the Spot wallet is compared: Funding, Earn, Margin and Futures balances are not readable through the read-only allowlist.',
  'Deposits count when their status is 1 (success) or 6 (credited but cannot withdraw); withdrawals when their status is 6 (completed).',
  'A completed withdrawal debits amount + transactionFee (Binance documents both fields but not how they combine; withdrawalFees is reported separately).',
  'Trades credit and debit the base and quote assets from exchangeInfo; commissions are debited in commissionAsset.',
  'Convert trades count when orderStatus is SUCCESS.',
  'Dust conversions debit amount of fromAsset and credit transferedAmount of the target asset (BNB); serviceChargeAmount is not deducted again.',
  'Asset distributions are credits unless their undocumented direction field is negative.',
  'Fiat orders count when their status is Successful or Finished; fiat purchases when their status is Completed, Successful or Finished, debiting the fiat balance only for the Cash Balance payment method. Fiat sells are exported but not applied.',
]

const MORE_IN_SPOT_HINT =
  'Spot holds more than the recorded flows explain: an inflow is missing (Funding or Earn transfer, Binance Pay or P2P, airdrop, or a trade on an undiscovered pair).'
const LESS_IN_SPOT_HINT =
  'Spot holds less than the recorded flows explain: an outflow is missing (transfer to Funding or Earn, card spending, Binance Pay or P2P) or a fee is not reported.'
const SIMPLE_EARN_HINT =
  'LD-prefixed assets are usually Simple Earn flexible positions: compare with the underlying asset.'

export const reconcileBinanceHistory = (
  bundle: BinanceHistoryExportBundle,
  {
    tolerance = '0.00000001',
    now = () => Date.now(),
  }: { tolerance?: string; now?: () => number } = {}
): BinanceReconciliationReport => {
  const toleranceUnits = parseDecimalUnits(tolerance)
  if (toleranceUnits === null || toleranceUnits < 0n) {
    throw new RangeError('Reconciliation tolerance must be a non-negative decimal.')
  }

  const totals = new Map<string, Map<BinanceReconciliationComponent, bigint>>()
  const exclusions = new Map<string, BinanceReconciliationExclusion>()
  const exclude = (section: string, reason: string, count = 1) => {
    if (count === 0) return
    const key = `${section}\u0000${reason}`
    const entry = exclusions.get(key) ?? { section, reason, count: 0 }
    entry.count += count
    exclusions.set(key, entry)
  }
  const add = (asset: string, component: BinanceReconciliationComponent, units: bigint) => {
    if (units === 0n) return
    const components = totals.get(asset) ?? new Map<BinanceReconciliationComponent, bigint>()
    components.set(component, (components.get(component) ?? 0n) + units)
    totals.set(asset, components)
  }
  /** Parses every amount of a record first, so a record is applied entirely or not at all. */
  const parseAll = (values: readonly unknown[]) => {
    const parsed = values.map(parseDecimalUnits)
    return parsed.every((value): value is bigint => value !== null) ? parsed : null
  }

  const definitions = new Map(
    bundle.symbols.traded.map(definition => [definition.symbol, definition])
  )
  for (const trade of bundle.trades) {
    const definition = definitions.get(normalizeAsset(trade.symbol))
    const amounts = parseAll([trade.qty, trade.quoteQty, trade.commission])
    const commissionAsset = normalizeAsset(trade.commissionAsset)
    if (!definition) {
      exclude('trades', 'symbol without base/quote metadata')
      continue
    }
    if (!amounts || typeof trade.isBuyer !== 'boolean' || !commissionAsset) {
      exclude('trades', 'unparsable trade')
      continue
    }
    const [quantity = 0n, quoteQuantity = 0n, commission = 0n] = amounts
    if (trade.isBuyer) {
      add(definition.baseAsset, 'tradeIn', quantity)
      add(definition.quoteAsset, 'tradeOut', -quoteQuantity)
    } else {
      add(definition.baseAsset, 'tradeOut', -quantity)
      add(definition.quoteAsset, 'tradeIn', quoteQuantity)
    }
    add(commissionAsset, 'tradeFees', -commission)
  }

  for (const deposit of bundle.deposits) {
    const amounts = parseAll([deposit.amount])
    const coin = normalizeAsset(deposit.coin)
    if (!amounts || !coin) {
      exclude('deposits', 'unparsable deposit')
    } else if (deposit.status === undefined || !CREDITED_DEPOSIT_STATUSES.has(deposit.status)) {
      exclude('deposits', `status ${String(deposit.status)}`)
    } else {
      add(coin, 'deposits', amounts[0] ?? 0n)
    }
  }

  for (const withdrawal of bundle.withdrawals) {
    const amounts = parseAll([withdrawal.amount, withdrawal.transactionFee ?? '0'])
    const coin = normalizeAsset(withdrawal.coin)
    if (!amounts || !coin) {
      exclude('withdrawals', 'unparsable withdrawal')
    } else if (withdrawal.status !== COMPLETED_WITHDRAWAL_STATUS) {
      exclude('withdrawals', `status ${String(withdrawal.status)}`)
    } else {
      const [amount = 0n, fee = 0n] = amounts
      add(coin, 'withdrawals', -amount)
      add(coin, 'withdrawalFees', -fee)
    }
  }

  for (const convert of bundle.convertTrades) {
    const amounts = parseAll([convert.fromAmount, convert.toAmount])
    const fromAsset = normalizeAsset(convert.fromAsset)
    const toAsset = normalizeAsset(convert.toAsset)
    if (!amounts || !fromAsset || !toAsset) {
      exclude('convertTrades', 'unparsable convert trade')
    } else if (convert.orderStatus !== 'SUCCESS') {
      exclude('convertTrades', `status ${String(convert.orderStatus)}`)
    } else {
      const [fromAmount = 0n, toAmount = 0n] = amounts
      add(fromAsset, 'convertOut', -fromAmount)
      add(toAsset, 'convertIn', toAmount)
    }
  }

  for (const entry of bundle.dustLog) {
    for (const detail of entry.userAssetDribbletDetails ?? []) {
      const amounts = parseAll([detail.amount, detail.transferedAmount])
      const fromAsset = normalizeAsset(detail.fromAsset)
      const targetAsset = normalizeAsset(detail.targetAsset ?? 'BNB')
      if (!amounts || !fromAsset) {
        exclude('dustLog', 'unparsable dust conversion')
        continue
      }
      const [amount = 0n, transferred = 0n] = amounts
      add(fromAsset, 'dustOut', -amount)
      add(targetAsset, 'dustIn', transferred)
    }
  }

  for (const dividend of bundle.assetDividends) {
    const amounts = parseAll([dividend.amount])
    const asset = normalizeAsset(dividend.asset)
    if (!amounts || !asset) {
      exclude('assetDividends', 'unparsable distribution')
      continue
    }
    const amount = absDecimalUnits(amounts[0] ?? 0n)
    add(
      asset,
      'distributions',
      typeof dividend.direction === 'number' && dividend.direction < 0 ? -amount : amount
    )
  }

  const applyFiatOrders = (
    orders: readonly BinanceFiatOrder[],
    component: 'fiatDeposits' | 'fiatWithdrawals'
  ) => {
    for (const order of orders) {
      const amounts = parseAll([order.amount])
      const currency = normalizeAsset(order.fiatCurrency)
      if (!amounts || !currency) {
        exclude(component, 'unparsable fiat order')
      } else if (!FIAT_ORDER_SUCCESS_STATUSES.has(order.status)) {
        exclude(component, `status ${String(order.status)}`)
      } else {
        const amount = absDecimalUnits(amounts[0] ?? 0n)
        add(currency, component, component === 'fiatDeposits' ? amount : -amount)
      }
    }
  }
  applyFiatOrders(bundle.fiatDeposits, 'fiatDeposits')
  applyFiatOrders(bundle.fiatWithdrawals, 'fiatWithdrawals')

  for (const payment of bundle.fiatBuys) {
    const amounts = parseAll([payment.obtainAmount, payment.sourceAmount])
    const cryptoCurrency = normalizeAsset(payment.cryptoCurrency)
    const fiatCurrency = normalizeAsset(payment.fiatCurrency)
    if (!amounts || !cryptoCurrency || !fiatCurrency) {
      exclude('fiatBuys', 'unparsable fiat purchase')
    } else if (!FIAT_PAYMENT_SUCCESS_STATUSES.has(payment.status)) {
      exclude('fiatBuys', `status ${String(payment.status)}`)
    } else {
      const [obtained = 0n, spent = 0n] = amounts
      add(cryptoCurrency, 'fiatPurchases', absDecimalUnits(obtained))
      if (payment.paymentMethod === 'Cash Balance') {
        add(fiatCurrency, 'fiatPurchaseSpend', -absDecimalUnits(spent))
      }
    }
  }
  exclude(
    'fiatSells',
    'exported but not applied: sell field semantics are undocumented',
    bundle.fiatSells.length
  )

  const actual = new Map<string, bigint>()
  for (const balance of bundle.account.balances) {
    const amounts = parseAll([balance.free, balance.locked])
    if (amounts) {
      const [free = 0n, locked = 0n] = amounts
      actual.set(balance.asset, (actual.get(balance.asset) ?? 0n) + free + locked)
    }
  }

  const assets = [...new Set([...actual.keys(), ...totals.keys()])].sort()
  const rows = assets.map((asset): BinanceReconciliationRow => {
    const components = totals.get(asset) ?? new Map<BinanceReconciliationComponent, bigint>()
    const recomputed = [...components.values()].reduce((sum, units) => sum + units, 0n)
    const actualUnits = actual.get(asset) ?? 0n
    const difference = actualUnits - recomputed
    const matched = absDecimalUnits(difference) <= toleranceUnits
    const hints: string[] = []
    if (!matched) {
      if (SIMPLE_EARN_ASSET_PATTERN.test(asset)) hints.push(SIMPLE_EARN_HINT)
      hints.push(difference > 0n ? MORE_IN_SPOT_HINT : LESS_IN_SPOT_HINT)
    }
    return {
      asset,
      actual: formatDecimalUnits(actualUnits),
      recomputed: formatDecimalUnits(recomputed),
      difference: formatDecimalUnits(difference),
      status: matched ? 'matched' : 'unexplained',
      components: Object.fromEntries(
        [...components.entries()]
          .filter(([, units]) => units !== 0n)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([component, units]) => [component, formatDecimalUnits(units)])
      ),
      hints,
    }
  })

  const warnings: string[] = []
  if (!bundle.complete) {
    warnings.push(
      'The export is incomplete: differences may come from sections that failed or were interrupted.'
    )
  }
  const snapshotAt = bundle.account.snapshotAt
  if (snapshotAt === null) {
    warnings.push('The export has no balance snapshot: actual balances are treated as zero.')
  } else if (Date.parse(snapshotAt) - Date.parse(bundle.range.until) > 60 * 60 * 1000) {
    warnings.push(
      'The windowed histories end before the balance snapshot: later deposits, withdrawals and conversions are missing.'
    )
  }
  if (Date.parse(bundle.range.since) > BINANCE_HISTORY_DEFAULT_SINCE) {
    warnings.push(
      'The windowed histories start after July 2017: earlier deposits, withdrawals and conversions are missing.'
    )
  }

  const unexplained = rows.filter(row => row.status === 'unexplained')
  return {
    schemaVersion: 'finance-os.binance-reconciliation.v1',
    generatedAt: isoTime(now()),
    export: {
      generatedAt: bundle.generatedAt,
      complete: bundle.complete,
      since: bundle.range.since,
      until: bundle.range.until,
      balanceSnapshotAt: snapshotAt,
    },
    tolerance: formatDecimalUnits(toleranceUnits),
    matchedCount: rows.length - unexplained.length,
    unexplainedCount: unexplained.length,
    assets: rows,
    unexplained,
    excluded: [...exclusions.values()].sort(
      (left, right) =>
        left.section.localeCompare(right.section) || left.reason.localeCompare(right.reason)
    ),
    warnings,
    assumptions: [...BINANCE_RECONCILIATION_ASSUMPTIONS],
  }
}
