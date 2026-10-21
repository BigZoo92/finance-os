/**
 * Market data contracts of the world model (docs/finance-os-intelligence/
 * alphafabric/01_DESIGN.md §2, AF-02). Every record carries two clocks besides
 * its world time: `availableAt`, when the source made it public, and
 * `recordedAt`, when Finance-OS stored it. A record is never edited: a
 * correction or a revision is another record with a later `availableAt` (macro
 * vintages) or a higher `version` (price corrections).
 */
import type { AssetClass } from '../decision/types'

/** Calendar date `YYYY-MM-DD`. */
export type IsoDate = string
/** ISO 8601 instant in UTC (`2026-10-21T16:00:00.000Z`). */
export type IsoInstant = string

export type MarketCalendar =
  | 'XPAR'
  | 'XAMS'
  | 'XETR'
  | 'XLON'
  | 'XMIL'
  | 'XSWX'
  | 'XNYS'
  | 'XNAS'
  | 'XTKS'
  | 'CRYPTO'

export type MarketInstrumentKind = 'etf' | 'index' | 'equity' | 'fund' | 'crypto'

export type MarketInstrument = {
  /** `ledger_instrument.id`. */
  id: string
  name: string
  kind: MarketInstrumentKind
  assetClass: AssetClass
  currency: string
  calendar: MarketCalendar
  /** Accumulating funds carry their total return in the close; distributing ones need dividends. */
  distribution: 'accumulating' | 'distributing' | 'none' | 'unknown'
  isBroadIndex: boolean
  peaEligible: boolean | null
  /** First session the instrument could be traded; null when unknown. */
  listedFrom: IsoDate | null
  /** Tradable: an index is a research proxy only. */
  tradable: boolean
}

/**
 * `split_adjusted`: the provider rescales past closes for splits (Yahoo
 * chart); `raw`: closes as traded, splits must be applied from events.
 */
export type PriceBasis = 'raw' | 'split_adjusted'

export type DailyBar = {
  instrumentId: string
  session: IsoDate
  open: number | null
  high: number | null
  low: number | null
  close: number
  volume: number | null
  currency: string
  priceBasis: PriceBasis
  availableAt: IsoInstant
  recordedAt: IsoInstant
  source: string
  version: number
}

export type CorporateEvent =
  | {
      kind: 'DIVIDEND'
      instrumentId: string
      exDate: IsoDate
      /** Cash per share in the instrument currency, on the same basis as the bars. */
      amount: number
      availableAt: IsoInstant
      recordedAt: IsoInstant
      source: string
    }
  | {
      kind: 'SPLIT'
      instrumentId: string
      exDate: IsoDate
      /** New shares per old share (2 for a 2-for-1 split). */
      ratio: number
      availableAt: IsoInstant
      recordedAt: IsoInstant
      source: string
    }
  | {
      kind: 'DELISTING'
      instrumentId: string
      exDate: IsoDate
      /** Cash per share paid at delisting in the instrument currency; null when unknown (then 0 is assumed). */
      amount: number | null
      availableAt: IsoInstant
      recordedAt: IsoInstant
      source: string
    }

export type FxObservation = {
  base: string
  quote: string
  date: IsoDate
  /** Units of `quote` per unit of `base`. */
  rate: number
  availableAt: IsoInstant
  recordedAt: IsoInstant
  source: string
}

/** How trustworthy the `availableAt` of a macro or rate observation is. */
export type VintageQuality =
  /** Published vintage with its real release instant. */
  | 'true_vintage'
  /** Latest revised value, release instant assumed from a publication lag: revision bias possible. */
  | 'assumed_lag'
  /** Only known from the instant Finance-OS first saw it. */
  | 'first_seen'

export type SeriesObservation = {
  seriesId: string
  /** Reference period (day, or first day of the month/quarter). */
  period: IsoDate
  value: number
  availableAt: IsoInstant
  recordedAt: IsoInstant
  source: string
  vintageQuality: VintageQuality
}

/** Look-through composition of a fund at a date (ETF holdings). */
export type CompositionSnapshot = {
  fundId: string
  asOf: IsoDate
  holdings: ReadonlyArray<{ entityId: string; weight: number }>
  availableAt: IsoInstant
  recordedAt: IsoInstant
  source: string
}

/** Everything the market store holds, including records later than any cutoff. */
export type MarketStore = {
  instruments: readonly MarketInstrument[]
  bars: readonly DailyBar[]
  events: readonly CorporateEvent[]
  fx: readonly FxObservation[]
  series: readonly SeriesObservation[]
  compositions: readonly CompositionSnapshot[]
}
