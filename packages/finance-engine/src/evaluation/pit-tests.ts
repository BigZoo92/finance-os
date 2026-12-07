/**
 * Formal uniformity tests for probability integral transforms (ledger FC-17;
 * study 06 §7), complementing the PIT histogram of `calibration.ts`.
 *
 * A calibrated forecaster's PITs are uniform on [0, 1] (Dawid 1984; Diebold,
 * Gunther & Tay, "Evaluating density forecasts with applications to financial
 * risk management", Int. Econ. Rev. 39(4), 1998). For one-step forecasts they
 * are also independent; for h-step forecasts issued every period they are
 * not (consecutive outcomes share h − 1 periods), and a test that assumes
 * independence rejects calibrated forecasters far too often. Hence:
 * - a Kolmogorov–Smirnov distance whose null distribution comes from a block
 *   bootstrap, not from the i.i.d. Kolmogorov law;
 * - the Berkowitz likelihood-ratio test, read on a non-overlapping subsample.
 */
import { stationaryBootstrapIndexes } from './bootstrap'
import {
  assertNonEmpty,
  assertOpenUnitInterval,
  assertPositiveInteger,
  assertProbability,
  valueAt,
} from './internal'
import { normalQuantile } from './normal'
import { chiSquareSurvival } from './special-functions'

export type PitUniformityTest = {
  /** D = sup |F̂_n(u) − u| (over the forecast levels when they were given). */
  readonly statistic: number
  /** Block-bootstrap p-value (1 + #{D*_b ≥ D}) / (B + 1). */
  readonly pValue: number
  readonly observations: number
  readonly replications: number
  readonly meanBlockLength: number
}

const assertLevels = (levels: readonly number[]) => {
  assertNonEmpty(levels, 'levels')
  for (const [index, level] of levels.entries()) {
    assertOpenUnitInterval(level, 'level')
    if (index > 0 && level <= valueAt(levels, index - 1)) {
      throw new RangeError('levels must be strictly increasing.')
    }
  }
}

/**
 * Groups the observations by the evaluation points of the empirical CDF:
 * returns, per observation, the index of the first point p_j with value ≤ p_j
 * (points.length when above every point), so that
 * #{u ≤ p_j} = Σ_{g ≤ j} count(g).
 */
const groupByPoint = (values: readonly number[], points: readonly number[]): number[] =>
  values.map(value => {
    let low = 0
    let high = points.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (valueAt(points, middle) >= value) {
        high = middle
      } else {
        low = middle + 1
      }
    }
    return low
  })

/**
 * Kolmogorov–Smirnov distance of PIT values from the uniform distribution
 * (Kolmogorov, G. Ist. Ital. Attuari 4, 1933; Smirnov, Ann. Math. Stat. 19(2),
 * 1948), with a p-value that respects serial dependence.
 *
 * Statistic: D = sup_u |F̂_n(u) − u|, from the order statistics as
 * max_i max(i/n − u_(i), u_(i) − (i − 1)/n). With `levels`, D = max_k |F̂_n(τ_k) −
 * τ_k| over the forecast's quantile levels instead: PITs from
 * `pitFromQuantiles` are exact only at the knots (between them the CDF is
 * interpolated, beyond the extreme levels the PIT is a point mass), so a
 * calibrated forecaster with coarse levels fails the full-range test; pass
 * the levels for such PITs.
 *
 * p-value: the empirical process √n(F̂_n − F) of a dependent stationary series
 * is approximated by the block-bootstrap process √n(F̂*_n − F̂_n) (Bühlmann,
 * "Blockwise bootstrapped empirical process for stationary sequences", Ann.
 * Stat. 22(2), 1994; Naik-Nimbalkar & Rajarshi, Ann. Stat. 22(2), 1994; here
 * with the stationary bootstrap of Politis & Romano 1994). Under H0, F is
 * uniform, so D is compared with D*_b = sup |F̂*_b − F̂_n| at the same points,
 * and p = (1 + #{D*_b ≥ D}) / (B + 1) (Davison & Hinkley, "Bootstrap Methods
 * and their Application", 1997, eq. 4.11). Use a mean block length of at
 * least a few horizons for overlapping h-step forecasts; L = 1 is the i.i.d.
 * bootstrap. `pitValues` must be in issue order.
 *
 * The block bootstrap is only asymptotically exact and is liberal when there
 * are few effective observations. Seeded simulations of calibrated h-step
 * forecasts at a nominal 5 %: 12–15 % rejections for n = 500, h = 10 (50
 * effective observations, L = 10…40), 6.5–8.5 % for 200 effective
 * observations; the i.i.d. bootstrap rejects 64 % at n = 500, h = 10. Read the
 * p-value together with `effectiveResolutions`.
 */
