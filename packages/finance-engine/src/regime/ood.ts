/**
 * Out-of-distribution score of a feature vector, and the Ledoit–Wolf
 * shrinkage covariance it relies on (exported for reuse by the decision
 * engine's return covariances).
 *
 * Ledoit & Wolf, "A well-conditioned estimator for large-dimensional
 * covariance matrices", J. Multivariate Analysis 88(2), 2004 (lemma 3.2,
 * theorem 3.1). With centred rows x_k (k = 1..n) of dimension p, the sample
 * covariance S = (1/n) Σ_k x_k x_kᵀ and the normalised Frobenius product
 * ⟨A, B⟩ = tr(A Bᵀ)/p:
 *
 *   m  = ⟨S, I⟩ = tr(S)/p
 *   d² = ‖S − mI‖²
 *   b̄² = (1/n²) Σ_k ‖x_k x_kᵀ − S‖²  = (Σ_k ‖x_k‖⁴/n − ‖S‖²_F) / (n p)
 *   b² = min(b̄², d²),   δ = b²/d²
 *   Σ* = δ m I + (1 − δ) S
 *
 * (δ = 0 when b² = 0, as scikit-learn's `ledoit_wolf_shrinkage`.) The closed
 * form of b̄² avoids the O(n p²) sum and is algebraically identical.
 */

export type LedoitWolfEstimate = {
  readonly mean: readonly number[]
  /** Sample covariance with divisor n (the paper's S). */
  readonly sample: ReadonlyArray<readonly number[]>
  /** Shrunk covariance Σ* = δ m I + (1 − δ) S. */
  readonly covariance: ReadonlyArray<readonly number[]>
  /** Shrinkage intensity δ ∈ [0, 1]. */
  readonly shrinkage: number
  /** m = tr(S)/p, the scale of the identity target. */
  readonly target: number
}

export type OutOfDistributionScore = {
  /** Squared Mahalanobis distance of the latest vector to the history. */
  readonly distance: number
  /** Share of historical vectors with a strictly smaller distance. */
  readonly percentile: number
  readonly isOutOfDistribution: boolean
  readonly shrinkage: number
  readonly observations: number
  /** Features used (history-constant features are dropped). */
  readonly dimension: number
}

type Rows = ReadonlyArray<ArrayLike<number>>

const flattenRows = (rows: Rows): { x: Float64Array; n: number; p: number } => {
  const n = rows.length
  const p = rows[0]?.length ?? 0
  if (n < 2 || p < 1)
    throw new RangeError(
      `at least 2 observations of dimension >= 1 are needed (received ${n}×${p}).`
    )
  const x = new Float64Array(n * p)
  for (let k = 0; k < n; k += 1) {
    const row = rows[k] as ArrayLike<number>
    if (row.length !== p) throw new RangeError(`row ${k} has ${row.length} values, expected ${p}.`)
    for (let j = 0; j < p; j += 1) {
      const value = row[j] as number
      if (!Number.isFinite(value))
        throw new RangeError(`row ${k} has a non-finite value (${String(value)}).`)
      x[k * p + j] = value
    }
  }
  return { x, n, p }
}

const toRows = (flat: Float64Array, p: number): number[][] =>
  Array.from({ length: p }, (_, i) => Array.from(flat.subarray(i * p, (i + 1) * p)))

