/**
 * Long-run variance of a dependent series (shared by the Diebold–Mariano
 * test, the IC t-statistic, the effective sample size and the promotion
 * gates).
 *
 * For a weakly stationary series x_t, Var(x̄) ≈ Ω/T where the long-run
 * variance Ω = Σ_{k=−∞}^{∞} γ_k sums every autocovariance. Overlapping h-step
 * forecasts make loss differentials (at least) MA(h − 1), so the i.i.d.
 * variance γ_0 understates Ω and overstates every t-statistic built on it.
 */
import { assertFinite, assertNonEmpty, assertPositiveInteger, valueAt } from './internal'

/**
 * Lag window:
 * - `bartlett`: w_k = 1 − k/(L + 1) (Newey & West, "A simple, positive
 *   semi-definite, heteroskedasticity and autocorrelation consistent
 *   covariance matrix", Econometrica 55(3), 1987). Never negative, but biased
 *   down at a finite L: for overlapping h-step sums (ρ_k = 1 − k/h) at
 *   L = h − 1 it recovers about 2/3 of Ω, and a nominal 5 % test built on it
 *   rejects 10–12 % of true nulls (seeded simulation, T = 60…500, h = 4…21).
 * - `truncated`: w_k = 1 (Diebold & Mariano, "Comparing predictive accuracy",
 *   JBES 13(3), 1995). Unbiased up to O(1/T) for any MA(L) series, which is
 *   what the Harvey–Leybourne–Newbold correction assumes, but the estimate
 *   can be negative.
 */
export type HacKernel = 'bartlett' | 'truncated'

export type LongRunVariance = {
  readonly mean: number
  /** γ̂_0 = (1/T) Σ (x_t − x̄)². */
  readonly variance: number
  /** Ω̂ = γ̂_0 + 2 Σ_{k=1}^{L} w_k γ̂_k; can be ≤ 0 with the truncated kernel. */
  readonly longRunVariance: number
  readonly lag: number
  /** The kernel that produced `longRunVariance`. */
  readonly kernel: HacKernel
  /** Values present (missing periods excluded): Var(x̄) ≈ Ω̂ / observations. */
  readonly observations: number
}

/**
 * Rule-of-thumb truncation lag ⌊4·(T/100)^(2/9)⌋ (Newey & West, "Automatic
 * lag selection in covariance matrix estimation", Rev. Econ. Stud. 61(4),
 * 1994): 4 at T = 100, 6 at T = 1000.
 */
export const neweyWestLag = (observations: number): number => {
  assertPositiveInteger(observations, 'observations')
  return Math.floor(4 * (observations / 100) ** (2 / 9))
}

/**
 * Sample autocovariances γ̂_0 … γ̂_L of a series in which null marks a missing
 * period (amplitude modulation, Parzen, "On spectral analysis with missing
 * observations and amplitude modulation", Sankhyā A 25(4), 1963): γ̂_k sums the
 * pairs present k periods apart and divides by the number n of present
 * values, so a lag keeps its meaning in periods. Without gaps this is the
 * usual estimator with divisor T.
 */
const centredAutocovariances = (series: readonly (number | null)[], lag: number) => {
  assertNonEmpty(series, 'series')
  if (!(Number.isSafeInteger(lag) && lag >= 0 && lag < series.length)) {
    throw new RangeError(
      `lag must be an integer in [0, ${series.length - 1}] (received ${String(lag)}).`
    )
  }
  let total = 0
  let observations = 0
  for (const value of series) {
    if (value !== null) {
      assertFinite(value, 'series value')
      total += value
      observations += 1
    }
  }
  if (observations === 0) {
    throw new RangeError('series must hold at least one value.')
  }
  const mean = total / observations
  const deviations = series.map(value => (value === null ? null : value - mean))
  const autocovariances = Array.from({ length: lag + 1 }, (_, k) => {
    let sum = 0
    for (let index = k; index < deviations.length; index += 1) {
      const current = deviations[index]
      const earlier = deviations[index - k]
      if (current !== null && current !== undefined && earlier !== null && earlier !== undefined) {
        sum += current * earlier
      }
    }
    return sum / observations
  })
  return { mean, autocovariances, observations }
}

const weightedSum = (autocovariances: readonly number[], kernel: HacKernel) => {
  const lag = autocovariances.length - 1
  let sum = valueAt(autocovariances, 0)
  for (let k = 1; k <= lag; k += 1) {
    const weight = kernel === 'bartlett' ? 1 - k / (lag + 1) : 1
    sum += 2 * weight * valueAt(autocovariances, k)
  }
  return sum
}

/**
 * Kernel estimate of the long-run variance with the sample autocovariances
 * γ̂_k = (1/T) Σ_{t=k+1}^{T} (x_t − x̄)(x_{t−k} − x̄) (divisor T, as in Newey &
 * West 1987 and Diebold & Mariano 1995):
 *
 *   Ω̂ = γ̂_0 + 2 Σ_{k=1}^{L} w_k γ̂_k
 *
 * `lag` L must lie in [0, T − 1]; L = 0 gives γ̂_0. A null entry is a missing
 * period (see `centredAutocovariances`); `observations` counts the values.
 */
export const longRunVariance = ({
  series,
  lag,
  kernel = 'bartlett',
}: {
  readonly series: readonly (number | null)[]
  readonly lag: number
  readonly kernel?: HacKernel
}): LongRunVariance => {
  const { mean, autocovariances, observations } = centredAutocovariances(series, lag)
  return {
    mean,
    variance: valueAt(autocovariances, 0),
    longRunVariance: weightedSum(autocovariances, kernel),
    lag,
    kernel,
    observations,
  }
}

/**
 * Long-run variance for h-step forecast evaluation: the truncated kernel at
 * lag h − 1 (Diebold & Mariano 1995; the lag can be raised for extra
 * persistence), and the Bartlett kernel at the same lag when the truncated
 * estimate is not positive, the usual remedy (Diebold, "Comparing predictive
 * accuracy, twenty years later", JBES 33(1), 2015). The lag is capped at
 * T − 1.
 */
export const forecastLongRunVariance = ({
  series,
  horizon,
  lag = horizon - 1,
}: {
  readonly series: readonly (number | null)[]
  readonly horizon: number
  readonly lag?: number
}): LongRunVariance => {
  assertPositiveInteger(horizon, 'horizon')
  assertNonEmpty(series, 'series')
  const cappedLag = Math.min(lag, series.length - 1)
  const { mean, autocovariances, observations } = centredAutocovariances(series, cappedLag)
  const truncated = weightedSum(autocovariances, 'truncated')
  const kernel: HacKernel = truncated > 0 || cappedLag === 0 ? 'truncated' : 'bartlett'
  return {
    mean,
    variance: valueAt(autocovariances, 0),
    longRunVariance: kernel === 'truncated' ? truncated : weightedSum(autocovariances, 'bartlett'),
    lag: cappedLag,
    kernel,
    observations,
  }
}
