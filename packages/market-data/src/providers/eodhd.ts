import type {
  CorporateEvent,
  DailyBar,
  IsoDate,
  IsoInstant,
} from '@finance-os/finance-engine/market'
import { barAvailableAt, type MarketDataCalendar, SESSION_CLOSE } from '../calendars'
import { MarketDataError } from '../errors'
import { type HttpClient, payloadText } from '../http'
import { addDays, parseIsoDate, toInstant, zonedTimeToInstant } from '../time'
import type { FetchResult } from '../types'

/**
 * EODHD end-of-day API (paid, `eodhd.com/api`): daily bars, dividends and
 * splits of listed ETFs and indices. Its personal plans allow automated
 * retrieval and private storage (AF-03, research scan 2026-10-21), which the
 * free Yahoo and FRED endpoints do not.
 *
 * The key comes only from the server environment (`EODHD_API_KEY`, already
 * declared in packages/env and used by apps/api for quotes). EODHD takes it as
 * the `api_token` query parameter, so request URLs carry a credential: they
 * are built here, handed to the HTTP client, and never logged, stored or put
 * in an error (labels name the endpoint and symbol only). Without a key the
 * adapter refuses before any request.
 *
 * Price basis (EODHD documentation, checked 2026-10-21): open/high/low/close
 * are "raw — the prices as they printed on the tape that day"; `adjusted_close`
 * is adjusted for splits and dividends and is recalculated over time, so it is
 * never read (AF-02). Volume is split-adjusted. Bars are `raw`: splits come as
 * SPLIT events and dividends use `unadjustedValue`, the amount actually paid
 * per share of the time, which matches raw closes.
 *
 * Clocks: a bar is public at the listing calendar's close + 20 min. A
 * dividend is public the day after its `declarationDate` (00:00 exchange
 * time, conservative since the hour is unknown), and at the latest at 00:00
 * on its ex-date; a split, which has no announcement date, at 00:00 on its
 * ex-date.
 */

export const EODHD_API_ORIGIN = 'https://eodhd.com/api'
export const EODHD_API_KEY_ENV = 'EODHD_API_KEY'
const SOURCE = 'eodhd' as const

export type EodhdListingCalendar = Exclude<MarketDataCalendar, 'CRYPTO'>

const invalid = (label: string, detail: string) =>
  new MarketDataError({ source: SOURCE, code: 'INVALID_PAYLOAD', label, detail })

const refused = (label: string, detail: string) =>
  new MarketDataError({ source: SOURCE, code: 'REFUSED', label, detail })

/** Returns the key or throws CONFIGURATION_MISSING; the value never appears in a message. */
export const assertEodhdApiKey = (apiKey: string | null | undefined) => {
  const value = apiKey?.trim() ?? ''
  if (value === '') {
    throw new MarketDataError({
      source: SOURCE,
      code: 'CONFIGURATION_MISSING',
      label: 'api-key',
      detail: `${EODHD_API_KEY_ENV} is not set; EODHD is not called`,
    })
  }
  if (value.length > 128 || !/^[A-Za-z0-9._-]+$/.test(value)) {
    throw refused('api-key', `${EODHD_API_KEY_ENV} has an unexpected format`)
  }
  return value
}

const isoDate = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  try {
    parseIsoDate(value)
    return value
  } catch {
    return null
  }
}

/** `<TICKER>.<EXCHANGE>`: CW8.PA, SXR8.XETRA, GSPC.INDX. */
const EODHD_SYMBOL = /^[A-Za-z0-9-]{1,20}\.[A-Z]{1,10}$/

type EodhdEndpoint = 'eod' | 'div' | 'splits'

export const eodhdUrl = (
  endpoint: EodhdEndpoint,
  symbol: string,
  apiKey: string,
  { from, to }: { from?: IsoDate; to?: IsoDate } = {}
) => {
  if (!EODHD_SYMBOL.test(symbol)) throw refused('symbol', 'invalid EODHD symbol')
  for (const date of [from, to]) {
    // EODHD reinterprets malformed dates instead of rejecting them.
    if (date !== undefined && !isoDate(date)) throw refused('date', 'dates must be YYYY-MM-DD')
  }
  const query = new URLSearchParams({ api_token: assertEodhdApiKey(apiKey), fmt: 'json' })
  if (endpoint === 'eod') query.set('period', 'd')
  if (from) query.set('from', from)
  if (to) query.set('to', to)
  return `${EODHD_API_ORIGIN}/${endpoint}/${symbol}?${query.toString()}`
}