/** Ledoit–Wolf (2004) estimate, flat p×p arrays (internal form). */
const ledoitWolfFlat = (x: Float64Array, n: number, p: number) => {
  const mean = new Float64Array(p)
  for (let k = 0; k < n; k += 1)
    for (let j = 0; j < p; j += 1) mean[j] = (mean[j] as number) + (x[k * p + j] as number)
  for (let j = 0; j < p; j += 1) mean[j] = (mean[j] as number) / n
  const centred = new Float64Array(n * p)
  for (let k = 0; k < n; k += 1) {
    for (let j = 0; j < p; j += 1)
      centred[k * p + j] = (x[k * p + j] as number) - (mean[j] as number)
  }
  const sample = new Float64Array(p * p)
  let fourthMoments = 0
  for (let k = 0; k < n; k += 1) {
    let squaredNorm = 0
    for (let i = 0; i < p; i += 1) {
      const xi = centred[k * p + i] as number
      squaredNorm += xi * xi
      for (let j = i; j < p; j += 1)
        sample[i * p + j] = (sample[i * p + j] as number) + xi * (centred[k * p + j] as number)
    }
    fourthMoments += squaredNorm * squaredNorm
  }
  let trace = 0
  let frobenius = 0
  for (let i = 0; i < p; i += 1) {
    for (let j = i; j < p; j += 1) {
      const value = (sample[i * p + j] as number) / n
      sample[i * p + j] = value
      sample[j * p + i] = value
      frobenius += i === j ? value * value : 2 * value * value
    }
    trace += sample[i * p + i] as number
  }
  const target = trace / p
  let d2 = 0
  for (let i = 0; i < p; i += 1) {
    for (let j = 0; j < p; j += 1) {
      const deviation = (sample[i * p + j] as number) - (i === j ? target : 0)
      d2 += deviation * deviation
    }
  }
  d2 /= p
  const bBar2 = Math.max(0, (fourthMoments / n - frobenius) / (n * p))
  const b2 = Math.min(bBar2, d2)
  const shrinkage = b2 === 0 ? 0 : b2 / d2
  const covariance = new Float64Array(p * p)
  for (let i = 0; i < p; i += 1) {
    for (let j = 0; j < p; j += 1) {
      covariance[i * p + j] =
        (1 - shrinkage) * (sample[i * p + j] as number) + (i === j ? shrinkage * target : 0)
    }
  }
  return { mean, sample, covariance, shrinkage, target }
}

/**
 * Ledoit–Wolf shrinkage covariance of the rows (observations × variables),
 * shrunk towards a scaled identity. Scale-sensitive: standardise variables
 * of different units first (or shrink a correlation matrix).
 */
export const ledoitWolfCovariance = (rows: Rows): LedoitWolfEstimate => {
  const { x, n, p } = flattenRows(rows)
  const estimate = ledoitWolfFlat(x, n, p)
  return {
    mean: Array.from(estimate.mean),
    sample: toRows(estimate.sample, p),
    covariance: toRows(estimate.covariance, p),
    shrinkage: estimate.shrinkage,
    target: estimate.target,
  }
}

/** Lower Cholesky factor L (L Lᵀ = A) of a symmetric matrix, row-major; null unless positive definite. */
const choleskyFlat = (matrix: Float64Array, p: number): Float64Array | null => {
  const lower = new Float64Array(p * p)
  for (let i = 0; i < p; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = matrix[i * p + j] as number
      for (let k = 0; k < j; k += 1)
        sum -= (lower[i * p + k] as number) * (lower[j * p + k] as number)
      if (i === j) {
        if (!(sum > 0)) return null
        lower[i * p + i] = Math.sqrt(sum)
      } else {
        lower[i * p + j] = sum / (lower[j * p + j] as number)
      }
    }
  }
  return lower
}

/** Lower Cholesky factor of a symmetric positive-definite matrix, or null when it is not. */
export const choleskyDecomposition = (
  matrix: ReadonlyArray<readonly number[]>
): number[][] | null => {
  const p = matrix.length
  const flat = new Float64Array(p * p)
  for (let i = 0; i < p; i += 1) {
    const row = matrix[i] as readonly number[]
    if (row.length !== p) throw new RangeError('matrix must be square.')
    for (let j = 0; j < p; j += 1) flat[i * p + j] = row[j] as number
  }
  const lower = choleskyFlat(flat, p)
  return lower ? toRows(lower, p) : null
}

/** ‖L⁻¹ v‖² by forward substitution: the quadratic form vᵀ (L Lᵀ)⁻¹ v. */
const quadraticForm = (lower: Float64Array, p: number, v: Float64Array, offset: number): number => {
  const w = new Float64Array(p)
  let total = 0
  for (let i = 0; i < p; i += 1) {
    let sum = v[offset + i] as number
    for (let k = 0; k < i; k += 1) sum -= (lower[i * p + k] as number) * (w[k] as number)
    const value = sum / (lower[i * p + i] as number)
    w[i] = value
    total += value * value
  }
  return total
}

