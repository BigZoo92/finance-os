import { RETURN_QUANTILE_LEVELS, type ReturnDistribution } from './types'

/**
 * Return distributions as quantile functions. The stored quantile grid is
 * interpolated linearly; beyond the extreme levels the last slope is
 * extended, and a simple return is never below −1 (total loss).
 */

const LEVELS: readonly number[] = RETURN_QUANTILE_LEVELS
/** Fine grid used to integrate a quantile function (moments, tail means). */
const GRID_SIZE = 2000

/** Hyndman–Fan type 7 quantile of an ascending sample. */
const sortedQuantile = (sorted: Float64Array, probability: number) => {
  const position = (sorted.length - 1) * probability
  const lower = Math.floor(position)
  const upper = Math.min(lower + 1, sorted.length - 1)
  const weight = position - lower
  return (sorted[lower] as number) * (1 - weight) + (sorted[upper] as number) * weight
}

const finalize = (
  levels: readonly number[],
  quantiles: readonly number[],
  riskFree: number,
  exact?: { mean: number; stdev: number; probPositive: number; es: number; probExcess: number }
): ReturnDistribution => {
  const base = { levels: [...levels], quantiles: [...quantiles], riskFree }
  if (exact) {
    return {
      ...base,
      mean: exact.mean,
      stdev: exact.stdev,
      probPositive: exact.probPositive,
      expectedShortfall95: exact.es,
      meanExcess: exact.mean - riskFree,
      probExcessPositive: exact.probExcess,
    }
  }
  const draft = {
    ...base,
    mean: 0,
    stdev: 0,
    probPositive: 0,
    expectedShortfall95: 0,
    meanExcess: 0,
    probExcessPositive: 0,
  }
  let sum = 0
  let sumSquares = 0
  let tail = 0
  let tailCount = 0
  for (let index = 0; index < GRID_SIZE; index += 1) {
    const p = (index + 0.5) / GRID_SIZE
    const value = quantileAt(draft, p)
    sum += value
    sumSquares += value * value
    if (p < 0.05) {
      tail += value
      tailCount += 1
    }
  }
  const mean = sum / GRID_SIZE
  return {
    ...base,
    mean,
    stdev: Math.sqrt(Math.max(0, sumSquares / GRID_SIZE - mean * mean)),
    probPositive: 1 - cdfAt(draft, 0),
    expectedShortfall95: tail / tailCount,
    meanExcess: mean - riskFree,
    probExcessPositive: 1 - cdfAt(draft, riskFree),
  }
}

/** Summarises Monte Carlo or bootstrap draws of the horizon return. */
export const distributionFromSamples = (
  samples: Float64Array,
  riskFree: number
): ReturnDistribution => {
  if (samples.length < 20) throw new RangeError('at least 20 samples are needed')
  const sorted = Float64Array.from(samples).sort()
  let sum = 0
  let positives = 0
  let excess = 0
  for (const value of sorted) {
    if (!Number.isFinite(value)) throw new RangeError('non-finite sample')
    sum += value
    if (value > 0) positives += 1
    if (value > riskFree) excess += 1
  }
  const mean = sum / sorted.length
  let squares = 0
  for (const value of sorted) squares += (value - mean) ** 2
  const tailCount = Math.max(1, Math.floor(sorted.length * 0.05))
  let tail = 0
  for (let index = 0; index < tailCount; index += 1) tail += sorted[index] as number
  return finalize(
    LEVELS,
    LEVELS.map(level => Math.max(-1, sortedQuantile(sorted, level))),
    riskFree,
    {
      mean,
      stdev: Math.sqrt(squares / (sorted.length - 1)),
      probPositive: positives / sorted.length,
      es: tail / tailCount,
      probExcess: excess / sorted.length,
    }
  )
}

/** Inverse CDF: piecewise linear on the grid, last slope extended in the tails. */
export const quantileAt = (
  distribution: Pick<ReturnDistribution, 'levels' | 'quantiles'>,
  probability: number
) => {
  const { levels, quantiles } = distribution
  const count = levels.length
  if (count < 2) throw new RangeError('a distribution needs at least two levels')
  let index = 1
  if (probability <= (levels[0] as number)) index = 1
  else if (probability >= (levels[count - 1] as number)) index = count - 1
  else while ((levels[index] as number) < probability) index += 1
  const p0 = levels[index - 1] as number
  const p1 = levels[index] as number
  const q0 = quantiles[index - 1] as number
  const q1 = quantiles[index] as number
  const value = q0 + ((q1 - q0) * (probability - p0)) / (p1 - p0)
  return Math.max(-1, value)
}

/** CDF at `x`, inverting the quantile function (0 and 1 beyond the extended tails). */
export const cdfAt = (
  distribution: Pick<ReturnDistribution, 'levels' | 'quantiles'>,
  x: number
) => {
  let low = 0
  let high = 1
  if (quantileAt(distribution, 1e-9) >= x) return 0
  if (quantileAt(distribution, 1 - 1e-9) < x) return 1
  for (let iteration = 0; iteration < 60; iteration += 1) {
    const mid = (low + high) / 2
    if (quantileAt(distribution, mid) < x) low = mid
    else high = mid
  }
  return (low + high) / 2
}

/**
 * Weighted quantile averaging (Vincentisation): the combined quantile at each
 * level is the weighted mean of the members' quantiles. Sharper than a linear
 * opinion pool, and its mean is the weighted mean of the members' means.
 */
export const averageQuantiles = (
  members: ReadonlyArray<{ distribution: ReturnDistribution; weight: number }>
): ReturnDistribution => {
  if (members.length === 0) throw new RangeError('no member to average')
  const total = members.reduce((sum, member) => sum + member.weight, 0)
  if (!(total > 0)) throw new RangeError('weights must sum to a positive number')
  const first = members[0]?.distribution as ReturnDistribution
  for (const member of members) {
    if (member.distribution.levels.join() !== first.levels.join()) {
      throw new RangeError('members must share the quantile grid')
    }
  }
  const quantiles = first.levels.map((_, index) =>
    members.reduce(
      (sum, member) =>
        sum + ((member.distribution.quantiles[index] as number) * member.weight) / total,
      0
    )
  )
  const riskFree = members.reduce(
    (sum, member) => sum + (member.distribution.riskFree * member.weight) / total,
    0
  )
  return finalize(first.levels, quantiles, riskFree)
}

/** Draws `count` horizon returns by inverse transform from `uniforms` in (0, 1). */
export const sampleFromDistribution = (
  distribution: Pick<ReturnDistribution, 'levels' | 'quantiles'>,
  uniforms: ArrayLike<number>
) =>
  Float64Array.from({ length: uniforms.length }, (_, index) =>
    quantileAt(distribution, uniforms[index] as number)
  )
