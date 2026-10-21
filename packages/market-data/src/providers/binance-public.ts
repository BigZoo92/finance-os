import type { DailyBar, IsoInstant } from '@finance-os/finance-engine/market'
import { MarketDataError } from '../errors'
import { type HttpClient, payloadText } from '../http'
import { toInstant } from '../time'
import type { FetchResult } from '../types'

/**
 * Binance public market data, daily klines only. The host is the
 * market-data-only mirror `data-api.binance.vision`, which serves no account
 * or trading endpoint at all; the single URL builder below accepts a symbol
 * and a time window, nothing else, and no header carries a key: this module
 * cannot sign a request or reach an account (AGENTS.md read-only boundary).
 *
 * Terms: Binance market data is free to consume under the Binance Terms of
 * Use; redistribution of raw data is not granted, so it stays private.
 *
 * Clocks: a daily kline covers [00:00, 23:59:59.999] UTC of its session; it is
 * public once closed, `availableAt` = close time + 1 minute (rounded to the
 * whole minute). The still-open kline of the current day is dropped.
 */

export const BINANCE_PUBLIC_ORIGIN = 'https://data-api.binance.vision'
export const BINANCE_KLINES_PATH = '/api/v3/klines'
/** Query parameters the klines builder may emit; never `signature`, `timestamp` or a key. */
export const BINANCE_KLINES_PARAMS = [
  'symbol',
  'interval',
  'startTime',
  'endTime',
  'limit',
] as const
const SOURCE = 'binance_public' as const
const MAX_LIMIT = 1000
const DAY_MS = 86_400_000

export type BinanceSymbolMapping = {
  /** Exchange pair, such as `BTCEUR`. */
  symbol: string
  /**
   * The pair quotes the euro in the instrument (EURUSDC: USDC per EUR): bars
   * are inverted to express the instrument in EUR.
   */
  invert?: boolean
}

const refused = (detail: string) =>
  new MarketDataError({ source: SOURCE, code: 'REFUSED', label: 'klines', detail })

export const binanceKlinesUrl = ({
  symbol,
  startTime,
  endTime,
  limit = MAX_LIMIT,
}: {
  symbol: string
  startTime: number
  endTime?: number
  limit?: number
}) => {
  if (!/^[A-Z0-9]{2,20}$/.test(symbol)) throw refused('invalid Binance symbol')
  if (!Number.isSafeInteger(startTime) || startTime < 0) throw refused('invalid startTime')
  if (endTime !== undefined && (!Number.isSafeInteger(endTime) || endTime < startTime)) {
    throw refused('invalid endTime')
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw refused('invalid limit')
  const query = new URLSearchParams({
    symbol,
    interval: '1d',
    startTime: String(startTime),
    limit: String(limit),
  })
  if (endTime !== undefined) query.set('endTime', String(endTime))
  return `${BINANCE_PUBLIC_ORIGIN}${BINANCE_KLINES_PATH}?${query.toString()}`
}

type KlineRow = [number, string, string, string, string, string, number, string, ...unknown[]]

const invalid = (label: string, detail: string) =>
  new MarketDataError({ source: SOURCE, code: 'INVALID_PAYLOAD', label, detail })

const positive = (value: string, label: string) => {
  const number = Number(value)
  if (!(number > 0) || !Number.isFinite(number)) throw invalid(label, 'non-positive price')
  return number
}

/** Rounds `closeTime + 1 ms + 1 min` (xx:59:59.999 → next 00:01:00.000). */
export const binanceKlineAvailableAt = (closeTime: number) => closeTime + 1 + 60_000

/**
 * Daily klines → bars of `instrumentId` in EUR. Inversion swaps high and low
 * and takes the quote-asset volume (units of the instrument traded).
 */
export const parseBinanceKlines = (
  text: string,
  {
    instrumentId,
    invert = false,
    recordedAt,
    label = instrumentId,
  }: { instrumentId: string; invert?: boolean; recordedAt: IsoInstant; label?: string }
): DailyBar[] => {
  let rows: unknown
  try {
    rows = JSON.parse(text)
  } catch {
    throw invalid(label, 'not JSON')
  }
  if (!Array.isArray(rows)) throw invalid(label, 'klines payload is not an array')
  const recordedMs = Date.parse(recordedAt)
  const bars: DailyBar[] = []
  for (const row of rows as KlineRow[]) {
    if (!Array.isArray(row) || typeof row[0] !== 'number' || typeof row[6] !== 'number') {
      throw invalid(label, 'malformed kline')
    }
    const [openTime, open, high, low, close, volume, closeTime, quoteVolume] = row
    if (openTime % DAY_MS !== 0 || closeTime !== openTime + DAY_MS - 1) {
      throw invalid(label, 'kline is not a UTC day')
    }
    const availableMs = binanceKlineAvailableAt(closeTime)
    if (availableMs > recordedMs) continue
    const prices = [open, high, low, close].map(value => positive(value, label)) as [
      number,
      number,
      number,
      number,
    ]
    const [o, h, l, c] = invert ? prices.map(value => 1 / value) : prices
    bars.push({
      instrumentId,
      session: toInstant(openTime).slice(0, 10),
      open: o as number,
      high: (invert ? l : h) as number,
      low: (invert ? h : l) as number,
      close: c as number,
      volume: Number(invert ? quoteVolume : volume),
      currency: 'EUR',
      priceBasis: 'raw',
      availableAt: toInstant(availableMs),
      recordedAt,
      source: SOURCE,
      version: 1,
    })
  }
  return bars
}

/**
 * Full daily history of one pair, paginated by 1000 klines from the first
 * trading day (startTime 0 returns the earliest kline).
 */
export const fetchBinanceDailyHistory = async (
  client: HttpClient,
  {
    instrumentId,
    mapping,
    startTime = 0,
    nowMs,
  }: { instrumentId: string; mapping: BinanceSymbolMapping; startTime?: number; nowMs: number }
): Promise<FetchResult<DailyBar>> => {
  const result: FetchResult<DailyBar> = { records: [], payloads: [] }
  let cursor = startTime
  for (let page = 0; page < 100; page += 1) {
    const payload = await client.get({
      source: SOURCE,
      label: `${mapping.symbol} page ${page + 1}`,
      url: binanceKlinesUrl({ symbol: mapping.symbol, startTime: cursor }),
      headers: { accept: 'application/json' },
    })
    result.payloads.push(payload)
    const text = payloadText(payload)
    const rawCount = (JSON.parse(text) as unknown[]).length
    const bars = parseBinanceKlines(text, {
      instrumentId,
      invert: mapping.invert ?? false,
      recordedAt: payload.receivedAt,
      label: mapping.symbol,
    })
    result.records.push(...bars)
    const last = bars.at(-1)
    if (rawCount < MAX_LIMIT || !last) break
    cursor = Date.parse(`${last.session}T00:00:00.000Z`) + DAY_MS
    if (cursor > nowMs) break
  }
  return result
}
