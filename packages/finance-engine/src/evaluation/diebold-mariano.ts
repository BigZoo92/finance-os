/**
 * Diebold–Mariano test of equal predictive accuracy (Diebold & Mariano,
 * "Comparing predictive accuracy", JBES 13(3), 1995) with the small-sample
 * correction of Harvey, Leybourne & Newbold ("Testing the equality of
 * prediction mean squared errors", Int. J. Forecasting 13(2), 1997).
 *
 * Input: the loss differential series d_t = L(reference_t, y_t) −
 * L(challenger_t, y_t) of two forecasters scored on the same targets with the
 * same (negatively oriented) loss, as in `sequential.ts`: d_t > 0 when the
 * challenger was more accurate. H0: E[d_t] = 0.
 *
 * Unlike the e-processes of `sequential.ts`, this is a fixed-sample test: read
 * its p-value once, at the pre-registered sample size, never repeatedly.
 */
import { forecastLongRunVariance, longRunVariance, type HacKernel } from './hac'
import { assertFinite, assertPositiveInteger } from './internal'
import { studentTCdf } from './special-functions'

export type DieboldMarianoTest = {
  /** d̄, the mean loss differential (positive: the challenger is more accurate). */
  readonly meanDifference: number
  /** Ω̂, the long-run variance of d_t (Var(d̄) ≈ Ω̂/T). */
  readonly longRunVariance: number
  readonly kernel: HacKernel
  readonly lag: number
  /** Original statistic d̄/√(Ω̂/T), asymptotically N(0, 1) under H0. */
  readonly dieboldMariano: number
  /** HLN-corrected statistic, compared with Student's t with T − 1 degrees of freedom. */
  readonly statistic: number
  readonly degreesOfFreedom: number
  /** H1: E[d] ≠ 0. */
  readonly pValueTwoSided: number
  /** H1: E[d] > 0, the challenger is more accurate. */
  readonly pValueGreater: number
  /** H1: E[d] < 0, the challenger is less accurate. */
  readonly pValueLess: number
  readonly observations: number
  readonly horizon: number
}

/**
 * DM statistic with the HLN (1997) correction, for h-step forecasts:
 *
 *   DM  = d̄ / √(Ω̂/T),   Ω̂ = γ̂_0 + 2 Σ_{k=1}^{h−1} w_k γ̂_k
 *   DM* = DM · √( (T + 1 − 2h + h(h − 1)/T) / T ),   DM* ~ t_{T−1} under H0
 *
 * Optimal h-step forecast errors are MA(h − 1), hence the lag h − 1 (DM 1995,
 * §1.1). `kernel`:
 * - `truncated` (default): w_k = 1, the estimator the HLN correction was
 *   derived for; when Ω̂ ≤ 0 the Bartlett estimate at the same lag is used and
 *   `kernel` reports it.
 * - `bartlett`: Newey–West weights w_k = 1 − k/h, always non-negative but
 *   biased down for MA(h − 1) differentials, so the test over-rejects when
 *   forecasts overlap (about 10–12 % at a nominal 5 % for h = 4…21 in seeded
 *   simulations; see `diebold-mariano.test.ts`). With h = 1 both kernels give
 *   γ̂_0 and DM* is exactly the one-sample t-statistic of d.
 *
 * Returns null when the statistic is undefined: fewer than two differentials,
 * Ω̂ = 0 (for example identical forecasts) or T too small for the correction
 * (T + 1 − 2h + h(h − 1)/T ≤ 0).
 */
export const dieboldMarianoTest = ({
  differences,
  horizon = 1,
  kernel = 'truncated',
}: {
  readonly differences: readonly number[]
  readonly horizon?: number
  readonly kernel?: HacKernel
}): DieboldMarianoTest | null => {
  assertPositiveInteger(horizon, 'horizon')
  const observations = differences.length
  if (observations < 2) {
    for (const difference of differences) {
      assertFinite(difference, 'difference')
    }
    return null
  }
  const lag = Math.min(horizon - 1, observations - 1)
  const estimate =
    kernel === 'truncated'
      ? forecastLongRunVariance({ series: differences, horizon, lag })
      : longRunVariance({ series: differences, lag, kernel })
  const correction =
    (observations + 1 - 2 * horizon + (horizon * (horizon - 1)) / observations) / observations
  if (!(estimate.longRunVariance > 0 && correction > 0)) {
    return null
  }
  const dieboldMariano = estimate.mean / Math.sqrt(estimate.longRunVariance / observations)
  const statistic = dieboldMariano * Math.sqrt(correction)
  const degreesOfFreedom = observations - 1
  return {
    meanDifference: estimate.mean,
    longRunVariance: estimate.longRunVariance,
    kernel: estimate.kernel,
    lag,
    dieboldMariano,
    statistic,
    degreesOfFreedom,
    pValueTwoSided: Math.min(1, 2 * studentTCdf(-Math.abs(statistic), degreesOfFreedom)),
    pValueGreater: studentTCdf(-statistic, degreesOfFreedom),
    pValueLess: studentTCdf(statistic, degreesOfFreedom),
    observations,
    horizon,
  }
}
