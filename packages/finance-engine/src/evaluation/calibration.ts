/**
 * Calibration diagnostics (ledger FC-16, FC-17, FC-20; study 06 §7).
 *
 * - PIT values and histograms for quantile forecasts.
 * - Pool-adjacent-violators (PAV) isotonic regression.
 * - CORP reliability diagrams and the CORP decomposition of the Brier score
 *   into miscalibration (MCB), discrimination (DSC) and uncertainty (UNC);
 *   binned ECE is deliberately not provided, its bias depends on n and on the
 *   bin count (Roelofs et al., AISTATS 2022).
 * - Per-bucket realised frequency with a Wilson interval and a measurability
 *   flag ("if Finance-OS says 70 %").
 */
import {
  assertBinaryOutcome,
  assertFinite,
  assertNonEmpty,
  assertNonNegative,
  assertOpenUnitInterval,
  assertPositive,
  assertPositiveInteger,
  assertProbability,
  assertSameLength,
  valueAt,
} from './internal'
import { normalQuantile } from './normal'
import type { BinaryOutcome } from './scoring'

/**
 * Probability integral transform u = F̂(y) of an outcome y under a forecast
 * given as quantiles q_k at strictly increasing levels τ_k (Dawid, JRSS-A
 * 147(2), 1984; Gneiting, Balabdaoui & Raftery, JRSS-B 69(2), 2007). For a
 * calibrated forecaster the PIT values are uniform on [0, 1].
 *
 * F̂ interpolates linearly between the knots (q_k, τ_k). Where the forecast is
 * silent the PIT is set to the midpoint of the uncovered probability mass, its
 * conditional expectation under calibration:
 * - y < q_1 → τ_1 / 2;  y > q_K → (1 + τ_K) / 2;
 * - y equal to tied quantiles q_i = … = q_j (a point mass) → (τ_i + τ_j) / 2.
 *
 * Quantiles must be non-decreasing; sort crossing quantiles first (monotone
 * rearrangement, Chernozhukov, Fernández-Val & Galichon, Econometrica 78(3),
 * 2010) rather than hiding the defect here.
 */
export const pitFromQuantiles = ({
  levels,
  quantiles,
  outcome,
}: {
  readonly levels: readonly number[]
  readonly quantiles: readonly number[]
  readonly outcome: number
}): number => {
  assertNonEmpty(levels, 'levels')
  assertSameLength(levels, quantiles, 'levels and quantiles')
  assertFinite(outcome, 'outcome')
  for (const [index, level] of levels.entries()) {
    assertOpenUnitInterval(level, 'level')
    const quantile = valueAt(quantiles, index)
    assertFinite(quantile, 'quantile')
    if (index > 0 && level <= valueAt(levels, index - 1)) {
      throw new RangeError('levels must be strictly increasing.')
    }
    if (index > 0 && quantile < valueAt(quantiles, index - 1)) {
      throw new RangeError('quantiles must be non-decreasing; sort crossing quantiles first.')
    }
  }

  const lastIndex = levels.length - 1
  if (outcome < valueAt(quantiles, 0)) {
    return valueAt(levels, 0) / 2
  }
  if (outcome > valueAt(quantiles, lastIndex)) {
    return (1 + valueAt(levels, lastIndex)) / 2
  }
  // q_1 ≤ y ≤ q_K, so a first knot with q_k ≥ y exists.
  const upperIndex = quantiles.findIndex(quantile => quantile >= outcome)
  const upperQuantile = valueAt(quantiles, upperIndex)
  if (upperQuantile === outcome) {
    const lastTiedIndex = quantiles.findLastIndex(quantile => quantile === outcome)
    return (valueAt(levels, upperIndex) + valueAt(levels, lastTiedIndex)) / 2
  }
  // Here q_1 < y, so upperIndex ≥ 1.
  const lowerQuantile = valueAt(quantiles, upperIndex - 1)
  const lowerLevel = valueAt(levels, upperIndex - 1)
  return (
    lowerLevel +
    ((valueAt(levels, upperIndex) - lowerLevel) * (outcome - lowerQuantile)) /
      (upperQuantile - lowerQuantile)
  )
}

/**
 * Counts of PIT values in `binCount` equal bins of [0, 1] (the last bin is
 * closed). A flat histogram indicates calibration; a U shape indicates
 * over-confident (too narrow) forecasts, a hump under-confident ones, a slope
 * a biased centre.
 */
