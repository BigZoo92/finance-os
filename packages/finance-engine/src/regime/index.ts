/**
 * Regime engine of AlphaFabric (alphafabric/01_DESIGN.md §2): point-in-time
 * regime features, a 3-state Gaussian HMM filtered at the cutoff, a
 * Ledoit–Wolf Mahalanobis out-of-distribution score and a CUSUM changepoint
 * on volatility. A risk and context variable only: no return signal.
 *
 * Pure and deterministic: reads data only through a `PointInTimePanel`, no
 * I/O, no clock, every random start seeded.
 */
export {
  DEFAULT_REGIME_CONFIG,
  REGIME_MODEL_VERSION,
  REGIME_WINDOWS,
  TRADING_SESSIONS_PER_YEAR,
  regimeModelVersion,
  resolveRegimeConfig,
  type RegimeConfig,
  type RegimeConfigInput,
  type RegimeFeatureId,
} from './config'
export {
  REGIME_LABELS,
  analyseRegime,
  computeRegimeState,
  regimeHistory,
  type RegimeAnalysis,
  type RegimeChangepoint,
  type RegimeModelFit,
} from './engine'
export {
  MODELLED_REGIME_DIMENSIONS,
  REGIME_FEATURE_DEFINITIONS,
  computeRegimeFeatures,
  latestRegimeFeatures,
  missingRegimeDimensions,
  type RegimeFeatureFrame,
} from './features'
export {
  fitGaussianHmm,
  forwardBackward,
  forwardFilter,
  sortHmmStates,
  type ForwardBackward,
  type ForwardFilter,
  type GaussianHmm,
  type HmmFit,
  type HmmFitOptions,
  type HmmObservations,
} from './hmm'
export {
  choleskyDecomposition,
  ledoitWolfCovariance,
  mahalanobisOutOfDistribution,
  type LedoitWolfEstimate,
  type OutOfDistributionScore,
} from './ood'
export type { RegimeDimension, RegimeFeature, RegimeLabel, RegimeState } from './types'
