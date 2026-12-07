/**
 * Statistical primitives used by every RIFT//OS analysis. Plain deterministic
 * functions; formulas are documented inline so the UI can cite them.
 */

export const Z95 = 1.959963984540054

export type Interval = { low: number; high: number }

export type SampleStatus = 'ok' | 'insufficient-sample'

/** Default minimum sample sizes. Below them a result is reported as `insufficient-sample`. */
export const MIN_N = {
  /** Win rate of one group (champion, matchup, build). */
  rate: 20,
  /** Each side of a two-group comparison (pattern, patch pre/post). */
  comparison: 15,
  /** Distribution summary (twin outcomes, percentiles). */
  distribution: 30,
  /** Personal dimension score (Player DNA). */
  personal: 10,
} as const

export const sampleStatus = (n: number, minN: number): SampleStatus =>
  n >= minN ? 'ok' : 'insufficient-sample'

export const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

export const mean = (values: readonly number[]) =>
  values.length === 0 ? Number.NaN : sum(values) / values.length

/** Sample variance (n - 1). */
export const variance = (values: readonly number[]) => {
  if (values.length < 2) return 0
  const average = mean(values)
  return sum(values.map(value => (value - average) ** 2)) / (values.length - 1)
}

export const standardDeviation = (values: readonly number[]) => Math.sqrt(variance(values))

/** Quantile with linear interpolation between order statistics (Hyndman and Fan type 7). */
export const quantile = (values: readonly number[], probability: number) => {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((left, right) => left - right)
  const position = (sorted.length - 1) * probability
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  const lowerValue = sorted[lower] ?? Number.NaN
  const upperValue = sorted[upper] ?? Number.NaN
  return lowerValue + (upperValue - lowerValue) * (position - lower)
}

export const median = (values: readonly number[]) => quantile(values, 0.5)

/** Share of reference values strictly below `value`, plus half of the ties (mid-rank). */
export const percentileRank = (reference: readonly number[], value: number) => {
  if (reference.length === 0) return Number.NaN
  let below = 0
  let ties = 0
  for (const item of reference) {
    if (item < value) below += 1
    else if (item === value) ties += 1
  }
  return (below + ties / 2) / reference.length
}

/** Wilson score interval for a binomial proportion (95 % by default). */
export const wilsonInterval = (successes: number, n: number, z = Z95): Interval => {
  if (n === 0) return { low: 0, high: 1 }
  const p = successes / n
  const z2 = z * z
  const denominator = 1 + z2 / n
  const centre = (p + z2 / (2 * n)) / denominator
  const margin = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denominator
  return { low: Math.max(0, centre - margin), high: Math.min(1, centre + margin) }
}

/**
 * Beta-binomial shrinkage: prior Beta(priorMean * strength, (1 - priorMean) * strength).
 * Interval uses the normal approximation of the Beta posterior, clamped to [0, 1].
 */
export const betaPosterior = (
  successes: number,
  n: number,
  priorMean: number,
  priorStrength: number
) => {
  const alpha = priorMean * priorStrength + successes
  const beta = (1 - priorMean) * priorStrength + (n - successes)
  const posteriorMean = alpha / (alpha + beta)
  const sd = Math.sqrt((alpha * beta) / ((alpha + beta) ** 2 * (alpha + beta + 1)))
  return {
    mean: posteriorMean,
    low: Math.max(0, posteriorMean - Z95 * sd),
    high: Math.min(1, posteriorMean + Z95 * sd),
  }
}

/** Standard normal CDF (Abramowitz and Stegun 26.2.17, absolute error < 7.5e-8). */
export const normalCdf = (x: number) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(x))
  const density = Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI)
  const tail =
    density *
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return x >= 0 ? 1 - tail : tail
}

export const twoSidedPValue = (z: number) => 2 * (1 - normalCdf(Math.abs(z)))

/** Cohen's h effect size between two proportions. */
export const cohenH = (p1: number, p2: number) =>
  2 * Math.asin(Math.sqrt(p1)) - 2 * Math.asin(Math.sqrt(p2))

export type ProportionComparison = {
  /** p1 - p2 */
  difference: number
  interval: Interval
  pValue: number
  effectSize: number
  n1: number
  n2: number
  p1: number
  p2: number
  status: SampleStatus
}

