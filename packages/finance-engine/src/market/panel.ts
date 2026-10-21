import type {
  CompositionSnapshot,
  CorporateEvent,
  DailyBar,
  FxObservation,
  IsoDate,
  IsoInstant,
  MarketInstrument,
  MarketStore,
  SeriesObservation,
} from './types'

/**
 * Point-in-time market panel: the only door through which forecasters,
 * regime models and backtests read market data. It answers "what exactly
 * could Finance-OS know at the cutoff?" and physically cannot return a record
 * from after it.
 *
 * Two knowledge rules:
 * - `replay`: known iff `availableAt ≤ cutoff` and `recordedAt ≤ cutoff`
 *   (what Finance-OS had stored; used to replay real decisions);
 * - `research`: known iff `availableAt ≤ cutoff` (what was public; used by
 *   backtests on history recorded later). Research results are backtest
 *   evidence only, never prospective evidence.
 *
 * Within the known records: the highest `version` of a bar wins, the latest
 * `availableAt` of a series period (its vintage) wins. Total returns are
 * rebuilt from closes and corporate events known at the cutoff, never from a
 * provider's adjusted close, which is rescaled retroactively by later
 * dividends.
 */

export type PanelMode = 'replay' | 'research'

export type PanelSeries = {
  readonly dates: readonly IsoDate[]
  readonly values: Float64Array
}

export type PanelAudit = {
  readonly cutoff: IsoInstant
  readonly mode: PanelMode
  /** Records of the store hidden by the cutoff, per kind (only for the series read). */
  readonly hidden: Readonly<Record<'bars' | 'events' | 'fx' | 'series' | 'compositions', number>>
  /** Series read through the panel (`bars:<id>`, `series:<id>`, `fx:<base>/<quote>`, …). */
  readonly reads: readonly string[]
  /** Macro or rate observations read whose release instant is assumed or first seen. */
  readonly nonVintageObservations: number
}

export type PointInTimePanel = {
  readonly cutoff: IsoInstant
  readonly cutoffDate: IsoDate
  readonly mode: PanelMode
  /** Instruments listed at the cutoff, including those delisted later. */
  readonly instruments: () => readonly MarketInstrument[]
  readonly instrument: (id: string) => MarketInstrument | null
  /** Delisting known at the cutoff. */
  readonly delisting: (id: string) => { exDate: IsoDate; amount: number | null } | null
  /** Closes on the bars' price basis, one per session. */
  readonly closes: (id: string) => PanelSeries
  /** Simple total return of each session from the previous one (dividends at ex-date). */
  readonly totalReturns: (id: string) => PanelSeries
  /** Latest vintage known at the cutoff of each period. */
  readonly series: (seriesId: string) => PanelSeries
  readonly fx: (base: string, quote: string) => PanelSeries
  readonly composition: (fundId: string) => CompositionSnapshot | null
  readonly audit: () => PanelAudit
}

export type MarketIndex = {
  readonly panelAt: (cutoff: IsoInstant, mode: PanelMode) => PointInTimePanel
}

const EMPTY_SERIES: PanelSeries = { dates: [], values: new Float64Array(0) }

const groupBy = <T>(rows: readonly T[], key: (row: T) => string) => {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const k = key(row)
    const group = groups.get(k)
    if (group) group.push(row)
    else groups.set(k, [row])
  }
  return groups
}

const toMs = (instant: IsoInstant) => {
  const ms = Date.parse(instant)
  if (Number.isNaN(ms)) throw new RangeError(`invalid instant: ${instant}`)
  return ms
}

/** Index of the first element whose key is > `bound` in an ascending array. */
const upperBound = <T>(rows: readonly T[], bound: string, key: (row: T) => string) => {
  let low = 0
  let high = rows.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (key(rows[mid] as T) <= bound) low = mid + 1
    else high = mid
  }
  return low
}

type Clocked = { availableAt: IsoInstant; recordedAt: IsoInstant }

/**
 * Builds the store index once (grouping and sorting); each `panelAt` call is
 * then a cheap view whose series are computed lazily and memoised.
 */