export const pitUniformityTest = ({
  pitValues,
  levels,
  seed,
  replications = 999,
  meanBlockLength,
}: {
  readonly pitValues: readonly number[]
  readonly levels?: readonly number[]
  readonly seed: number
  readonly replications?: number
  readonly meanBlockLength: number
}): PitUniformityTest => {
  assertNonEmpty(pitValues, 'pitValues')
  for (const value of pitValues) {
    assertProbability(value, 'PIT value')
  }
  if (levels !== undefined) {
    assertLevels(levels)
  }
  const observations = pitValues.length
  const points = levels ?? [...new Set(pitValues)].sort((left, right) => left - right)
  const groups = groupByPoint(pitValues, points)
  const cumulative = (counts: readonly number[]) => {
    let running = 0
    return points.map((_, index) => {
      running += valueAt(counts, index)
      return running
    })
  }
  const sampleCounts = Array.from({ length: points.length + 1 }, () => 0)
  for (const group of groups) {
    sampleCounts[group] = valueAt(sampleCounts, group) + 1
  }
  const sampleCumulative = cumulative(sampleCounts)

  let statistic = 0
  if (levels === undefined) {
    const sorted = pitValues.toSorted((left, right) => left - right)
    for (const [index, value] of sorted.entries()) {
      statistic = Math.max(
        statistic,
        (index + 1) / observations - value,
        value - index / observations
      )
    }
  } else {
    for (const [index, level] of levels.entries()) {
      statistic = Math.max(
        statistic,
        Math.abs(valueAt(sampleCumulative, index) / observations - level)
      )
    }
  }

  let exceedances = 0
  const resampleCounts = Array.from({ length: points.length + 1 }, () => 0)
  for (const indexes of stationaryBootstrapIndexes(observations, {
    seed,
    replications,
    meanBlockLength,
  })) {
    resampleCounts.fill(0)
    for (const index of indexes) {
      const group = valueAt(groups, index)
      resampleCounts[group] = valueAt(resampleCounts, group) + 1
    }
    const resampleCumulative = cumulative(resampleCounts)
    let distance = 0
    for (const [index, count] of resampleCumulative.entries()) {
      distance = Math.max(distance, Math.abs(count - valueAt(sampleCumulative, index)))
    }
    // Integer counts: compare n·D* with n·D without rounding the division.
    if (distance >= statistic * observations - 1e-9) {
      exceedances += 1
    }
  }
  return {
    statistic,
    pValue: (1 + exceedances) / (replications + 1),
    observations,
    replications,
    meanBlockLength,
  }
}

export type BerkowitzTest = {
  /** LR = −2[ℓ(0, 1, 0) − ℓ(ĉ, σ̂², ρ̂)], χ²(3) under H0 (standard normal, independent). */
  readonly statistic: number
  readonly pValue: number
  /** LR_ind = −2[ℓ(ĉ, σ̃², 0) − ℓ(ĉ, σ̂², ρ̂)], χ²(1) under independence. */
  readonly independenceStatistic: number
  readonly independencePValue: number
  /** ĉ, ρ̂, σ̂² of z_t = c + ρ z_{t−1} + ε_t, ε_t ~ N(0, σ²), fitted by conditional maximum likelihood. */
  readonly intercept: number
  readonly autocorrelation: number
  readonly innovationVariance: number
  /** PITs used after thinning to every h-th one. */
  readonly observations: number
}