const parseArray = (text: string, label: string): Record<string, unknown>[] => {
  let rows: unknown
  try {
    rows = JSON.parse(text)
  } catch {
    throw invalid(label, 'not JSON')
  }
  if (!Array.isArray(rows)) throw invalid(label, 'expected a JSON array')
  return rows as Record<string, unknown>[]
}

const number = (value: unknown) => {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN
  return Number.isFinite(parsed) ? parsed : null
}

export type EodhdContext = {
  instrumentId: string
  calendar: EodhdListingCalendar
  /** Listing currency (the EOD endpoint does not return it). */
  currency: string
  recordedAt: IsoInstant
}

/** Daily bars on a raw basis; a session not yet closed at `recordedAt` is dropped. */
export const parseEodhdEod = (text: string, context: EodhdContext): DailyBar[] => {
  const label = `eod ${context.instrumentId}`
  const recordedMs = Date.parse(context.recordedAt)
  const bars = new Map<IsoDate, DailyBar>()
  for (const row of parseArray(text, label)) {
    const session = isoDate(row.date)
    const close = number(row.close)
    if (!session) throw invalid(label, 'row without a valid date')
    if (close === null || close <= 0) continue
    const availableMs = barAvailableAt(context.calendar, session)
    if (availableMs > recordedMs) continue
    if (bars.has(session)) throw invalid(label, 'duplicate session')
    const price = (value: unknown) => {
      const parsed = number(value)
      return parsed !== null && parsed > 0 ? parsed : null
    }
    const volume = number(row.volume)
    bars.set(session, {
      instrumentId: context.instrumentId,
      session,
      open: price(row.open),
      high: price(row.high),
      low: price(row.low),
      close,
      volume: volume !== null && volume >= 0 ? volume : null,
      currency: context.currency,
      priceBasis: 'raw',
      availableAt: toInstant(availableMs),
      recordedAt: context.recordedAt,
      source: SOURCE,
      version: 1,
    })
  }
  return [...bars.values()].sort((a, b) => (a.session < b.session ? -1 : 1))
}

/** 00:00 on `date` in the listing's time zone. */
const startOfDay = (calendar: EodhdListingCalendar, date: IsoDate) =>
  zonedTimeToInstant(date, '00:00', SESSION_CLOSE[calendar].timeZone)

/**
 * Release instant of a dividend: the day after its declaration, capped at its
 * ex-date (both 00:00 exchange time). Shared with the manual import.
 */
export const dividendAvailableAt = (
  calendar: EodhdListingCalendar,
  exDate: IsoDate,
  declarationDate: IsoDate | null
): IsoInstant => {
  const exDateStart = startOfDay(calendar, exDate)
  if (!declarationDate || declarationDate >= exDate) return toInstant(exDateStart)
  return toInstant(Math.min(exDateStart, startOfDay(calendar, addDays(declarationDate, 1))))
}

export type EodhdRejectedDividend = { exDate: IsoDate; reason: 'currency_mismatch' | 'no_amount' }

/**
 * Dividends in the listing currency. A dividend paid in another currency
 * (USD distributions of a EUR listing, GBP dividends of a GBX listing) is
 * rejected and reported rather than converted at a guessed rate.
 */