export const pitHistogram = (pitValues: readonly number[], binCount = 10): number[] => {
  assertPositiveInteger(binCount, 'binCount')
  const counts = Array.from({ length: binCount }, () => 0)
  for (const value of pitValues) {
    assertProbability(value, 'PIT value')
    const bin = Math.min(Math.floor(value * binCount), binCount - 1)
    counts[bin] = valueAt(counts, bin) + 1
  }
  return counts
}

type IsotonicGroup = {
  /** Distinct x value. */
  readonly x: number
  /** Input positions sharing this x. */
  readonly indexes: number[]
  weight: number
  weightedSum: number
  fitted: number
}

/**
 * PAV on the distinct x values, sorted ascending. Ties in x are pooled first,
 * so equal x always receive the same fitted value (the recalibration is a
 * function of the forecast, as CORP requires).
 */
const fitIsotonicGroups = (
  x: readonly number[],
  y: readonly number[],
  weights: readonly number[] | undefined
): IsotonicGroup[] => {
  assertNonEmpty(x, 'x')
  assertSameLength(x, y, 'x and y')
  if (weights !== undefined) {
    assertSameLength(x, weights, 'x and weights')
  }
  const points = x.map((value, index) => {
    assertFinite(value, 'x')
    const response = valueAt(y, index)
    assertFinite(response, 'y')
    const weight = weights === undefined ? 1 : valueAt(weights, index)
    assertPositive(weight, 'weight')
    return { x: value, y: response, weight, index }
  })
  points.sort((left, right) => left.x - right.x)

  const groups: IsotonicGroup[] = []
  for (const point of points) {
    const last = groups.at(-1)
    if (last !== undefined && last.x === point.x) {
      last.indexes.push(point.index)
      last.weight += point.weight
      last.weightedSum += point.weight * point.y
    } else {
      groups.push({
        x: point.x,
        indexes: [point.index],
        weight: point.weight,
        weightedSum: point.weight * point.y,
        fitted: 0,
      })
    }
  }

  type Block = { weight: number; weightedSum: number; firstGroup: number; lastGroup: number }
  const blocks: Block[] = []
  for (const [groupIndex, group] of groups.entries()) {
    let block: Block = {
      weight: group.weight,
      weightedSum: group.weightedSum,
      firstGroup: groupIndex,
      lastGroup: groupIndex,
    }
    let previous = blocks.at(-1)
    while (
      previous !== undefined &&
      previous.weightedSum / previous.weight > block.weightedSum / block.weight
    ) {
      blocks.pop()
      block = {
        weight: previous.weight + block.weight,
        weightedSum: previous.weightedSum + block.weightedSum,
        firstGroup: previous.firstGroup,
        lastGroup: block.lastGroup,
      }
      previous = blocks.at(-1)
    }
    blocks.push(block)
  }

  for (const block of blocks) {
    const value = block.weightedSum / block.weight
    for (const group of groups.slice(block.firstGroup, block.lastGroup + 1)) {
      group.fitted = value
    }
  }
  return groups
}

/**
 * Weighted least-squares isotonic (non-decreasing) regression of y on x by the
 * pool-adjacent-violators algorithm (Ayer et al., Ann. Math. Stat. 26(4),
 * 1955; Barlow et al., "Statistical Inference under Order Restrictions",
 * 1972), in O(n log n) for the sort plus O(n) for the pooling:
 *
 *   minimise Σ_i w_i (y_i − m_i)²  subject to  x_i ≤ x_j ⇒ m_i ≤ m_j
 *
 * Tied x values share one fitted value. Returns the fitted values in the input
 * order. Weights default to 1 and must be > 0.
 */
export const isotonicRegression = ({
  x,
  y,
  weights,
}: {
  readonly x: readonly number[]
  readonly y: readonly number[]
  readonly weights?: readonly number[]
}): number[] => {
  const groups = fitIsotonicGroups(x, y, weights)
  const fitted = Array.from({ length: x.length }, () => 0)
  for (const group of groups) {
    for (const index of group.indexes) {
      fitted[index] = group.fitted
    }
  }
  return fitted
}

export type ReliabilityPoint = {
  /** A distinct forecast probability. */
  readonly forecast: number
  /** PAV-recalibrated conditional event probability for that forecast. */
  readonly calibrated: number
  /** Number of forecasts with this value. */
  readonly count: number
}

