/**
 * Regime engine (alphafabric/01_DESIGN.md §2): features → 3-state Gaussian
 * HMM filtered at the cutoff → volatility scale, out-of-distribution score and
 * a CUSUM changepoint on volatility. Pure and deterministic: it reads only the
 * `PointInTimePanel` it is given, has no clock and seeds every random start.
 *
 * The regime is a risk and context variable (volatility scaling, abstention
 * triggers). It produces no return signal.
 */
import { createCusum } from '../evaluation/sequential'
import type { MarketIndex, PointInTimePanel } from '../market/panel'
import type { IsoDate, IsoInstant } from '../market/types'
import {
  TRADING_SESSIONS_PER_YEAR,
  regimeModelVersion,
  resolveRegimeConfig,
  type RegimeConfig,
  type RegimeConfigInput,
  type RegimeFeatureId,
} from './config'
import {
  REGIME_FEATURE_DEFINITIONS,
  computeRegimeFeatures,
  latestRegimeFeatures,
  missingRegimeDimensions,
  type RegimeFeatureFrame,
} from './features'
import {
  fitGaussianHmm,
  forwardBackward,
  forwardFilter,
  sortHmmStates,
  type GaussianHmm,
} from './hmm'
import { dayNumber } from './internal'
import { mahalanobisOutOfDistribution, type OutOfDistributionScore } from './ood'
import type { RegimeLabel, RegimeState } from './types'

/** Labels in ascending order of mean realised volatility. */
export const REGIME_LABELS: readonly RegimeLabel[] = ['calm', 'normal', 'stressed']

/** Floor of realised volatility before its logarithm (annualised 0.01 %). */
const VOLATILITY_LOG_FLOOR = 1e-4
/** Floor of a block's annualised variance before its logarithm. */
const BLOCK_VARIANCE_FLOOR = 1e-8

/** A fitted HMM and what is needed to reuse it at a later cutoff. */
export type RegimeModelFit = {
  /** HMM observation features; the first is log realised volatility. */
  readonly featureIds: readonly RegimeFeatureId[]
  /** States ordered calm, normal, stressed. */
  readonly model: GaussianHmm
  /** σ_k: realised volatility (annualised) averaged under each state's smoothed posterior. */
  readonly stateVolatility: readonly number[]
  /** Mean realised volatility over the fitted sequence (= Σ_k occupancy_k σ_k). */
  readonly unconditionalVolatility: number
  readonly logLikelihood: number
  readonly observations: number
  readonly iterations: number
  readonly converged: boolean
  readonly fittedAtCutoff: IsoInstant
  readonly fittedAtDate: IsoDate
}

export type RegimeChangepoint = {
  readonly detected: boolean
  readonly since: IsoDate | null
  readonly direction: 'up' | 'down' | null
}

export type RegimeAnalysis = {
  readonly state: RegimeState
  readonly frame: RegimeFeatureFrame
  readonly hmm: {
    readonly fit: RegimeModelFit
    /** False when a fit from an earlier cutoff was reused. */
    readonly refitted: boolean
    /** Index in `frame.dates` of the first HMM observation. */
    readonly startIndex: number
    /** Row-major (dates − startIndex)×3 forward-filtered probabilities, calm/normal/stressed. */
    readonly filtered: Float64Array
  } | null
  /** Null when the history known at the cutoff is too short to score. */
  readonly ood:
    | (OutOfDistributionScore & { readonly featureIds: readonly RegimeFeatureId[] })
    | null
  readonly changepoint: RegimeChangepoint
}

const isMissing = (value: number | undefined) => value === undefined || Number.isNaN(value)

/** First index of the run of dates ending at `last` where every column has a value. */
const contiguousStart = (columns: readonly Float64Array[], last: number) => {
  for (let index = last; index >= 0; index -= 1) {
    if (columns.some(column => isMissing(column[index]))) return index + 1
  }
  return 0
}

const hmmColumn = (frame: RegimeFeatureFrame, id: RegimeFeatureId): Float64Array =>
  id === 'volatility.realised_21'
    ? frame.values[id].map(value =>
        Number.isNaN(value) ? value : Math.log(Math.max(value, VOLATILITY_LOG_FLOOR))
      )
    : frame.values[id]

