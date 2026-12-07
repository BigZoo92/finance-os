/**
 * Effective number of independent resolutions (ledger EV-13; study 06 §8).
 *
 * Forecasts of h-period returns issued every period overlap: consecutive
 * outcomes share h − 1 periods, so T daily 21-session forecasts carry about
 * the information of T/21 independent ones, not T. Every count that gates a
 * claim (calibration buckets, promotion, power) must use the effective number
 * below, never the raw number of rows, or the system claims power it does not
 * have.
 *
 * Two bounds are provided and the smaller one is the conservative answer:
 * - the largest set of pairwise non-overlapping resolution windows (exact for
 *   overlapping sums of independent returns, whose mean has variance h/T);
 * - the autocorrelation-based effective size T·γ̂_0/Ω̂ of a per-period series
 *   such as a loss differential (Bayley & Hammersley, "The 'effective' number
 *   of independent observations in an autocorrelated time series", JRSS
 *   Suppl. 8(2), 1946; Thiébaux & Zwiers, "The interpretation and estimation
 *   of effective sample size", J. Clim. Appl. Meteorol. 23(5), 1984).
 */
import { forecastLongRunVariance, neweyWestLag } from './hac'
import { assertFinite, assertPositiveInteger } from './internal'

/** A forecast's outcome window (issuedAt, resolvedAt], in any common time unit (e.g. epoch ms). */
export type ResolutionWindow = { readonly issuedAt: number; readonly resolvedAt: number }

const assertWindow = (window: ResolutionWindow) => {
  assertFinite(window.issuedAt, 'issuedAt')
  assertFinite(window.resolvedAt, 'resolvedAt')
  if (!(window.resolvedAt > window.issuedAt)) {
    throw new RangeError(
      `resolvedAt must be after issuedAt (received ${String(window.issuedAt)} → ${String(window.resolvedAt)}).`
    )
  }
}

/**
 * Indexes of a largest set of pairwise non-overlapping windows, in resolution
 * order. Windows (a, b] and (c, d] overlap unless c ≥ b or a ≥ d, so a
 * forecast issued exactly when another resolves does not overlap it.
 *
 * Greedy earliest-resolution-first, optimal for interval scheduling (Kleinberg
 * & Tardos, "Algorithm Design", 2006, §4.1), O(n log n). Ties are broken by
 * the later issue, then the input order, so the subset is deterministic.
 * Forecasts on several instruments over the same window count once: the
 * count is a conservative bound when outcomes are cross-sectionally
 * correlated, as returns of one asset class are.
 */
export const nonOverlappingSubset = (windows: readonly ResolutionWindow[]): number[] => {
  for (const window of windows) {
    assertWindow(window)
  }
  const order = windows
    .map((window, index) => ({ ...window, index }))
    .sort(
      (left, right) =>
        left.resolvedAt - right.resolvedAt ||
        right.issuedAt - left.issuedAt ||
        left.index - right.index
    )
  const selected: number[] = []
  let lastResolvedAt = Number.NEGATIVE_INFINITY
  for (const window of order) {
    if (window.issuedAt >= lastResolvedAt) {
      selected.push(window.index)
      lastResolvedAt = window.resolvedAt
    }
  }
  return selected
}

/**
 * Autocorrelation-based effective sample size of the mean of a per-period
 * series x_1 … x_T:
 *
 *   N_eff = T·γ̂_0 / Ω̂,   clamped to [1, T]
 *
 * so that Var(x̄) ≈ γ̂_0 / N_eff. Ω̂ is the long-run variance of
 * `forecastLongRunVariance` at lag max(h − 1, ⌊4(T/100)^(2/9)⌋): the truncated
 * kernel covers the MA(h − 1) structure of h-step forecasts, the Newey–West
 * (1994) floor some further persistence. The clamp at T refuses to credit
 * negative autocorrelation with more information than there are rows.
 * Returns null for fewer than two observations or a constant series.
 */
export const effectiveSampleSize = ({
  series,
  horizon = 1,
  lag,
}: {
  readonly series: readonly number[]
  readonly horizon?: number
  readonly lag?: number
}): number | null => {
  assertPositiveInteger(horizon, 'horizon')
  const observations = series.length
  if (observations < 2) {
    for (const value of series) {
      assertFinite(value, 'series value')
    }
    return null
  }
  const estimate = forecastLongRunVariance({
    series,
    horizon,
    lag: lag ?? Math.max(horizon - 1, neweyWestLag(observations)),
  })
  if (!(estimate.variance > 0 && estimate.longRunVariance > 0)) {
    return null
  }
  const effective = (observations * estimate.variance) / estimate.longRunVariance
  return Math.min(observations, Math.max(1, effective))
}

export type EffectiveResolutions = {
  /** Rows supplied. */
  readonly observations: number
  /** Largest set of non-overlapping resolution windows. */
  readonly nonOverlapping: number
  /** T·γ̂_0/Ω̂ of the values in issue order; null when undefined (constant or single value). */
  readonly autocorrelationAdjusted: number | null
  /** min of the two bounds: the number to compare with any minimum-evidence threshold. */
  readonly effective: number
}

/**
 * Both bounds for a set of resolved forecasts with a per-resolution value (a
 * loss differential, a hit, a PIT). `horizon` is the number of issue periods
 * an outcome window spans (1 when forecasts do not overlap); values are put
 * in issue order before the autocorrelation is measured, which assumes one
 * resolution per issue period (aggregate a cross-section first).
 */
export const effectiveResolutions = ({
  resolutions,
  horizon = 1,
  lag,
}: {
  readonly resolutions: ReadonlyArray<ResolutionWindow & { readonly value: number }>
  readonly horizon?: number
  readonly lag?: number
}): EffectiveResolutions => {
  const nonOverlapping = nonOverlappingSubset(resolutions).length
  const series = resolutions
    .map((resolution, index) => ({ resolution, index }))
    .sort(
      (left, right) =>
        left.resolution.issuedAt - right.resolution.issuedAt || left.index - right.index
    )
    .map(({ resolution }) => resolution.value)
  const autocorrelationAdjusted = effectiveSampleSize({
    series,
    horizon,
    ...(lag === undefined ? {} : { lag }),
  })
  return {
    observations: resolutions.length,
    nonOverlapping,
    autocorrelationAdjusted,
    effective: Math.min(nonOverlapping, autocorrelationAdjusted ?? nonOverlapping),
  }
}