export const createMarketIndex = (store: MarketStore): MarketIndex => {
  const instrumentsById = new Map(store.instruments.map(row => [row.id, row]))
  const bySession = (a: DailyBar, b: DailyBar) =>
    a.session < b.session ? -1 : a.session > b.session ? 1 : a.version - b.version
  const bars = groupBy(store.bars, row => row.instrumentId)
  for (const rows of bars.values()) rows.sort(bySession)
  const events = groupBy(store.events, row => row.instrumentId)
  for (const rows of events.values()) rows.sort((a, b) => (a.exDate < b.exDate ? -1 : 1))
  const fx = groupBy(store.fx, row => `${row.base}/${row.quote}`)
  for (const rows of fx.values()) rows.sort((a, b) => (a.date < b.date ? -1 : 1))
  const series = groupBy(store.series, row => row.seriesId)
  for (const rows of series.values()) rows.sort((a, b) => (a.period < b.period ? -1 : 1))
  const compositions = groupBy(store.compositions, row => row.fundId)
  for (const rows of compositions.values()) rows.sort((a, b) => (a.asOf < b.asOf ? -1 : 1))

  const panelAt = (cutoff: IsoInstant, mode: PanelMode): PointInTimePanel => {
    const cutoffMs = toMs(cutoff)
    const cutoffDate = new Date(cutoffMs).toISOString().slice(0, 10)
    const known = (row: Clocked) =>
      toMs(row.availableAt) <= cutoffMs && (mode === 'research' || toMs(row.recordedAt) <= cutoffMs)

    const hidden = { bars: 0, events: 0, fx: 0, series: 0, compositions: 0 }
    const reads = new Set<string>()
    let nonVintageObservations = 0
    const memo = new Map<string, unknown>()
    const remember = <T>(key: string, compute: () => T): T => {
      if (!memo.has(key)) {
        reads.add(key)
        memo.set(key, compute())
      }
      return memo.get(key) as T
    }

    const knownEvents = (id: string) =>
      remember(`events:${id}`, () => {
        // A corrected event (same kind, ex-date and source) replaces the earlier one.
        const latest = new Map<string, CorporateEvent>()
        for (const row of events.get(id) ?? []) {
          if (row.exDate > cutoffDate || !known(row)) {
            hidden.events += 1
            continue
          }
          const key = `${row.kind}:${row.exDate}:${row.source}`
          const current = latest.get(key)
          if (
            !current ||
            toMs(row.availableAt) > toMs(current.availableAt) ||
            (row.availableAt === current.availableAt &&
              toMs(row.recordedAt) > toMs(current.recordedAt))
          ) {
            latest.set(key, row)
          }
        }
        return [...latest.values()]
      })

    const knownBars = (id: string) =>
      remember(`bars:${id}`, () => {
        const rows = bars.get(id) ?? []
        const end = upperBound(rows, cutoffDate, row => row.session)
        hidden.bars += rows.length - end
        const latest = new Map<IsoDate, DailyBar>()
        for (let index = 0; index < end; index += 1) {
          const row = rows[index] as DailyBar
          if (!known(row)) {
            hidden.bars += 1
            continue
          }
          const current = latest.get(row.session)
          if (!current || row.version > current.version) latest.set(row.session, row)
        }
        return [...latest.values()].sort(bySession)
      })

    const delisting = (id: string) => {
      const event = knownEvents(id).find(row => row.kind === 'DELISTING')
      return event && event.kind === 'DELISTING'
        ? { exDate: event.exDate, amount: event.amount }
        : null
    }

    const closes = (id: string): PanelSeries => {
      const rows = knownBars(id)
      return {
        dates: rows.map(row => row.session),
        values: Float64Array.from(rows, row => row.close),
      }
    }

    const totalReturns = (id: string): PanelSeries =>
      remember(`total_returns:${id}`, () => {
        const rows = knownBars(id)
        if (rows.length < 2) return EMPTY_SERIES
        const dividends = new Map<IsoDate, number>()
        const splits = new Map<IsoDate, number>()
        for (const event of knownEvents(id)) {
          if (event.kind === 'DIVIDEND') {
            dividends.set(event.exDate, (dividends.get(event.exDate) ?? 0) + event.amount)
          } else if (event.kind === 'SPLIT') {
            splits.set(event.exDate, (splits.get(event.exDate) ?? 1) * event.ratio)
          }
        }
        const delisted = delisting(id)
        const dates: IsoDate[] = []
        const values: number[] = []
        for (let index = 1; index < rows.length; index += 1) {
          const previous = rows[index - 1] as DailyBar
          const current = rows[index] as DailyBar
          if (delisted && current.session > delisted.exDate) break
          // A split between the two sessions, on a raw basis, multiplies the share count.
          let splitFactor = 1
          if (current.priceBasis === 'raw') {
            for (const [exDate, ratio] of splits) {
              if (exDate > previous.session && exDate <= current.session) splitFactor *= ratio
            }
          }
          let dividend = 0
          for (const [exDate, amount] of dividends) {
            if (exDate > previous.session && exDate <= current.session) dividend += amount
          }
          dates.push(current.session)
          values.push((current.close * splitFactor + dividend) / previous.close - 1)
        }
        if (delisted) {
          const last = rows.filter(row => row.session <= delisted.exDate).at(-1)
          if (last && (dates.at(-1) ?? '') < delisted.exDate) {
            dates.push(delisted.exDate)
            values.push((delisted.amount ?? 0) / last.close - 1)
          }
        }
        return { dates, values: Float64Array.from(values) }
      })

    const seriesOf = (seriesId: string): PanelSeries =>
      remember(`series:${seriesId}`, () => {
        const rows = series.get(seriesId) ?? []
        const latest = new Map<IsoDate, SeriesObservation>()
        for (const row of rows) {
          if (!known(row)) {
            hidden.series += 1
            continue
          }
          const current = latest.get(row.period)
          if (!current || toMs(row.availableAt) > toMs(current.availableAt)) {
            latest.set(row.period, row)
          }
        }
        const ordered = [...latest.values()].sort((a, b) => (a.period < b.period ? -1 : 1))
        for (const row of ordered) {
          if (row.vintageQuality !== 'true_vintage') nonVintageObservations += 1
        }
        return {
          dates: ordered.map(row => row.period),
          values: Float64Array.from(ordered, row => row.value),
        }
      })

    const fxOf = (base: string, quote: string): PanelSeries =>
      remember(`fx:${base}/${quote}`, () => {
        if (base === quote) return EMPTY_SERIES
        const direct = fx.get(`${base}/${quote}`)
        const inverse = direct ? undefined : fx.get(`${quote}/${base}`)
        const rows = direct ?? inverse ?? []
        const latest = new Map<IsoDate, FxObservation>()
        for (const row of rows) {
          if (row.date > cutoffDate || !known(row)) {
            hidden.fx += 1
            continue
          }
          const current = latest.get(row.date)
          if (!current || toMs(row.availableAt) > toMs(current.availableAt)) {
            latest.set(row.date, row)
          }
        }
        const ordered = [...latest.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
        return {
          dates: ordered.map(row => row.date),
          values: Float64Array.from(ordered, row => (inverse ? 1 / row.rate : row.rate)),
        }
      })

    const composition = (fundId: string) =>
      remember(`composition:${fundId}`, () => {
        let best: CompositionSnapshot | null = null
        for (const row of compositions.get(fundId) ?? []) {
          if (row.asOf > cutoffDate || !known(row)) {
            hidden.compositions += 1
            continue
          }
          if (!best || row.asOf >= best.asOf) best = row
        }
        return best
      })

    const listed = (row: MarketInstrument) =>
      row.listedFrom === null ? knownBars(row.id).length > 0 : row.listedFrom <= cutoffDate

    return {
      cutoff,
      cutoffDate,
      mode,
      instruments: () => store.instruments.filter(listed),
      instrument: id => {
        const row = instrumentsById.get(id)
        return row && listed(row) ? row : null
      },
      delisting,
      closes,
      totalReturns,
      series: seriesOf,
      fx: fxOf,
      composition,
      audit: () => ({
        cutoff,
        mode,
        hidden: { ...hidden },
        reads: [...reads].sort(),
        nonVintageObservations,
      }),
    }
  }

  return { panelAt }
}
