/**
 * Scientific evaluation library of the finance engine (study
 * `docs/finance-os-intelligence/06_EVALUATION_AND_LEARNING.md` §2, §7, §8,
 * §12, §13, §16) extended for AlphaFabric (`alphafabric/01_DESIGN.md` §3):
 * proper scores, calibration, anytime-valid forecaster comparison, backtest
 * statistics, implanted-skill canary, block bootstrap, and the tests that keep
 * claims of skill honest under overlapping horizons and multiple trials.
 *
 * Pure and deterministic: no I/O, no clock, no `Math.random`; every simulation
 * takes an explicit seed for `createPrng`. Invalid inputs throw `RangeError`;
 * statistically undefined results (zero reference score, zero variance) are
 * `null`.
 */
export {
  auditLedger,
  DEFAULT_LEDGER_SCALE,
  ledgerAllotted,
  ledgerAlpha,
  ledgerShare,
  type LedgerAudit,
  type LedgerSlot,
} from './alpha-ledger'
export {
  bernoulliKlDivergence,
  deflatedSharpeRatio,
  expectedEProcessRounds,
  expectedMaxSharpe,
  minimumTrackRecordLength,
  probabilisticSharpeRatio,
  requiredBinaryForecasts,
  sharpeRatioStatistics,
  type SharpeStatistics,
} from './backtest-stats'
export {
  bootstrapPercentileInterval,
  stationaryBootstrap,
  stationaryBootstrapIndexes,
  type BootstrapInterval,
  type StationaryBootstrapOptions,
} from './bootstrap'
export {
  corpReliabilityDiagram,
  effectiveWilsonInterval,
  isotonicRegression,
  pitFromQuantiles,
  pitHistogram,
  probabilityBucketCalibration,
  wilsonInterval,
  type BrierDecomposition,
  type CorpReliabilityDiagram,
  type ProbabilityBucketCalibration,
  type ProportionInterval,
  type ReliabilityPoint,
} from './calibration'
export {
  CANARY_SCORE_BOUND,
  createHitRateCanary,
  expectedDetectionRounds,
  type CanaryRound,
  type HitRateCanary,
} from './canary'
export { dieboldMarianoTest, type DieboldMarianoTest } from './diebold-mariano'
export {
  effectiveResolutions,
  effectiveSampleSize,
  nonOverlappingSubset,
  type EffectiveResolutions,
  type ResolutionWindow,
} from './effective-sample'
export {
  forecastLongRunVariance,
  longRunVariance,
  neweyWestLag,
  type HacKernel,
  type LongRunVariance,
} from './hac'
export { canonicalJson, sha256Hex } from './hash'
export {
  informationCoefficient,
  pearsonCorrelation,
  spearmanCorrelation,
  type CrossSection,
  type InformationCoefficientSummary,
} from './information-coefficient'
export {
  modelConfidenceSet,
  type ModelConfidenceSet,
  type ModelConfidenceSetStatistic,
  type ModelConfidenceSetStep,
} from './mcs'
export { normalCdf, normalPdf, normalQuantile } from './normal'
export {
  probabilityOfBacktestOverfitting,
  type BacktestOverfitting,
  type CscvCombination,
  type PerformanceStatistic,
} from './pbo'
export {
  berkowitzTest,
  pitUniformityTest,
  type BerkowitzTest,
  type PitUniformityTest,
} from './pit-tests'
export { createPrng, type Prng } from './prng'
export {
  createImprovementEProcess,
  DEFAULT_COST_STRESS_MULTIPLIER,
  evaluateForecastPromotion,
  evaluateStrategyPromotion,
  groupSequentialLooks,
  hashPreregistration,
  historicalExpectedShortfall,
  maxDrawdown,
  pocockSpending,
  sealPreregistration,
  type DecisionRound,
  type ForecastEvidence,
  type ForecastRound,
  type GateCheck,
  type GateCheckId,
  type GateEvaluation,
  type GateVerdict,
  type ImprovementEProcess,
  type Preregistration,
  type PromotionRule,
  type SequentialLook,
  type StrategyEvidence,
  type StrategyPreregistration,
  type StrategyRule,
} from './promotion'
export {
  brierScore,
  crpsFromEnsemble,
  crpsFromQuantiles,
  crpsGaussian,
  logScore,
  pinballLoss,
  qlikeLoss,
  skillScore,
  type BinaryOutcome,
} from './scoring'
export {
  DEFAULT_BUCKET_EDGES,
  hierarchicalCalibration,
  type CalibrationBucket,
  type EmpiricalFrequency,
  type HierarchicalCalibration,
  type SegmentCalibrationReport,
  type SegmentedResolution,
  type SegmentRejection,
} from './segment-calibration'
export {
  createCusum,
  createEProcess,
  createPredictableBettingEProcess,
  cusumAverageRunLength,
  DEFAULT_BET_FRACTIONS,
  eBenjaminiHochberg,
  eValueThreshold,
  type CusumDetector,
  type CusumOptions,
  type EProcess,
  type EProcessOptions,
  type PredictableBettingEProcess,
  type PredictableBettingOptions,
} from './sequential'
export {
  chiSquareCdf,
  chiSquareSurvival,
  logGamma,
  regularizedIncompleteBeta,
  studentTCdf,
} from './special-functions'