/**
 * Squared Mahalanobis distance of `latest` to the history rows, under the
 * Ledoit–Wolf covariance of the standardised history; percentile against the
 * in-sample distances of the history itself. Features constant over the
 * history carry no scale and are dropped. `latest` is not part of the
 * history, so an extreme day cannot dilute its own score.
 */
export const mahalanobisOutOfDistribution = (
  history: Rows,
  latest: ArrayLike<number>,
  { thresholdPercentile = 0.995 }: { readonly thresholdPercentile?: number } = {}
): OutOfDistributionScore => {
  if (!(thresholdPercentile > 0 && thresholdPercentile < 1)) {
    throw new RangeError(
      `thresholdPercentile must lie in (0, 1) (received ${String(thresholdPercentile)}).`
    )
  }
  const { x, n, p } = flattenRows(history)
  if (latest.length !== p)
    throw new RangeError(`latest has ${latest.length} values, expected ${p}.`)
  for (let j = 0; j < p; j += 1) {
    if (!Number.isFinite(latest[j])) throw new RangeError('latest must be finite.')
  }
  // Standardise each feature by its history mean and deviation.
  const kept: number[] = []
  const centre: number[] = []
  const spread: number[] = []
  for (let j = 0; j < p; j += 1) {
    let sum = 0
    for (let k = 0; k < n; k += 1) sum += x[k * p + j] as number
    const mean = sum / n
    let squares = 0
    for (let k = 0; k < n; k += 1) squares += ((x[k * p + j] as number) - mean) ** 2
    const deviation = Math.sqrt(squares / n)
    if (deviation > 0) {
      kept.push(j)
      centre.push(mean)
      spread.push(deviation)
    }
  }
  const q = kept.length
  if (q === 0) {
    return {
      distance: 0,
      percentile: 0,
      isOutOfDistribution: false,
      shrinkage: 0,
      observations: n,
      dimension: 0,
    }
  }
  const z = new Float64Array(n * q)
  for (let k = 0; k < n; k += 1) {
    for (let c = 0; c < q; c += 1) {
      z[k * q + c] =
        ((x[k * p + (kept[c] as number)] as number) - (centre[c] as number)) / (spread[c] as number)
    }
  }
  const estimate = ledoitWolfFlat(z, n, q)
  // Σ* is positive definite unless δ = 0 and S is singular; a vanishing ridge then restores it.
  let lower = choleskyFlat(estimate.covariance, q)
  for (let ridge = 1e-10; lower === null && ridge <= 1; ridge *= 100) {
    const regularised = estimate.covariance.slice()
    for (let i = 0; i < q; i += 1)
      regularised[i * q + i] = (regularised[i * q + i] as number) + ridge
    lower = choleskyFlat(regularised, q)
  }
  if (lower === null) throw new RangeError('covariance could not be factorised.')
  const centredHistory = new Float64Array(n * q)
  for (let k = 0; k < n; k += 1) {
    for (let c = 0; c < q; c += 1) {
      centredHistory[k * q + c] = (z[k * q + c] as number) - (estimate.mean[c] as number)
    }
  }
  const latestCentred = new Float64Array(q)
  for (let c = 0; c < q; c += 1) {
    latestCentred[c] =
      ((latest[kept[c] as number] as number) - (centre[c] as number)) / (spread[c] as number) -
      (estimate.mean[c] as number)
  }
  const distance = quadraticForm(lower, q, latestCentred, 0)
  let smaller = 0
  for (let k = 0; k < n; k += 1) {
    if (quadraticForm(lower, q, centredHistory, k * q) < distance) smaller += 1
  }
  const percentile = smaller / n
  return {
    distance,
    percentile,
    isOutOfDistribution: percentile > thresholdPercentile,
    shrinkage: estimate.shrinkage,
    observations: n,
    dimension: q,
  }
}
