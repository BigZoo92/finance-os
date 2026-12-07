/**
 * Information coefficient of cross-sectional forecasts (Grinold, "The
 * fundamental law of active management", J. Portfolio Management 15(3), 1989;
 * Grinold & Kahn, "Active Portfolio Management", 2nd ed., 2000, ch. 6).
 *
 * At each issue date a forecaster scores N instruments (an expected return, a
 * P(r > 0), a rank); the IC of that cross-section is the correlation between
 * the scores and the realised returns. Through time, the question is whether
 * the mean IC is reliably above zero. ICs of h-step forecasts issued every
 * period overlap, so the t-statistic uses a long-run variance, not the i.i.d.
 * standard error.
 */
import { forecastLongRunVariance, neweyWestLag } from './hac'
import { assertFinite, assertPositiveInteger, assertSameLength, valueAt } from './internal'
import { studentTCdf } from './special-functions'

const assertPairs = (x: readonly number[], y: readonly number[]) => {
  assertSameLength(x, y, 'x and y')
  for (const [index, value] of x.entries()) {
    assertFinite(value, 'x')
    assertFinite(valueAt(y, index), 'y')
  }
}

/** Pearson correlation of already validated pairs; null for fewer than two pairs or a constant side. */
const correlation = (x: readonly number[], y: readonly number[]): number | null => {
  const count = x.length
  if (count < 2) {
    return null
  }
  let meanX = 0
  let meanY = 0
  for (const [index, value] of x.entries()) {
    meanX += value
    meanY += valueAt(y, index)
  }
  meanX /= count
  meanY /= count
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const [index, value] of x.entries()) {
    const dx = value - meanX
    const dy = valueAt(y, index) - meanY
    sxx += dx * dx
    syy += dy * dy
    sxy += dx * dy
  }
  if (!(sxx > 0 && syy > 0)) {
    return null
  }
  // Rounding can push |r| a hair above 1 for perfectly collinear data.
  return Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)))
}

/**
 * Pearson product-moment correlation (Pearson, Phil. Trans. R. Soc. A 187,
 * 1896). Null when fewer than two pairs or when either side is constant.
 */
export const pearsonCorrelation = (x: readonly number[], y: readonly number[]): number | null => {
  assertPairs(x, y)
  return correlation(x, y)
}

/** Ranks 1 … n with ties given the mean of the ranks they span (midranks). */
const midranks = (values: readonly number[]): number[] => {
  const order = values
    .map((value, index) => ({ value, index }))
    .sort((left, right) => left.value - right.value || left.index - right.index)
  const ranks = Array.from({ length: values.length }, () => 0)
  let start = 0
  while (start < order.length) {
    let end = start
    while (end + 1 < order.length && order[end + 1]?.value === order[start]?.value) {
      end += 1
    }
    // Positions start … end (0-based) hold ranks start + 1 … end + 1.
    const rank = (start + end) / 2 + 1
    for (const { index } of order.slice(start, end + 1)) {
      ranks[index] = rank
    }
    start = end + 1
  }
  return ranks
}

/**
 * Spearman rank correlation (Spearman, Am. J. Psychol. 15(1), 1904): the
 * Pearson correlation of the midranks, which is the standard treatment of
 * ties (Kendall & Gibbons, "Rank Correlation Methods", 5th ed., 1990, ch. 3);
 * the shortcut 1 − 6Σd²/(n(n² − 1)) is only valid without ties. Null when
 * fewer than two pairs or when either side is constant.
 */
export const spearmanCorrelation = (x: readonly number[], y: readonly number[]): number | null => {
  assertPairs(x, y)
  return correlation(midranks(x), midranks(y))
}

export type CrossSection = {
  /** The forecaster's scores for the instruments of one issue date. */
  readonly forecasts: readonly number[]
  /** The realised returns of the same instruments, in the same order. */
  readonly outcomes: readonly number[]
}

export type InformationCoefficientSummary = {
  readonly method: 'pearson' | 'spearman'
  /** IC of each cross-section in input order; null when skipped (too few pairs or a constant side). */
  readonly coefficients: readonly (number | null)[]
  /** Cross-sections with an IC. */
  readonly periods: number
  readonly mean: number | null
  /** Sample standard deviation of the ICs (n − 1). */
  readonly standardDeviation: number | null
  /** Mean IC over its standard deviation (the "ICIR"), per period. */
  readonly informationRatio: number | null
  /** mean IC / √(Ω̂/n), Ω̂ the long-run variance of the IC series. */
  readonly tStatistic: number | null
  /** One-sided p-value of H1: mean IC > 0, from Student's t with n − 1 degrees of freedom. */
  readonly pValue: number | null
  /** Share of periods with IC > 0. */
  readonly hitRate: number | null
}

/**
 * IC (`pearson`) or rank IC (`spearman`, the default: robust to outliers and
 * to monotone transforms of the scores) per cross-section and through time.
 *
 * Cross-sections are in issue order, one per period; `horizon` is the number
 * of periods an outcome spans (21 for monthly forecasts issued daily). The
 * t-statistic uses `forecastLongRunVariance` at lag max(h − 1, ⌊4(n/100)^(2/9)⌋)
 * (Newey & West 1987, 1994; Diebold & Mariano 1995). Cross-sections with fewer
 * than `minimumCrossSection` pairs (default 3; with two points |IC| = 1) are
 * skipped; they remain missing periods of the IC series, so the lag still
 * counts issue periods (Parzen 1963). Statistics needing two ICs, or a
 * positive variance, are null.
 */
export const informationCoefficient = ({
  crossSections,
  method = 'spearman',
  horizon = 1,
  minimumCrossSection = 3,
}: {
  readonly crossSections: readonly CrossSection[]
  readonly method?: 'pearson' | 'spearman'
  readonly horizon?: number
  readonly minimumCrossSection?: number
}): InformationCoefficientSummary => {
  assertPositiveInteger(horizon, 'horizon')
  assertPositiveInteger(minimumCrossSection, 'minimumCrossSection')
  const coefficients = crossSections.map(({ forecasts, outcomes }) => {
    const coefficient =
      method === 'pearson'
        ? pearsonCorrelation(forecasts, outcomes)
        : spearmanCorrelation(forecasts, outcomes)
    return forecasts.length < minimumCrossSection ? null : coefficient
  })
  const series = coefficients.filter((coefficient): coefficient is number => coefficient !== null)
  const periods = series.length
  const empty = {
    method,
    coefficients,
    periods,
    mean: null,
    standardDeviation: null,
    informationRatio: null,
    tStatistic: null,
    pValue: null,
    hitRate: null,
  }
  if (periods === 0) {
    return empty
  }
  const mean = series.reduce((total, value) => total + value, 0) / periods
  const hitRate = series.filter(value => value > 0).length / periods
  if (periods < 2) {
    return { ...empty, mean, hitRate }
  }
  // Skipped cross-sections stay in place as missing periods, so lags count periods.
  const estimate = forecastLongRunVariance({
    series: coefficients,
    horizon,
    lag: Math.max(horizon - 1, neweyWestLag(periods)),
  })
  const standardDeviation = Math.sqrt((estimate.variance * periods) / (periods - 1))
  const tStatistic =
    estimate.longRunVariance > 0 ? mean / Math.sqrt(estimate.longRunVariance / periods) : null
  return {
    method,
    coefficients,
    periods,
    mean,
    standardDeviation,
    informationRatio: standardDeviation > 0 ? mean / standardDeviation : null,
    tStatistic,
    pValue: tStatistic === null ? null : studentTCdf(-tStatistic, periods - 1),
    hitRate,
  }
}
