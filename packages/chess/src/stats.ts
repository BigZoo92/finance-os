/**
 * Small, dependency-free statistics for the Research Lab and Mind Lab.
 * Every helper returns `null` instead of a number when the sample cannot support it.
 */

export const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length

export const variance = (values: readonly number[]): number | null => {
  if (values.length < 2) return null
  const m = mean(values) ?? 0
  return values.reduce((sum, value) => sum + (value - m) ** 2, 0) / (values.length - 1)
}

export const stdDev = (values: readonly number[]): number | null => {
  const v = variance(values)
  return v === null ? null : Math.sqrt(v)
}

export const median = (values: readonly number[]): number | null => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? null)
}

/** Standard normal CDF (Abramowitz-Stegun 7.1.26, |error| < 1.5e-7). */
export const normalCdf = (z: number): number => {
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2)
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))))
  const erf = 1 - poly * Math.exp(-(z * z) / 2)
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2
}

export interface Interval {
  readonly low: number
  readonly high: number
}

/** 95 % normal-approximation interval for a mean (n ≥ 2). */
export const meanInterval = (values: readonly number[]): Interval | null => {
  const m = mean(values)
  const s = stdDev(values)
  if (m === null || s === null) return null
  const half = (1.96 * s) / Math.sqrt(values.length)
  return { low: m - half, high: m + half }
}

/** Wilson 95 % interval for a proportion. */
export const wilsonInterval = (successes: number, n: number): Interval | null => {
  if (n === 0) return null
  const z = 1.96
  const p = successes / n
  const denominator = 1 + (z * z) / n
  const centre = (p + (z * z) / (2 * n)) / denominator
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator
  return { low: centre - half, high: centre + half }
}

export interface Comparison {
  readonly nA: number
  readonly nB: number
  readonly meanA: number
  readonly meanB: number
  /** meanA - meanB */
  readonly difference: number
  /** Hedges' g (bias-corrected standardized difference). */
  readonly effectSize: number
  readonly interval: Interval
  /** Two-sided p-value of Welch's test with a normal approximation. */
  readonly pValue: number
}

/** Welch comparison of two independent samples; `null` below 2 values per group. */
export const compareMeans = (a: readonly number[], b: readonly number[]): Comparison | null => {
  const meanA = mean(a)
  const meanB = mean(b)
  const varA = variance(a)
  const varB = variance(b)
  if (meanA === null || meanB === null || varA === null || varB === null) return null
  const se = Math.sqrt(varA / a.length + varB / b.length)
  const difference = meanA - meanB
  const pooled = Math.sqrt(
    ((a.length - 1) * varA + (b.length - 1) * varB) / (a.length + b.length - 2)
  )
  const correction = 1 - 3 / (4 * (a.length + b.length) - 9)
  const effectSize = pooled === 0 ? 0 : (difference / pooled) * correction
  const z = se === 0 ? 0 : difference / se
  return {
    nA: a.length,
    nB: b.length,
    meanA,
    meanB,
    difference,
    effectSize,
    interval: { low: difference - 1.96 * se, high: difference + 1.96 * se },
    pValue: se === 0 ? 1 : 2 * (1 - normalCdf(Math.abs(z))),
  }
}

/** Benjamini-Hochberg adjusted p-values (same order as the input). */
export const benjaminiHochberg = (pValues: readonly number[]): number[] => {
  const n = pValues.length
  const order = pValues.map((p, index) => ({ p, index })).sort((x, y) => x.p - y.p)
  const adjusted = Array.from({ length: n }, () => 1)
  let running = 1
  for (let rank = n; rank >= 1; rank -= 1) {
    const item = order[rank - 1]
    if (!item) continue
    running = Math.min(running, (item.p * n) / rank)
    adjusted[item.index] = Math.min(1, running)
  }
  return adjusted
}

/** Pearson correlation; `null` when undefined. */
export const correlation = (xs: readonly number[], ys: readonly number[]): number | null => {
  if (xs.length !== ys.length || xs.length < 3) return null
  const mx = mean(xs) ?? 0
  const my = mean(ys) ?? 0
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < xs.length; i += 1) {
    const dx = (xs[i] ?? 0) - mx
    const dy = (ys[i] ?? 0) - my
    sxy += dx * dy
    sxx += dx * dx
    syy += dy * dy
  }
  return sxx === 0 || syy === 0 ? null : sxy / Math.sqrt(sxx * syy)
}

/** Deterministic PRNG (mulberry32) for reproducible resampling. */
export const seededRandom = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Cluster bootstrap 95 % interval of a mean: resamples whole clusters (for example
 * sessions) because moves and games inside one session are not independent.
 */
export const clusterBootstrapMean = (
  clusters: readonly (readonly number[])[],
  iterations = 400,
  seed = 7
): Interval | null => {
  const usable = clusters.filter(cluster => cluster.length > 0)
  if (usable.length < 3) return null
  const random = seededRandom(seed)
  const estimates: number[] = []
  for (let i = 0; i < iterations; i += 1) {
    let sum = 0
    let count = 0
    for (let j = 0; j < usable.length; j += 1) {
      const cluster = usable[Math.floor(random() * usable.length)] ?? []
      for (const value of cluster) {
        sum += value
        count += 1
      }
    }
    if (count > 0) estimates.push(sum / count)
  }
  estimates.sort((a, b) => a - b)
  return {
    low: estimates[Math.floor(iterations * 0.025)] ?? 0,
    high: estimates[Math.min(estimates.length - 1, Math.floor(iterations * 0.975))] ?? 0,
  }
}
