/**
 * Market Forecast Engine contracts (alphafabric/01_DESIGN.md AF-01, AF-04,
 * AF-05). A forecast is a versioned distribution of an instrument's simple
 * total return over a horizon, issued at a knowledge cutoff from a
 * `PointInTimePanel` only. It is never a decision: the decision layer reads
 * aggregated forecasts whose tilt is weighted by evidence.
 */
import type { AbstentionCode } from '../../decision/types'
import type { PointInTimePanel } from '../../market/panel'
import type { IsoInstant } from '../../market/types'

/** Levels of every stored return distribution (q05, q25, q50, q75, q95 included). */
export const RETURN_QUANTILE_LEVELS = [
  0.01, 0.025, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75,
  0.8, 0.85, 0.9, 0.95, 0.975, 0.99,
] as const

export type ReturnDistribution = {
  readonly levels: readonly number[]
  /** Simple total return over the horizon at each level, ascending. */
  readonly quantiles: readonly number[]
  readonly mean: number
  readonly stdev: number
  readonly probPositive: number
  /** Mean return in the worst 5 % (a return, negative for a loss). */
  readonly expectedShortfall95: number
  /** Risk-free return compounded over the horizon (the benchmark of excess figures). */
  readonly riskFree: number
  readonly meanExcess: number
  readonly probExcessPositive: number
}

/** Horizons in trading sessions; crypto trades every calendar day, so sessions are days there. */
export type ForecastHorizon = {
  readonly sessions: number
  readonly label: '21s' | '63s' | '252s' | '7d' | '30d' | '90d' | '365d'
}

export const EQUITY_HORIZONS: readonly ForecastHorizon[] = [
  { sessions: 21, label: '21s' },
  { sessions: 63, label: '63s' },
  { sessions: 252, label: '252s' },
]

export const CRYPTO_HORIZONS: readonly ForecastHorizon[] = [
  { sessions: 7, label: '7d' },
  { sessions: 30, label: '30d' },
  { sessions: 90, label: '90d' },
  { sessions: 365, label: '365d' },
]

export type ForecastModelFamily =
  | 'reference'
  | 'trend'
  | 'cross_sectional_momentum'
  | 'volatility'
  | 'carry'
  | 'value'
  | 'quality'
  | 'liquidity'
  | 'fundamental_revision'
  | 'macro_state'
  | 'regime'
  | 'tree'
  | 'regularized_linear'
  | 'neural'
  | 'event'
  | 'graph'
  | 'llm'
  | 'meta'

export type MarketForecast = {
  readonly instrumentId: string
  readonly horizon: ForecastHorizon
  /** Knowledge cutoff: the forecast was computed from a panel at this instant. */
  readonly knowledgeCutoff: IsoInstant
  readonly modelId: string
  readonly modelVersion: string
  readonly family: ForecastModelFamily
  readonly status: 'issued' | 'abstained'
  readonly abstention: { readonly code: AbstentionCode; readonly detail: string } | null
  readonly distribution: ReturnDistribution | null
  readonly diagnostics: {
    /** Daily observations used. */
    readonly observations: number
    /** 0 (unusable) to 1 (complete, fresh, vintage-exact inputs). */
    readonly dataQuality: number
    /** Free-form numbers a model wants to expose (e.g. its tilt); never read by decisions. */
    readonly notes: Readonly<Record<string, number>>
  }
}

export type DataRequirement =
  | { readonly kind: 'total_returns'; readonly minSessions: number }
  | { readonly kind: 'series'; readonly seriesId: string }
  | { readonly kind: 'universe'; readonly minInstruments: number }

export type ForecastRequest = {
  readonly panel: PointInTimePanel
  readonly instrumentIds: readonly string[]
  readonly horizon: ForecastHorizon
  /** Seed of any simulation (bootstrap); same inputs and seed give the same forecasts. */
  readonly seed: number
}

export type MarketForecaster = {
  readonly id: string
  readonly version: string
  readonly family: ForecastModelFamily
  /** Falsifiable statement registered before evaluation. */
  readonly hypothesis: string
  readonly requires: readonly DataRequirement[]
  /** Pure: reads only `request.panel`; one forecast (issued or abstained) per instrument. */
  readonly forecast: (request: ForecastRequest) => MarketForecast[]
}

export type EvidenceLevel = 'NONE' | 'BACKTEST_ONLY' | 'SHADOW' | 'PROMOTED' | 'DEMOTED'

/** What the decision layer reads: the reference, the aggregate and how much of the tilt to use. */
export type AggregatedForecast = {
  readonly instrumentId: string
  readonly horizon: ForecastHorizon
  readonly knowledgeCutoff: IsoInstant
  readonly reference: ReturnDistribution
  readonly aggregate: ReturnDistribution
  readonly members: ReadonlyArray<{
    readonly modelId: string
    readonly version: string
    readonly weight: number
  }>
  /** Spread of member medians (0 when a single member). */
  readonly modelDisagreement: number
  /** Width of the aggregate's 25–75 % interval relative to the reference's. */
  readonly modelUncertainty: number
  readonly evidenceLevel: EvidenceLevel
  /** In [0, 1]; 0 unless the contributing family is promoted. */
  readonly alphaTiltWeight: number
  readonly dataQuality: number
  /**
   * History the reference stood on: `short` when it is the short-history reference M0s
   * (labelled "historique court (1 an)", wider intervals for estimation error). Absent: M0.
   */
  readonly history?: 'full' | 'short'
}