const fitRegimeModel = (
  observations: number[][],
  volatility: Float64Array,
  featureIds: readonly RegimeFeatureId[],
  config: RegimeConfig,
  panel: PointInTimePanel
): RegimeModelFit => {
  const fit = fitGaussianHmm(observations, {
    states: REGIME_LABELS.length,
    seed: config.hmm.seed,
    restarts: config.hmm.restarts,
    maxIterations: config.hmm.maxIterations,
    tolerance: config.hmm.tolerance,
    varianceFloorRatio: config.hmm.varianceFloorRatio,
  })
  const { model } = sortHmmStates(fit.model, 0)
  // σ_k from in-sample smoothed posteriors: all of this data is known at the cutoff.
  const { smoothed } = forwardBackward(model, observations)
  const K = REGIME_LABELS.length
  const weights = new Float64Array(K)
  const weighted = new Float64Array(K)
  let total = 0
  for (let t = 0; t < observations.length; t += 1) {
    const sigma = volatility[t] as number
    total += sigma
    for (let k = 0; k < K; k += 1) {
      const posterior = smoothed[t * K + k] as number
      weights[k] = (weights[k] as number) + posterior
      weighted[k] = (weighted[k] as number) + posterior * sigma
    }
  }
  const stateVolatility = Array.from(weights, (weight, k) =>
    weight > 1e-8
      ? (weighted[k] as number) / weight
      : Math.exp((model.means[k] as readonly number[])[0] as number)
  )
  return {
    featureIds,
    model,
    stateVolatility,
    unconditionalVolatility: total / observations.length,
    logLikelihood: fit.logLikelihood,
    observations: observations.length,
    iterations: fit.iterations,
    converged: fit.converged,
    fittedAtCutoff: panel.cutoff,
    fittedAtDate: panel.cutoffDate,
  }
}

const runHmm = (
  frame: RegimeFeatureFrame,
  config: RegimeConfig,
  panel: PointInTimePanel,
  previousFit: RegimeModelFit | null
): RegimeAnalysis['hmm'] => {
  const last = frame.dates.length - 1
  if (last < 0 || frame.stale) return null
  const ids: RegimeFeatureId[] = [
    'volatility.realised_21',
    ...config.hmm.secondaryFeatureIds.filter(id => !isMissing(frame.values[id][last])),
  ]
  if (isMissing(frame.values['volatility.realised_21'][last])) return null
  let columns = ids.map(id => hmmColumn(frame, id))
  let start = contiguousStart(columns, last)
  // Drop secondary features, last first, until the common history is long enough.
  while (ids.length > 1 && last - start + 1 < config.hmm.minObservations) {
    ids.pop()
    columns = columns.slice(0, ids.length)
    start = contiguousStart(columns, last)
  }
  if (last - start + 1 < config.hmm.minObservations) return null
  const observations: number[][] = []
  for (let index = start; index <= last; index += 1) {
    observations.push(columns.map(column => column[index] as number))
  }
  const sameFeatures =
    previousFit !== null &&
    previousFit.featureIds.length === ids.length &&
    previousFit.featureIds.every((id, index) => id === ids[index])
  let fit: RegimeModelFit
  let refitted = false
  if (previousFit && sameFeatures) {
    if (Date.parse(previousFit.fittedAtCutoff) > Date.parse(panel.cutoff)) {
      throw new RangeError(
        `a model fitted at ${previousFit.fittedAtCutoff} cannot be used at the earlier cutoff ${panel.cutoff}.`
      )
    }
    fit = previousFit
  } else {
    const volatility = frame.values['volatility.realised_21'].subarray(start, last + 1)
    fit = fitRegimeModel(observations, volatility, ids, config, panel)
    refitted = true
  }
  const { filtered } = forwardFilter(fit.model, observations)
  return { fit, refitted, startIndex: start, filtered }
}

