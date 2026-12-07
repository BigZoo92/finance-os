/**
 * Configuration of the regime engine. Only identifiers and model settings are
 * configurable; the feature windows (21, 63, 200, 252 sessions, 12-1
 * momentum) are fixed by the design and exported as `REGIME_WINDOWS`.
 */
import type { PanelMode } from '../market/panel'
import {
  assertFiniteNumber,
  assertNonNegativeInteger,
  assertPositiveInteger,
  fnv1aHex,
} from './internal'

/** Code version of the regime model; bumped on any change of its outputs. */
export const REGIME_MODEL_VERSION = 'alphafabric-regime-hmm3/1.0.0'

export const TRADING_SESSIONS_PER_YEAR = 252

export const REGIME_WINDOWS = {
  realisedVolatility: 21,
  volatilityOfVolatility: 63,
  correlation: 63,
  momentumLookback: 252,
  momentumSkip: 21,
  movingAverage: 200,
  drawdown: 252,
  rateChange: 63,
  fxVolatility: 21,
} as const

export type RegimeFeatureId =
  | 'volatility.realised_21'
  | 'volatility.vol_of_vol_63'
  | 'volatility.implied'
  | 'correlation.average_pairwise_63'
  | 'trend.momentum_12_1'
  | 'trend.price_vs_sma_200'
  | 'trend.drawdown_252'
  | 'breadth.share_above_sma_200'
  | 'rates.short_rate'
  | 'rates.short_rate_change_63'
  | 'yield_curve.slope_10y_2y'
  | 'credit.high_yield_oas'
  | 'fx.realised_vol_21'

export type RegimeConfig = {
  /**
   * Reference equity instrument (volatility, trend, drawdown, HMM). Null
   * picks, among the universe, the broad-index equity instrument with the
   * longest history at the cutoff (ties by id), else the longest equity one.
   */
  readonly referenceInstrumentId: string | null
  /** Instruments for correlation and breadth; null = every instrument listed at the cutoff. */
  readonly universeIds: readonly string[] | null
  readonly seriesIds: {
    /** Overnight rate level (€STR). */
    readonly shortRate: string
    readonly yield2y: string
    readonly yield10y: string
    /** High-yield option-adjusted spread. */
    readonly highYieldSpread: string
    readonly impliedVolatility: string
  }
  readonly fxPair: { readonly base: string; readonly quote: string }
  /** An input older than this many calendar days at a date is missing at that date. */
  readonly maxStalenessDays: number
  /** Fewest instruments with data for correlation and breadth. */
  readonly minUniverseInstruments: number
  readonly hmm: {
    /** Features added to log realised volatility (always first, it orders the states). */
    readonly secondaryFeatureIds: readonly RegimeFeatureId[]
    /** Fewest contiguous observations to fit; fewer → uniform probabilities. */
    readonly minObservations: number
    /** Seeded random restarts on top of one quantile-based start. */
    readonly restarts: number
    readonly maxIterations: number
    /** Stop when the log-likelihood gains less than this per observation. */
    readonly tolerance: number
    readonly seed: number
    /** Variance floor as a share of each feature's sample variance. */
    readonly varianceFloorRatio: number
  }
  readonly ood: {
    /** Features of the distance; null = every feature with a value at the cutoff. */
    readonly featureIds: readonly RegimeFeatureId[] | null
    /** Out of distribution when the distance percentile exceeds this. */
    readonly thresholdPercentile: number
    readonly minObservations: number
  }
  readonly changepoint: {
    /** Sessions per non-overlapping realised-volatility block. */
    readonly blockSessions: number
    /** Blocks estimating the in-control mean and deviation. */
    readonly referenceBlocks: number
    /** Most recent blocks monitored ("recently"). */
    readonly monitorBlocks: number
    /** CUSUM k in σ units. */
    readonly referenceValue: number
    /** CUSUM h in σ units. */
    readonly decisionInterval: number
  }
  readonly history: {
    /** `regimeHistory` refits the HMM when this many calendar days passed since the last fit (0 = each cutoff). */
    readonly refitEveryDays: number
    readonly panelMode: PanelMode
  }
}

export type RegimeConfigInput = {
  readonly [Key in keyof RegimeConfig]?: RegimeConfig[Key] extends
    | readonly unknown[]
    | string
    | null
    ? RegimeConfig[Key]
    : Partial<RegimeConfig[Key]>
}