export type BrierDecomposition = {
  /** Mean Brier score of the original forecasts, S̄_X. */
  readonly score: number
  /** MCB = S̄_X − S̄_C ≥ 0 (0 = calibrated). */
  readonly miscalibration: number
  /** DSC = S̄_R − S̄_C ≥ 0 (0 = no better than the base rate). */
  readonly discrimination: number
  /** UNC = S̄_R = ȳ(1 − ȳ), the score of the base-rate forecast. */
  readonly uncertainty: number
}

export type CorpReliabilityDiagram = {
  /** CORP reliability curve: one point per distinct forecast value, ascending. */
  readonly points: readonly ReliabilityPoint[]
  readonly decomposition: BrierDecomposition
}

/**
 * CORP reliability diagram and Brier decomposition for binary probability
 * forecasts (Dimitriadis, Gneiting & Jordan, "Stable reliability diagrams for
 * probabilistic classifiers", PNAS 118(8), 2021; ledger FC-16).
 *
 * CORP = Consistent, Optimally binned, Reproducible, PAV-based: the
 * recalibrated probability of each forecast x_i is the isotonic regression of
 * the outcomes on the forecasts (no binning choice). With S̄_X, S̄_C and S̄_R the
 * mean Brier scores of the original forecasts, of the PAV-recalibrated
 * forecasts and of the constant base rate ȳ:
 *
 *   MCB = S̄_X − S̄_C,   DSC = S̄_R − S̄_C,   UNC = S̄_R,   S̄_X = MCB − DSC + UNC.
 *
 * MCB and DSC are non-negative because PAV minimises the Brier score over all
 * non-decreasing recalibrations, which include the identity and the constant
 * ȳ (they can read −1e-17 through rounding). Expect wide uncertainty below
 * ~200 forecasts (ledger FC-16).
 */
export const corpReliabilityDiagram = ({
  forecasts,
  outcomes,
}: {
  readonly forecasts: readonly number[]
  readonly outcomes: readonly BinaryOutcome[]
}): CorpReliabilityDiagram => {
  assertNonEmpty(forecasts, 'forecasts')
  assertSameLength(forecasts, outcomes, 'forecasts and outcomes')
  for (const [index, forecast] of forecasts.entries()) {
    assertProbability(forecast, 'forecast')
    assertBinaryOutcome(valueAt(outcomes, index), 'outcome')
  }

  const groups = fitIsotonicGroups(forecasts, outcomes, undefined)
  const count = forecasts.length
  let events = 0
  for (const outcome of outcomes) {
    events += outcome
  }
  const baseRate = events / count

  let originalTotal = 0
  let calibratedTotal = 0
  let referenceTotal = 0
  for (const group of groups) {
    for (const index of group.indexes) {
      const outcome = valueAt(outcomes, index)
      originalTotal += (group.x - outcome) ** 2
      calibratedTotal += (group.fitted - outcome) ** 2
      referenceTotal += (baseRate - outcome) ** 2
    }
  }
  const score = originalTotal / count
  const calibratedScore = calibratedTotal / count
  const uncertainty = referenceTotal / count

  return {
    points: groups.map(group => ({
      forecast: group.x,
      calibrated: group.fitted,
      count: group.indexes.length,
    })),
    decomposition: {
      score,
      miscalibration: score - calibratedScore,
      discrimination: uncertainty - calibratedScore,
      uncertainty,
    },
  }
}

export type ProportionInterval = { readonly lower: number; readonly upper: number }

/**
 * Wilson score interval for a binomial proportion (Wilson, JASA 22(158), 1927),
 * with z = Φ⁻¹(1 − (1 − confidence)/2), p̂ = successes/trials, n = trials:
 *
 *   centre = (p̂ + z²/2n) / (1 + z²/n)
 *   half-width = z/(1 + z²/n) · √(p̂(1 − p̂)/n + z²/4n²)
 *
 * Unlike the Wald interval it stays inside [0, 1] and keeps near-nominal
 * coverage for small n or extreme p̂ (Newcombe, Stat. Med. 17(8), 1998).
 */
export const wilsonInterval = ({
  successes,
  trials,
  confidence = 0.95,
}: {
  readonly successes: number
  readonly trials: number
  readonly confidence?: number
}): ProportionInterval => {
  assertPositiveInteger(trials, 'trials')
  if (!(Number.isSafeInteger(successes) && successes >= 0 && successes <= trials)) {
    throw new RangeError(
      `successes must be an integer in [0, trials] (received ${String(successes)}).`
    )
  }
  assertOpenUnitInterval(confidence, 'confidence')
  return wilsonBounds(successes / trials, trials, confidence)
}

