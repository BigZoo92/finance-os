import type { DailyBar, IsoDate, IsoInstant } from '@finance-os/finance-engine/market'
import { MarketDataError } from '../errors'
import { type HttpClient, payloadText } from '../http'
import { toInstant } from '../time'
import type { FetchResult } from '../types'

/**
 * Kraken public OHLC (`/0/public/OHLC`, no key), used as an independent
 * cross-check of Binance crypto closes and as the only source for pairs
 * Binance does not list (EURC/EUR). It returns at most the 720 most recent
 * frames (about two years of daily bars). Its last frame is the current,
 * not-yet-committed day: frames after `result.last` are dropped.
 *
 * Terms: Kraken market data is free for personal use; no redistribution.
 */

export const KRAKEN_OHLC_URL = 'https://api.kraken.com/0/public/OHLC'
const SOURCE = 'kraken_public' as const
const DAY_SECONDS = 86_400

const invalid = (label: string, detail: string) =>
  new MarketDataError({ source: SOURCE, code: 'INVALID_PAYLOAD', label, detail })

type KrakenPayload = {
  error?: string[]
  result?: Record<string, unknown> & { last?: number }
}

export const parseKrakenOhlc = (
  text: string,
  {
    instrumentId,
    recordedAt,
    label = instrumentId,
  }: { instrumentId: string; recordedAt: IsoInstant; label?: string }
): DailyBar[] => {
  let payload: KrakenPayload
  try {
    payload = JSON.parse(text) as KrakenPayload
  } catch {
    throw invalid(label, 'not JSON')
  }
  if (payload.error && payload.error.length > 0) {
    throw new MarketDataError({
      source: SOURCE,
      code: payload.error.some(error => /Unknown asset pair/i.test(error))
        ? 'NOT_FOUND'
        : 'INVALID_PAYLOAD',
      label,
      detail: 'error reported by the provider',
    })
  }
  const result = payload.result
  const pairKey = result ? Object.keys(result).find(key => key !== 'last') : undefined
  const rows = pairKey ? result?.[pairKey] : undefined
  const last = result?.last
  if (!Array.isArray(rows) || typeof last !== 'number')
    throw invalid(label, 'OHLC rows or last missing')
  const recordedMs = Date.parse(recordedAt)
  const bars: DailyBar[] = []
  for (const row of rows as unknown[][]) {
    const time = row[0]
    if (typeof time !== 'number' || time % DAY_SECONDS !== 0)
      throw invalid(label, 'frame is not a UTC day')
    const availableMs = (time + DAY_SECONDS) * 1000 + 60_000
    if (time > last || availableMs > recordedMs) continue
    const [open, high, low, close, volume] = [row[1], row[2], row[3], row[4], row[6]].map(value => {
      const number = Number(value)
      return Number.isFinite(number) && number >= 0 ? number : null
    })
    if (!close) throw invalid(label, 'non-positive close')
    bars.push({
      instrumentId,
      session: toInstant(time * 1000).slice(0, 10),
      open: open || null,
      high: high || null,
      low: low || null,
      close,
      volume: volume ?? null,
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

export const krakenOhlcUrl = (pair: string) => {
  if (!/^[A-Z0-9]{4,16}$/.test(pair)) {
    throw new MarketDataError({
      source: SOURCE,
      code: 'REFUSED',
      label: 'pair',
      detail: 'invalid Kraken pair',
    })
  }
  return `${KRAKEN_OHLC_URL}?${new URLSearchParams({ pair, interval: '1440' }).toString()}`
}

export const fetchKrakenDailyHistory = async (
  client: HttpClient,
  { instrumentId, pair }: { instrumentId: string; pair: string }
): Promise<FetchResult<DailyBar>> => {
  const payload = await client.get({
    source: SOURCE,
    label: pair,
    url: krakenOhlcUrl(pair),
    headers: { accept: 'application/json' },
  })
  return {
    records: parseKrakenOhlc(payloadText(payload), {
      instrumentId,
      recordedAt: payload.receivedAt,
      label: pair,
    }),
    payloads: [payload],
  }
}

export type CloseDeviation = {
  session: IsoDate
  primary: number
  reference: number
  /** |primary − reference| / reference. */
  relativeDeviation: number
}

export type CloseCrossCheck = {
  compared: number
  /** Sessions in the overlap window present in one series only. */
  missingInPrimary: IsoDate[]
  missingInReference: IsoDate[]
  maxRelativeDeviation: number
  /** Deviations strictly above the threshold, by session. */
  deviations: CloseDeviation[]
}

/**
 * Compares two daily close series of the same instrument over their common
 * date range (two venues: a deviation above the threshold flags a bad print,
 * a stale feed or a venue dislocation).
 */
export const compareCloseSeries = (
  primary: readonly Pick<DailyBar, 'session' | 'close'>[],
  reference: readonly Pick<DailyBar, 'session' | 'close'>[],
  { threshold = 0.01 }: { threshold?: number } = {}
): CloseCrossCheck => {
  const left = new Map(primary.map(bar => [bar.session, bar.close]))
  const right = new Map(reference.map(bar => [bar.session, bar.close]))
  const sessions = (series: Map<IsoDate, number>) => [...series.keys()].sort()
  const [leftSessions, rightSessions] = [sessions(left), sessions(right)]
  const [firstLeft, firstRight] = [leftSessions[0], rightSessions[0]]
  const [lastLeft, lastRight] = [leftSessions.at(-1), rightSessions.at(-1)]
  const report: CloseCrossCheck = {
    compared: 0,
    missingInPrimary: [],
    missingInReference: [],
    maxRelativeDeviation: 0,
    deviations: [],
  }
  if (!firstLeft || !firstRight || !lastLeft || !lastRight) return report
  // Common window: the later first session to the earlier last session.
  const from = firstLeft > firstRight ? firstLeft : firstRight
  const to = lastLeft < lastRight ? lastLeft : lastRight
  if (from > to) return report
  const inWindow = (session: IsoDate) => session >= from && session <= to
  for (const session of rightSessions.filter(inWindow)) {
    if (!left.has(session)) report.missingInPrimary.push(session)
  }
  for (const session of leftSessions.filter(inWindow)) {
    const a = left.get(session) as number
    const b = right.get(session)
    if (b === undefined) {
      report.missingInReference.push(session)
      continue
    }
    report.compared += 1
    const relativeDeviation = Math.abs(a - b) / b
    report.maxRelativeDeviation = Math.max(report.maxRelativeDeviation, relativeDeviation)
    if (relativeDeviation > threshold) {
      report.deviations.push({ session, primary: a, reference: b, relativeDeviation })
    }
  }
  return report
}