export const parseEodhdDividends = (
  text: string,
  context: EodhdContext
): { events: CorporateEvent[]; rejected: EodhdRejectedDividend[] } => {
  const label = `div ${context.instrumentId}`
  const events: CorporateEvent[] = []
  const rejected: EodhdRejectedDividend[] = []
  for (const row of parseArray(text, label)) {
    const exDate = isoDate(row.date)
    if (!exDate) throw invalid(label, 'dividend without a valid ex-date')
    const amount = number(row.unadjustedValue) ?? number(row.value)
    if (amount === null || amount <= 0) {
      rejected.push({ exDate, reason: 'no_amount' })
      continue
    }
    if (typeof row.currency === 'string' && row.currency !== context.currency) {
      rejected.push({ exDate, reason: 'currency_mismatch' })
      continue
    }
    events.push({
      kind: 'DIVIDEND',
      instrumentId: context.instrumentId,
      exDate,
      amount,
      availableAt: dividendAvailableAt(context.calendar, exDate, isoDate(row.declarationDate)),
      recordedAt: context.recordedAt,
      source: SOURCE,
    })
  }
  return { events: events.sort((a, b) => (a.exDate < b.exDate ? -1 : 1)), rejected }
}

/** `"4.000000/1.000000"` → ratio 4 (new shares per old share). */
export const parseEodhdSplits = (text: string, context: EodhdContext): CorporateEvent[] => {
  const label = `splits ${context.instrumentId}`
  return parseArray(text, label)
    .map((row): CorporateEvent => {
      const exDate = isoDate(row.date)
      const match =
        typeof row.split === 'string' ? /^\s*([\d.]+)\s*\/\s*([\d.]+)\s*$/.exec(row.split) : null
      const ratio = match ? Number(match[1]) / Number(match[2]) : Number.NaN
      if (!exDate || !(ratio > 0) || !Number.isFinite(ratio))
        throw invalid(label, 'split without date or ratio')
      return {
        kind: 'SPLIT',
        instrumentId: context.instrumentId,
        exDate,
        ratio,
        availableAt: toInstant(startOfDay(context.calendar, exDate)),
        recordedAt: context.recordedAt,
        source: SOURCE,
      }
    })
    .sort((a, b) => (a.exDate < b.exDate ? -1 : 1))
}

export type EodhdHistory = FetchResult<DailyBar> & {
  events: CorporateEvent[]
  rejectedDividends: EodhdRejectedDividend[]
}

/** API calls EODHD bills for the bars of a listing and for its corporate events. */
export const EODHD_CALLS = { bars: 1, events: 2 } as const

/**
 * Bars, dividends and splits of one listing: three requests (three API
 * calls), or one with `events: false` (bars only, for a budgeted refresh;
 * corporate events are then refreshed less often, and a dividend recorded
 * later is applied from its recording instant, never earlier).
 */
export const fetchEodhdDailyHistory = async (
  client: HttpClient,
  {
    symbol,
    instrumentId,
    calendar,
    currency,
    apiKey,
    from,
    events = true,
  }: {
    symbol: string
    instrumentId: string
    calendar: EodhdListingCalendar
    currency: string
    apiKey: string | null | undefined
    from?: IsoDate
    /** Also fetch dividends and splits (two more calls). */
    events?: boolean
  }
): Promise<EodhdHistory> => {
  // Refused before any request: no key, no call.
  const key = assertEodhdApiKey(apiKey)
  const range = from ? { from } : {}
  const get = (endpoint: EodhdEndpoint) =>
    client.get({
      source: SOURCE,
      label: `${endpoint} ${symbol}`,
      url: eodhdUrl(endpoint, symbol, key, range),
      headers: { accept: 'application/json' },
    })
  const eod = await get('eod')
  const context = { instrumentId, calendar, currency, recordedAt: eod.receivedAt }
  if (!events) {
    return {
      records: parseEodhdEod(payloadText(eod), context),
      events: [],
      rejectedDividends: [],
      payloads: [eod],
    }
  }
  const div = await get('div')
  const splits = await get('splits')
  const dividends = parseEodhdDividends(payloadText(div), {
    ...context,
    recordedAt: div.receivedAt,
  })
  return {
    records: parseEodhdEod(payloadText(eod), context),
    events: [
      ...dividends.events,
      ...parseEodhdSplits(payloadText(splits), { ...context, recordedAt: splits.receivedAt }),
    ].sort((a, b) => (a.exDate < b.exDate ? -1 : a.exDate > b.exDate ? 1 : 0)),
    rejectedDividends: dividends.rejected,
    payloads: [eod, div, splits],
  }
}