const runOod = (frame: RegimeFeatureFrame, config: RegimeConfig): RegimeAnalysis['ood'] => {
  const last = frame.dates.length - 1
  if (last < 1 || frame.stale) return null
  const candidates =
    config.ood.featureIds ?? REGIME_FEATURE_DEFINITIONS.map(definition => definition.id)
  const ids = candidates.filter(id => !isMissing(frame.values[id][last]))
  const historyIndexes = () => {
    const indexes: number[] = []
    for (let index = 0; index < last; index += 1) {
      if (ids.every(id => !isMissing(frame.values[id][index]))) indexes.push(index)
    }
    return indexes
  }
  let indexes = historyIndexes()
  // Drop the feature with the shortest history (the later one on ties) until enough dates remain.
  while (ids.length > 0 && indexes.length < config.ood.minObservations) {
    let shortest = 0
    let shortestCount = Number.POSITIVE_INFINITY
    for (const [position, id] of ids.entries()) {
      let count = 0
      for (let index = 0; index < last; index += 1)
        if (!isMissing(frame.values[id][index])) count += 1
      if (count <= shortestCount) {
        shortest = position
        shortestCount = count
      }
    }
    ids.splice(shortest, 1)
    indexes = historyIndexes()
  }
  if (ids.length === 0) return null
  const history = indexes.map(index => ids.map(id => frame.values[id][index] as number))
  const latest = ids.map(id => frame.values[id][last] as number)
  const score = mahalanobisOutOfDistribution(history, latest, {
    thresholdPercentile: config.ood.thresholdPercentile,
  })
  return { ...score, featureIds: ids }
}

/**
 * Two-sided CUSUM (Page 1954, via `createCusum`) on the log realised
 * volatility of non-overlapping blocks of the reference's returns, the last
 * block ending at the latest date. In-control mean and deviation come from
 * `referenceBlocks` blocks preceding the `monitorBlocks` monitored ones.
 * Non-overlapping blocks keep the monitored values close to independent
 * within a regime, as the CUSUM run-length calibration assumes. `since` is
 * Page's change estimate: the first block after the statistic last sat at 0
 * before the alarm.
 */
const runChangepoint = (frame: RegimeFeatureFrame, config: RegimeConfig): RegimeChangepoint => {
  const none: RegimeChangepoint = { detected: false, since: null, direction: null }
  const returns = frame.referenceLogReturns
  const { blockSessions, referenceBlocks, monitorBlocks, referenceValue, decisionInterval } =
    config.changepoint
  const blocks = referenceBlocks + monitorBlocks
  const last = frame.dates.length - 1
  // Index 0 has no return.
  if (!returns || frame.stale || last < blocks * blockSessions) return none
  const logVolatility: number[] = []
  const firstSession: number[] = []
  for (let block = blocks - 1; block >= 0; block -= 1) {
    const end = last - block * blockSessions
    let sum = 0
    for (let index = end - blockSessions + 1; index <= end; index += 1)
      sum += (returns[index] as number) ** 2
    const variance = (TRADING_SESSIONS_PER_YEAR * sum) / blockSessions
    logVolatility.push(0.5 * Math.log(Math.max(variance, BLOCK_VARIANCE_FLOOR)))
    firstSession.push(end - blockSessions + 1)
  }
  const reference = logVolatility.slice(0, referenceBlocks)
  const mean = reference.reduce((sum, value) => sum + value, 0) / referenceBlocks
  const deviation = Math.sqrt(
    reference.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (referenceBlocks - 1)
  )
  if (!(deviation > 0)) return none
  const detect = (sign: 1 | -1) => {
    const detector = createCusum({
      inControlMean: sign * mean,
      inControlStandardDeviation: deviation,
      referenceValue,
      decisionInterval,
    })
    let lastZero = referenceBlocks - 1
    for (let block = referenceBlocks; block < blocks; block += 1) {
      if (detector.update(sign * (logVolatility[block] as number))) {
        return frame.dates[firstSession[lastZero + 1] as number] as IsoDate
      }
      if (detector.statistic === 0) lastZero = block
    }
    return null
  }
  const up = detect(1)
  const down = detect(-1)
  if (up === null && down === null) return none
  // Both alarms (rare): the later change is the one in force.
  if (down === null || (up !== null && up >= down))
    return { detected: true, since: up, direction: 'up' }
  return { detected: true, since: down, direction: 'down' }
}