export const DEFAULT_REGIME_CONFIG: RegimeConfig = {
  referenceInstrumentId: null,
  universeIds: null,
  seriesIds: {
    shortRate: 'ecb:ESTR',
    yield2y: 'ecb:YC_AAA_SPOT_2Y',
    yield10y: 'ecb:YC_AAA_SPOT_10Y',
    highYieldSpread: 'US_HY_OAS',
    impliedVolatility: 'VIX',
  },
  fxPair: { base: 'EUR', quote: 'USD' },
  maxStalenessDays: 7,
  minUniverseInstruments: 3,
  hmm: {
    // Volatility only: on synthetic switching markets the 63-session
    // correlation lags each switch by about a month and cut the filtered
    // state accuracy from ~90 % to ~82 % (seeds 7 and 11, mean duration 120).
    secondaryFeatureIds: [],
    minObservations: 504,
    restarts: 4,
    maxIterations: 200,
    tolerance: 1e-6,
    seed: 20_261_021,
    varianceFloorRatio: 1e-3,
  },
  ood: {
    featureIds: null,
    thresholdPercentile: 0.995,
    minObservations: 252,
  },
  changepoint: {
    blockSessions: 5,
    referenceBlocks: 50,
    monitorBlocks: 12,
    referenceValue: 0.5,
    decisionInterval: 5,
  },
  history: {
    refitEveryDays: 0,
    panelMode: 'research',
  },
}

/** Merges `input` over the defaults and validates the result. */
export const resolveRegimeConfig = (input: RegimeConfigInput = {}): RegimeConfig => {
  const config: RegimeConfig = {
    referenceInstrumentId:
      input.referenceInstrumentId === undefined
        ? DEFAULT_REGIME_CONFIG.referenceInstrumentId
        : input.referenceInstrumentId,
    universeIds:
      input.universeIds === undefined ? DEFAULT_REGIME_CONFIG.universeIds : input.universeIds,
    seriesIds: { ...DEFAULT_REGIME_CONFIG.seriesIds, ...input.seriesIds },
    fxPair: { ...DEFAULT_REGIME_CONFIG.fxPair, ...input.fxPair },
    maxStalenessDays: input.maxStalenessDays ?? DEFAULT_REGIME_CONFIG.maxStalenessDays,
    minUniverseInstruments:
      input.minUniverseInstruments ?? DEFAULT_REGIME_CONFIG.minUniverseInstruments,
    hmm: { ...DEFAULT_REGIME_CONFIG.hmm, ...input.hmm },
    ood: { ...DEFAULT_REGIME_CONFIG.ood, ...input.ood },
    changepoint: { ...DEFAULT_REGIME_CONFIG.changepoint, ...input.changepoint },
    history: { ...DEFAULT_REGIME_CONFIG.history, ...input.history },
  }
  assertNonNegativeInteger(config.maxStalenessDays, 'maxStalenessDays')
  if (
    !(Number.isSafeInteger(config.minUniverseInstruments) && config.minUniverseInstruments >= 2)
  ) {
    throw new RangeError(
      `minUniverseInstruments must be an integer >= 2 (received ${String(config.minUniverseInstruments)}).`
    )
  }
  if (config.hmm.secondaryFeatureIds.includes('volatility.realised_21')) {
    throw new RangeError('hmm.secondaryFeatureIds must not repeat volatility.realised_21.')
  }
  assertPositiveInteger(config.hmm.minObservations, 'hmm.minObservations')
  assertNonNegativeInteger(config.hmm.restarts, 'hmm.restarts')
  assertPositiveInteger(config.hmm.maxIterations, 'hmm.maxIterations')
  if (!(config.hmm.tolerance > 0 && Number.isFinite(config.hmm.tolerance))) {
    throw new RangeError(
      `hmm.tolerance must be a finite number > 0 (received ${String(config.hmm.tolerance)}).`
    )
  }
  if (!(config.hmm.varianceFloorRatio > 0 && config.hmm.varianceFloorRatio < 1)) {
    throw new RangeError(
      `hmm.varianceFloorRatio must lie in (0, 1) (received ${String(config.hmm.varianceFloorRatio)}).`
    )
  }
  if (!(config.ood.thresholdPercentile > 0 && config.ood.thresholdPercentile < 1)) {
    throw new RangeError(
      `ood.thresholdPercentile must lie in (0, 1) (received ${String(config.ood.thresholdPercentile)}).`
    )
  }
  assertPositiveInteger(config.ood.minObservations, 'ood.minObservations')
  assertPositiveInteger(config.changepoint.blockSessions, 'changepoint.blockSessions')
  if (
    !(
      Number.isSafeInteger(config.changepoint.referenceBlocks) &&
      config.changepoint.referenceBlocks >= 2
    )
  ) {
    throw new RangeError('changepoint.referenceBlocks must be an integer >= 2.')
  }
  assertPositiveInteger(config.changepoint.monitorBlocks, 'changepoint.monitorBlocks')
  assertFiniteNumber(config.changepoint.referenceValue, 'changepoint.referenceValue')
  assertFiniteNumber(config.changepoint.decisionInterval, 'changepoint.decisionInterval')
  assertNonNegativeInteger(config.history.refitEveryDays, 'history.refitEveryDays')
  return config
}

/** `REGIME_MODEL_VERSION` plus a hash of the configuration: same version, same outputs. */
export const regimeModelVersion = (config: RegimeConfig): string =>
  `${REGIME_MODEL_VERSION}+cfg.${fnv1aHex(JSON.stringify(config))}`