/**
 * Berkowitz likelihood-ratio test (Berkowitz, "Testing density forecasts, with
 * applications to risk management", JBES 19(4), 2001). With z_t = Φ⁻¹(u_t), a
 * calibrated one-step forecaster has z_t i.i.d. N(0, 1); the test fits the
 * AR(1) alternative
 *
 *   z_t = c + ρ z_{t−1} + ε_t,   ε_t ~ N(0, σ²)
 *
 * and compares it with c = 0, ρ = 0, σ² = 1 (3 restrictions; LR ~ χ²(3)), and
 * with ρ = 0 alone (LR_ind ~ χ²(1)). The likelihood here conditions on the
 * first observation (n = m − 1 pairs), so the fit is ordinary least squares:
 *
 *   σ̂² = RSS/n,   LR = Σ z_t² − n·ln σ̂² − n,   LR_ind = n·ln(σ̃²/σ̂²)
 *
 * with σ̃² the variance of z_2 … z_m around their mean. Berkowitz maximised the
 * exact likelihood; both are asymptotically equivalent.
 *
 * For h-step forecasts issued every period, the PITs are MA(h − 1) even under
 * calibration and the independence restriction fails; `horizon` h keeps every
 * h-th PIT (indexes 0, h, 2h, …), which restores independence at the price of
 * the sample. PITs must lie in (0, 1) (Φ⁻¹ is infinite at 0 and 1; values
 * from `pitFromQuantiles` always do). Returns null when fewer than four PITs
 * remain (two pairs fit the line exactly) or a fitted variance is zero.
 */
export const berkowitzTest = ({
  pitValues,
  horizon = 1,
}: {
  readonly pitValues: readonly number[]
  readonly horizon?: number
}): BerkowitzTest | null => {
  assertPositiveInteger(horizon, 'horizon')
  for (const value of pitValues) {
    assertOpenUnitInterval(value, 'PIT value')
  }
  const normalScores = pitValues
    .filter((_, index) => index % horizon === 0)
    .map(value => normalQuantile(value))
  if (normalScores.length < 4) {
    return null
  }
  const previous = normalScores.slice(0, -1)
  const current = normalScores.slice(1)
  const pairs = current.length
  const meanPrevious = previous.reduce((total, value) => total + value, 0) / pairs
  const meanCurrent = current.reduce((total, value) => total + value, 0) / pairs
  let sxx = 0
  let sxy = 0
  let syy = 0
  let sumSquares = 0
  for (const [index, value] of current.entries()) {
    const dx = valueAt(previous, index) - meanPrevious
    const dy = value - meanCurrent
    sxx += dx * dx
    sxy += dx * dy
    syy += dy * dy
    sumSquares += value * value
  }
  if (!(sxx > 0 && syy > 0)) {
    return null
  }
  const autocorrelation = sxy / sxx
  const residualSumOfSquares = syy - autocorrelation * sxy
  const innovationVariance = residualSumOfSquares / pairs
  if (!(innovationVariance > 0)) {
    return null
  }
  const restrictedVariance = syy / pairs
  const statistic = sumSquares - pairs * Math.log(innovationVariance) - pairs
  const independenceStatistic = pairs * Math.log(restrictedVariance / innovationVariance)
  return {
    statistic,
    pValue: chiSquareSurvival(Math.max(0, statistic), 3),
    independenceStatistic,
    independencePValue: chiSquareSurvival(Math.max(0, independenceStatistic), 1),
    intercept: meanCurrent - autocorrelation * meanPrevious,
    autocorrelation,
    innovationVariance,
    observations: normalScores.length,
  }
}
