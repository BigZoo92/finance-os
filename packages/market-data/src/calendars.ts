import type { IsoDate, MarketCalendar } from '@finance-os/finance-engine/market'
import { zonedTimeToInstant } from './time'

/**
 * Session close of each exchange calendar, in local time. A daily bar is
 * treated as public `BAR_PUBLICATION_DELAY_MINUTES` after the close: closing
 * auctions end a few minutes after the nominal close (Euronext 17:30–17:35,
 * Xetra 17:30–~17:35, LSE 16:30–16:35, NYSE closing print at 16:00) and
 * end-of-day feeds publish the official close shortly after.
 *
 * `XTKS` (Tokyo, needed for the Nikkei 225 research proxy) is not yet a
 * `MarketCalendar` of the finance engine: instruments on it get bars but no
 * engine instrument record until the union is extended.
 */
export type MarketDataCalendar = MarketCalendar | 'XTKS'

export const BAR_PUBLICATION_DELAY_MINUTES = 20

type SessionClose = { timeZone: string; close: string }

export const SESSION_CLOSE: Record<Exclude<MarketDataCalendar, 'CRYPTO'>, SessionClose> = {
  XPAR: { timeZone: 'Europe/Paris', close: '17:30' },
  XAMS: { timeZone: 'Europe/Amsterdam', close: '17:30' },
  XETR: { timeZone: 'Europe/Berlin', close: '17:30' },
  XMIL: { timeZone: 'Europe/Rome', close: '17:30' },
  XSWX: { timeZone: 'Europe/Zurich', close: '17:30' },
  XLON: { timeZone: 'Europe/London', close: '16:30' },
  XNYS: { timeZone: 'America/New_York', close: '16:00' },
  XNAS: { timeZone: 'America/New_York', close: '16:00' },
  // TSE closes at 15:30 since 5 November 2024 (15:00 before): the later time is conservative.
  XTKS: { timeZone: 'Asia/Tokyo', close: '15:30' },
}

export const ENGINE_CALENDARS: readonly MarketCalendar[] = [
  'XPAR',
  'XAMS',
  'XETR',
  'XLON',
  'XMIL',
  'XSWX',
  'XNYS',
  'XNAS',
  'XTKS',
  'CRYPTO',
]

export const isEngineCalendar = (calendar: MarketDataCalendar): calendar is MarketCalendar =>
  (ENGINE_CALENDARS as readonly string[]).includes(calendar)

/**
 * EODHD exchange suffix (`CW8.PA`, `SXR8.XETRA`) → listing calendar. US
 * listings share the `US` suffix (NYSE and Nasdaq close at the same time);
 * `INDX` has no single calendar, so an index takes its calendar from the
 * universe.
 */
export const EODHD_EXCHANGE_CALENDAR: Readonly<Record<string, MarketDataCalendar>> = {
  PA: 'XPAR',
  AS: 'XAMS',
  XETRA: 'XETR',
  MI: 'XMIL',
  SW: 'XSWX',
  LSE: 'XLON',
  US: 'XNYS',
}

/** Instant (epoch ms) at which the bar of `session` is considered public. */
export const barAvailableAt = (
  calendar: Exclude<MarketDataCalendar, 'CRYPTO'>,
  session: IsoDate
) => {
  const { timeZone, close } = SESSION_CLOSE[calendar]
  return zonedTimeToInstant(session, close, timeZone) + BAR_PUBLICATION_DELAY_MINUTES * 60_000
}