const wilsonBounds = (
  proportion: number,
  trials: number,
  confidence: number
): ProportionInterval => {
  const z = normalQuantile(1 - (1 - confidence) / 2)
  const zSquaredOverN = (z * z) / trials
  const centre = (proportion + zSquaredOverN / 2) / (1 + zSquaredOverN)
  const halfWidth =
    (z / (1 + zSquaredOverN)) *
    Math.sqrt((proportion * (1 - proportion)) / trials + zSquaredOverN / (4 * trials))
  return { lower: Math.max(0, centre - halfWidth), upper: Math.min(1, centre + halfWidth) }
}

/**
 * Wilson interval of an observed proportion at an effective sample size
 * n_eff ≤ n (the same formula with n replaced by n_eff, which may be
 * fractional), the approach of Korn & Graubard ("Confidence intervals for
 * proportions with small expected number of positive counts estimated from
 * survey data", Survey Methodology 24(2), 1998) for dependent observations.
 * With overlapping horizons, pass the number of non-overlapping resolutions
 * (`effectiveResolutions`): the interval widens by about √(n/n_eff) instead of
 * pretending the overlapping outcomes were independent.
 */
export const effectiveWilsonInterval = ({
  proportion,
  effectiveTrials,
  confidence = 0.95,
}: {
  readonly proportion: number
  readonly effectiveTrials: number
  readonly confidence?: number
}): ProportionInterval => {
  assertProbability(proportion, 'proportion')
  assertPositive(effectiveTrials, 'effectiveTrials')
  assertOpenUnitInterval(confidence, 'confidence')
  return wilsonBounds(proportion, effectiveTrials, confidence)
}

export type ProbabilityBucketCalibration = {
  readonly lower: number
  readonly upper: number
  /** Forecasts that fell in the bucket. */
  readonly count: number
  /** Of those, how many events occurred. */
  readonly events: number
  /** Mean stated probability inside the bucket (null when empty). */
  readonly meanForecast: number | null
  /** events / count (null when empty). */
  readonly realizedFrequency: number | null
  /** Wilson interval for the realised frequency (null when empty). */
  readonly interval: ProportionInterval | null
  /** False while count < minimumCount: the page must say "calibration not yet measurable". */
  readonly measurable: boolean
}

/**
 * Realised frequency of the events whose stated probability falls in the
 * bucket [lower, upper) — closed at 1 when upper = 1 — with its Wilson
 * interval, answering "when Finance-OS says 70 %, how often does it happen?"
 * for the 65–75 % bucket (study 06 §7).
 *
 * `measurable` is false below `minimumCount` outcomes (default 300, the
 * study's threshold). The count assumes independent outcomes: overlapping
 * horizons or correlated assets carry fewer effective observations (ledger
 * EV-13), so thin such data or raise the threshold before reading the flag.
 */
export const probabilityBucketCalibration = ({
  forecasts,
  outcomes,
  lower,
  upper,
  confidence = 0.95,
  minimumCount = 300,
}: {
  readonly forecasts: readonly number[]
  readonly outcomes: readonly BinaryOutcome[]
  readonly lower: number
  readonly upper: number
  readonly confidence?: number
  readonly minimumCount?: number
}): ProbabilityBucketCalibration => {
  assertSameLength(forecasts, outcomes, 'forecasts and outcomes')
  assertProbability(lower, 'lower')
  assertProbability(upper, 'upper')
  if (!(lower < upper)) {
    throw new RangeError('lower must be smaller than upper.')
  }
  assertNonNegative(minimumCount, 'minimumCount')

  let count = 0
  let events = 0
  let forecastTotal = 0
  for (const [index, forecast] of forecasts.entries()) {
    assertProbability(forecast, 'forecast')
    const outcome = valueAt(outcomes, index)
    assertBinaryOutcome(outcome, 'outcome')
    if (forecast >= lower && (forecast < upper || (upper === 1 && forecast === 1))) {
      count += 1
      events += outcome
      forecastTotal += forecast
    }
  }

  const empty = count === 0
  return {
    lower,
    upper,
    count,
    events,
    meanForecast: empty ? null : forecastTotal / count,
    realizedFrequency: empty ? null : events / count,
    interval: empty ? null : wilsonInterval({ successes: events, trials: count, confidence }),
    measurable: count >= minimumCount,
  }
}