/**
 * Two-proportion comparison: pooled z test for the p-value, unpooled Wald interval
 * for the difference, Cohen's h for the effect size.
 */
export const compareProportions = (
  successes1: number,
  n1: number,
  successes2: number,
  n2: number,
  minN: number = MIN_N.comparison
): ProportionComparison => {
  const p1 = n1 > 0 ? successes1 / n1 : Number.NaN
  const p2 = n2 > 0 ? successes2 / n2 : Number.NaN
  const status: SampleStatus = n1 >= minN && n2 >= minN ? 'ok' : 'insufficient-sample'
  if (n1 === 0 || n2 === 0) {
    return {
      difference: Number.NaN,
      interval: { low: Number.NaN, high: Number.NaN },
      pValue: 1,
      effectSize: Number.NaN,
      n1,
      n2,
      p1,
      p2,
      status: 'insufficient-sample',
    }
  }
  const pooled = (successes1 + successes2) / (n1 + n2)
  const pooledSe = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2))
  const z = pooledSe === 0 ? 0 : (p1 - p2) / pooledSe
  const se = Math.sqrt((p1 * (1 - p1)) / n1 + (p2 * (1 - p2)) / n2)
  const difference = p1 - p2
  return {
    difference,
    interval: { low: difference - Z95 * se, high: difference + Z95 * se },
    pValue: twoSidedPValue(z),
    effectSize: cohenH(p1, p2),
    n1,
    n2,
    p1,
    p2,
    status,
  }
}

export type MeanComparison = {
  /** mean1 - mean2 */
  difference: number
  interval: Interval
  pValue: number
  /** Cohen's d with the pooled standard deviation. */
  effectSize: number
  n1: number
  n2: number
  mean1: number
  mean2: number
  status: SampleStatus
}

/** Welch-style difference of means with a normal approximation (n >= 15 per side). */
export const compareMeans = (
  sample1: readonly number[],
  sample2: readonly number[],
  minN: number = MIN_N.comparison
): MeanComparison => {
  const n1 = sample1.length
  const n2 = sample2.length
  const mean1 = mean(sample1)
  const mean2 = mean(sample2)
  const v1 = variance(sample1)
  const v2 = variance(sample2)
  const se = Math.sqrt(v1 / Math.max(n1, 1) + v2 / Math.max(n2, 1))
  const difference = mean1 - mean2
  const pooledSd = Math.sqrt(
    ((n1 - 1) * v1 + (n2 - 1) * v2) / Math.max(n1 + n2 - 2, 1)
  )
  return {
    difference,
    interval: { low: difference - Z95 * se, high: difference + Z95 * se },
    pValue: se === 0 ? 1 : twoSidedPValue(difference / se),
    effectSize: pooledSd === 0 ? 0 : difference / pooledSd,
    n1,
    n2,
    mean1,
    mean2,
    status: n1 >= minN && n2 >= minN ? 'ok' : 'insufficient-sample',
  }
}

/**
 * Benjamini-Hochberg adjusted p-values (q-values), in the input order. Controls the
 * false discovery rate across a family of tests.
 */
export const benjaminiHochberg = (pValues: readonly number[]): number[] => {
  const m = pValues.length
  const order = pValues.map((p, index) => ({ p, index })).sort((left, right) => left.p - right.p)
  const adjusted = new Array<number>(m).fill(1)
  let running = 1
  for (let rank = m; rank >= 1; rank -= 1) {
    const entry = order[rank - 1]
    if (!entry) continue
    running = Math.min(running, (entry.p * m) / rank)
    adjusted[entry.index] = Math.min(1, running)
  }
  return adjusted
}

/** Shannon entropy in bits of a count distribution. */
export const entropyBits = (counts: readonly number[]) => {
  const total = sum(counts)
  if (total === 0) return 0
  return -sum(
    counts.filter(count => count > 0).map(count => (count / total) * Math.log2(count / total))
  )
}

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

export const round = (value: number, digits = 3) => {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/** Confidence label from an interval width on a 0..1 scale. */
export type Confidence = 'low' | 'medium' | 'high'

export const confidenceFromWidth = (width: number): Confidence =>
  width > 0.3 ? 'low' : width > 0.15 ? 'medium' : 'high'