const analyseResolved = (
  panel: PointInTimePanel,
  config: RegimeConfig,
  previousFit: RegimeModelFit | null
): RegimeAnalysis => {
  const frame = computeRegimeFeatures(panel, config)
  const features = latestRegimeFeatures(frame)
  const hmm = runHmm(frame, config, panel, previousFit)
  const ood = runOod(frame, config)
  const changepoint = runChangepoint(frame, config)

  const K = REGIME_LABELS.length
  let probabilities: Record<RegimeLabel, number> = { calm: 1 / K, normal: 1 / K, stressed: 1 / K }
  let mostLikely: RegimeLabel = 'normal'
  let volatilityScale = 1
  if (hmm) {
    const offset = hmm.filtered.length - K
    const p = Array.from({ length: K }, (_, k) => hmm.filtered[offset + k] as number)
    probabilities = { calm: p[0] as number, normal: p[1] as number, stressed: p[2] as number }
    let best = 0
    for (let k = 1; k < K; k += 1) if ((p[k] as number) > (p[best] as number)) best = k
    mostLikely = REGIME_LABELS[best] as RegimeLabel
    const mixed = p.reduce(
      (sum, probability, k) => sum + probability * (hmm.fit.stateVolatility[k] as number),
      0
    )
    volatilityScale = mixed / hmm.fit.unconditionalVolatility
  }

  const state: RegimeState = {
    asOf: frame.dates.at(-1) ?? panel.cutoffDate,
    knowledgeCutoff: panel.cutoff,
    modelVersion: regimeModelVersion(config),
    features,
    probabilities,
    mostLikely,
    volatilityScale,
    // Without enough history the state is unknown territory: flagged so consumers abstain.
    outOfDistribution: ood
      ? {
          distance: ood.distance,
          percentile: ood.percentile,
          isOutOfDistribution: ood.isOutOfDistribution,
        }
      : { distance: 0, percentile: 1, isOutOfDistribution: true },
    changepoint: { detected: changepoint.detected, since: changepoint.since },
    missingDimensions: missingRegimeDimensions(features),
  }
  return { state, frame, hmm, ood, changepoint }
}

/**
 * Full analysis at the panel's cutoff. `previousFit` (from an earlier cutoff)
 * is reused instead of refitting when its features match; a fit from a later
 * cutoff is refused.
 */
export const analyseRegime = (
  panel: PointInTimePanel,
  config: RegimeConfigInput = {},
  { previousFit = null }: { readonly previousFit?: RegimeModelFit | null } = {}
): RegimeAnalysis => analyseResolved(panel, resolveRegimeConfig(config), previousFit)

/** Regime state at the panel's cutoff (HMM fitted on the expanding window known at the cutoff). */
export const computeRegimeState = (
  panel: PointInTimePanel,
  config: RegimeConfigInput = {}
): RegimeState => analyseResolved(panel, resolveRegimeConfig(config), null).state

/**
 * Regime states at ascending cutoffs for backtests. Each state reads its own
 * panel; the HMM is refitted when `history.refitEveryDays` calendar days have
 * passed since the last fit (0: at every cutoff) and otherwise reuses the
 * last fit, which only saw data known at an earlier cutoff.
 */
export const regimeHistory = (
  index: MarketIndex,
  cutoffs: readonly IsoInstant[],
  configInput: RegimeConfigInput = {}
): RegimeState[] => {
  const config = resolveRegimeConfig(configInput)
  const states: RegimeState[] = []
  let fit: RegimeModelFit | null = null
  let previousMs = Number.NEGATIVE_INFINITY
  for (const cutoff of cutoffs) {
    const ms = Date.parse(cutoff)
    if (!(ms > previousMs))
      throw new RangeError(`cutoffs must be strictly ascending (at ${cutoff}).`)
    previousMs = ms
    const panel = index.panelAt(cutoff, config.history.panelMode)
    const due =
      fit === null ||
      dayNumber(panel.cutoffDate) - dayNumber(fit.fittedAtDate) >= config.history.refitEveryDays
    const analysis = analyseResolved(panel, config, due ? null : fit)
    if (analysis.hmm) fit = analysis.hmm.fit
    states.push(analysis.state)
  }
  return states
}
