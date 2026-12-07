import type { IsoDate } from '@finance-os/finance-engine/market'
import { EODHD_CALLS } from './providers/eodhd'
import type { UniverseEntry } from './universe'

/**
 * Budgeted EODHD refresh plan (free plan: 20 calls a day, one year of
 * history). Pure: given what was fetched when, the ISINs the household holds
 * and the calls left today, it says which listings to fetch, in which order,
 * and whether their corporate events come along.
 *
 * - Order: listings held in the ledger first, then the stalest (never fetched
 *   counts as stalest), ties by symbol.
 * - Each listing costs one call for its bars; its dividends and splits cost
 *   two more and are fetched only when due: every 7 days for a distributing
 *   fund, every 30 days otherwise (an accumulating fund pays nothing; splits
 *   are rare). A dividend recorded late is applied from the instant it was
 *   recorded, never earlier: no look-ahead, at worst a late correction.
 * - The plan never spends more than `callsLeft`. When the full fetch of a
 *   listing does not fit, its bars alone are fetched if one call is left.
 */

export const EVENTS_REFRESH_DAYS = { distributing: 7, other: 30 } as const

export type EodhdFetchState = Readonly<
  Record<string, { readonly bars: IsoDate | null; readonly events: IsoDate | null }>
>

export type EodhdPlanItem = {
  readonly entryId: string
  readonly symbol: string
  readonly held: boolean
  readonly events: boolean
  readonly calls: number
  /** Last bars fetch (null: never). */
  readonly lastBars: IsoDate | null
}

export type EodhdPlan = {
  readonly items: readonly EodhdPlanItem[]
  readonly calls: number
  /** Candidates left for another day (budget exhausted), in priority order. */
  readonly deferred: readonly string[]
}

const daysBetween = (from: IsoDate, to: IsoDate) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

export const eventsDue = (
  entry: Pick<UniverseEntry, 'distribution'>,
  lastEvents: IsoDate | null,
  today: IsoDate
) =>
  lastEvents === null ||
  daysBetween(lastEvents, today) >=
    (entry.distribution === 'distributing'
      ? EVENTS_REFRESH_DAYS.distributing
      : EVENTS_REFRESH_DAYS.other)

export const planEodhdRefresh = (input: {
  readonly entries: readonly UniverseEntry[]
  readonly heldIsins: ReadonlySet<string>
  readonly state: EodhdFetchState
  readonly callsLeft: number
  readonly today: IsoDate
  /** Restricts the candidates to these ISINs or EODHD symbols (absent: every listing). */
  readonly only?: { readonly isins?: ReadonlySet<string>; readonly symbols?: ReadonlySet<string> }
}): EodhdPlan => {
  const candidates = input.entries.flatMap(entry => {
    const symbol = entry.providers.eodhd
    if (!symbol || entry.calendar === 'CRYPTO') return []
    const isin = entry.isin?.toUpperCase() ?? null
    const filtered = input.only?.isins || input.only?.symbols
    if (
      filtered &&
      !(isin && input.only?.isins?.has(isin)) &&
      !input.only?.symbols?.has(symbol.toUpperCase())
    )
      return []
    const known = input.state[symbol]
    return [
      {
        entry,
        symbol,
        held: isin !== null && input.heldIsins.has(isin),
        lastBars: known?.bars ?? null,
        lastEvents: known?.events ?? null,
      },
    ]
  })
  candidates.sort((left, right) => {
    if (left.held !== right.held) return left.held ? -1 : 1
    if (left.lastBars !== right.lastBars) {
      if (left.lastBars === null) return -1
      if (right.lastBars === null) return 1
      return left.lastBars < right.lastBars ? -1 : 1
    }
    return left.symbol < right.symbol ? -1 : left.symbol > right.symbol ? 1 : 0
  })

  let left = Math.max(0, Math.floor(input.callsLeft))
  const items: EodhdPlanItem[] = []
  const deferred: string[] = []
  for (const candidate of candidates) {
    const due = eventsDue(candidate.entry, candidate.lastEvents, input.today)
    const full = EODHD_CALLS.bars + (due ? EODHD_CALLS.events : 0)
    const events = due && full <= left
    const calls = events ? full : EODHD_CALLS.bars
    if (calls > left) {
      deferred.push(candidate.symbol)
      continue
    }
    left -= calls
    items.push({
      entryId: candidate.entry.id,
      symbol: candidate.symbol,
      held: candidate.held,
      events,
      calls,
      lastBars: candidate.lastBars,
    })
  }
  return { items, calls: items.reduce((sum, item) => sum + item.calls, 0), deferred }
}
