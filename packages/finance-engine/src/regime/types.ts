/**
 * Regime engine contracts (alphafabric/01_DESIGN.md §2). A regime is first a
 * risk and context variable: it scales risk and can trigger abstention. It
 * becomes a return signal only if a pre-registered experiment shows it
 * prospectively.
 */
import type { IsoDate, IsoInstant } from '../market/types'

export type RegimeDimension =
  | 'volatility'
  | 'correlation'
  | 'liquidity'
  | 'trend'
  | 'breadth'
  | 'rates'
  | 'yield_curve'
  | 'inflation'
  | 'credit'
  | 'fx'
  | 'macro_surprise'
  | 'systemic_stress'
  | 'geopolitical_stress'

export type RegimeFeature = {
  readonly dimension: RegimeDimension
  readonly id: string
  /** Null when the input series is missing at the cutoff (never invented). */
  readonly value: number | null
  /** Percentile of `value` in the feature's own history known at the cutoff. */
  readonly percentile: number | null
}

export type RegimeLabel = 'calm' | 'normal' | 'stressed'

export type RegimeState = {
  readonly asOf: IsoDate
  readonly knowledgeCutoff: IsoInstant
  readonly modelVersion: string
  readonly features: readonly RegimeFeature[]
  /** Filtered probabilities P(state | data up to the cutoff), summing to 1. */
  readonly probabilities: Readonly<Record<RegimeLabel, number>>
  readonly mostLikely: RegimeLabel
  /** Multiplier of the reference volatility implied by the state mix (1 = unconditional). */
  readonly volatilityScale: number
  readonly outOfDistribution: {
    /** Squared Mahalanobis distance of today's features to their history. */
    readonly distance: number
    /** Share of historical days with a smaller distance. */
    readonly percentile: number
    readonly isOutOfDistribution: boolean
  }
  /** A structural break detected recently (CUSUM on volatility). */
  readonly changepoint: { readonly detected: boolean; readonly since: IsoDate | null }
  /** Dimensions that could not be computed for lack of data. */
  readonly missingDimensions: readonly RegimeDimension[]
}
