/**
 * Seeded stationary bootstrap for dependent series (study 06 §8: luck vs
 * skill, residual attribution intervals).
 *
 * Stationary bootstrap (Politis & Romano, "The Stationary Bootstrap", JASA
 * 89(428), 1994): a resample is a concatenation of blocks of the original
 * series, wrapped circularly, with uniformly random starts and geometric
 * lengths of mean L. Blocks preserve short-range dependence (autocorrelated
 * returns, overlapping horizons) that the i.i.d. bootstrap destroys; L = 1 is
 * the i.i.d. bootstrap. Choose L of the order of the dependence length (a
 * common rule of thumb is n^(1/3); Politis & White, Econometric Rev. 23(1),
 * 2004, give a data-driven choice not implemented here).
 */
import {
  assertFinite,
  assertNonEmpty,
  assertOpenUnitInterval,
  assertPositiveInteger,
  sortedQuantile,
  valueAt,
} from './internal'
import { createPrng, type Prng } from './prng'

export type StationaryBootstrapOptions = {
  /** PRNG seed: identical seeds give identical resamples. */
  readonly seed: number
  /** Number of resampled series. */
  readonly replications: number
  /** Expected block length L ≥ 1 (each step starts a new block with probability 1/L). */
  readonly meanBlockLength: number
}

const assertBootstrapInputs = (
  series: readonly number[],
  replications: number,
  meanBlockLength: number
) => {
  assertNonEmpty(series, 'series')
  for (const value of series) {
    assertFinite(value, 'series value')
  }
  assertPositiveInteger(replications, 'replications')
  if (!(Number.isFinite(meanBlockLength) && meanBlockLength >= 1)) {
    throw new RangeError(`meanBlockLength must be >= 1 (received ${String(meanBlockLength)}).`)
  }
}

const drawResample = (
  series: readonly number[],
  prng: Prng,
  restartProbability: number
): number[] => {
  const length = series.length
  let position = prng.integer(length)
  const sample = [valueAt(series, position)]
  while (sample.length < length) {
    position = prng.uniform() < restartProbability ? prng.integer(length) : (position + 1) % length
    sample.push(valueAt(series, position))
  }
  return sample
}

/** Resampled series of the same length as `series`, one per replication. */
export const stationaryBootstrap = (
  series: readonly number[],
  { seed, replications, meanBlockLength }: StationaryBootstrapOptions
): number[][] => {
  assertBootstrapInputs(series, replications, meanBlockLength)
  const prng = createPrng(seed)
  return Array.from({ length: replications }, () => drawResample(series, prng, 1 / meanBlockLength))
}

export type BootstrapInterval = {
  /** The statistic on the original series. */
  readonly estimate: number
  readonly lower: number
  readonly upper: number
}

/**
 * Percentile bootstrap confidence interval (Efron & Tibshirani, "An
 * Introduction to the Bootstrap", 1993, ch. 13) of `statistic`, from the
 * stationary-bootstrap resamples drawn with the same seed as
 * `stationaryBootstrap`: [Q(β), Q(1 − β)] of the replicated statistic with
 * β = (1 − confidence)/2 and Q the linearly interpolated sample quantile.
 *
 * Percentile intervals assume the replicate distribution is roughly unbiased
 * and symmetric around the estimate; they under-cover for small samples and
 * heavily skewed statistics (BCa is not implemented).
 */
export const bootstrapPercentileInterval = ({
  series,
  statistic,
  seed,
  replications = 1000,
  meanBlockLength,
  confidence = 0.95,
}: {
  readonly series: readonly number[]
  readonly statistic: (sample: readonly number[]) => number
  readonly seed: number
  readonly replications?: number
  readonly meanBlockLength: number
  readonly confidence?: number
}): BootstrapInterval => {
  assertBootstrapInputs(series, replications, meanBlockLength)
  assertOpenUnitInterval(confidence, 'confidence')
  const estimate = statistic(series)
  assertFinite(estimate, 'statistic')
  const prng = createPrng(seed)
  const replicates = Array.from({ length: replications }, () => {
    const value = statistic(drawResample(series, prng, 1 / meanBlockLength))
    assertFinite(value, 'bootstrap statistic')
    return value
  })
  replicates.sort((left, right) => left - right)
  const tail = (1 - confidence) / 2
  return {
    estimate,
    lower: sortedQuantile(replicates, tail),
    upper: sortedQuantile(replicates, 1 - tail),
  }
}
