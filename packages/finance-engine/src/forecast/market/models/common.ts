import type { AbstentionCode } from '../../../decision/types'
import { normalQuantile } from '../../../evaluation/normal'
import type { PanelSeries, PointInTimePanel } from '../../../market/panel'
import type { MarketInstrument } from '../../../market/types'
import type {
  ForecastHorizon,
  ForecastModelFamily,
  MarketForecast,
  ReturnDistribution,
} from '../types'

/**
 * Numerical building blocks shared by the market forecasters: daily log
 * returns, EWMA variance with a mean-reverting term structure, robust shape
 * moments, Cornish–Fisher quantiles and the risk-free rate over a horizon.
 * Everything reads the point-in-time panel only.
 */

export const SESSIONS_PER_YEAR = 252
export const CRYPTO_DAYS_PER_YEAR = 365

/** RiskMetrics daily decay (J.P. Morgan/Reuters 1996). */
export const EWMA_LAMBDA = 0.94
/**
 * Daily persistence of the variance gap to its long-run level (half-life
 * ≈ 46 sessions), the order of magnitude of GARCH(1,1) α + β on equity
 * indices (Engle & Patton 2001). Fixed a priori, not fitted.
 */
export const VARIANCE_PERSISTENCE = 0.985

export const periodsPerYear = (instrument: MarketInstrument) =>
  instrument.calendar === 'CRYPTO' ? CRYPTO_DAYS_PER_YEAR : SESSIONS_PER_YEAR

export type ReturnHistory = {
  readonly dates: readonly string[]
  /** Daily log total returns, oldest first. */
  readonly logReturns: Float64Array
}

export const logReturnHistory = (panel: PointInTimePanel, instrumentId: string): ReturnHistory => {
  const series = panel.totalReturns(instrumentId)
  const logReturns = new Float64Array(series.values.length)
  for (let index = 0; index < series.values.length; index += 1) {
    // A total loss (−100 %) would be −∞: floor it at a −99.99 % day.
    logReturns[index] = Math.log(Math.max(1e-4, 1 + (series.values[index] as number)))
  }
  return { dates: series.dates, logReturns }
}

/** Calendar days between two ISO dates. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

const mean = (values: ArrayLike<number>, from = 0, to = values.length) => {
  let sum = 0
  for (let index = from; index < to; index += 1) sum += values[index] as number
  return sum / Math.max(1, to - from)
}

/**
 * One-step-ahead EWMA variances: `variances[t]` uses returns strictly before
 * t (so standardised residuals r_t / σ_t are out of sample). The recursion is
 * seeded with the sample variance of the first `seed` returns.
 */
export const ewmaVariances = (logReturns: Float64Array, lambda = EWMA_LAMBDA, seed = 60) => {
  const count = logReturns.length
  const variances = new Float64Array(count + 1)
  const seedCount = Math.min(seed, count)
  let seedSum = 0
  for (let index = 0; index < seedCount; index += 1) seedSum += (logReturns[index] as number) ** 2
  variances[0] = seedCount > 0 ? seedSum / seedCount : 0
  for (let index = 0; index < count; index += 1) {
    const previous = variances[index] as number
    variances[index + 1] = lambda * previous + (1 - lambda) * (logReturns[index] as number) ** 2
  }
  return variances
}

/** Sum of the daily variance path over h days, mean-reverting from `current` to `longRun`. */
export const horizonVariance = (
  current: number,
  longRun: number,
  horizon: number,
  persistence = VARIANCE_PERSISTENCE
) => {
  // Σ_{k=1..h} [longRun + φ^k (current − longRun)] in closed form.
  const geometric =
    persistence === 1 ? horizon : (persistence * (1 - persistence ** horizon)) / (1 - persistence)
  return horizon * longRun + geometric * (current - longRun)
}

export type ShapeMoments = { skewness: number; excessKurtosis: number; observations: number }

/**
 * Skewness and excess kurtosis of standardised residuals, winsorised at ±8 so
 * one bad print cannot dominate, and clamped to the range where the
 * Cornish–Fisher expansion stays monotonic (Maillard 2012).
 */
export const robustShape = (standardised: ArrayLike<number>): ShapeMoments => {
  const count = standardised.length
  if (count < 30) return { skewness: 0, excessKurtosis: 0, observations: count }
  const values = Float64Array.from(standardised, value => Math.max(-8, Math.min(8, value)))
  const average = mean(values)
  let m2 = 0
  let m3 = 0
  let m4 = 0
  for (const value of values) {
    const deviation = value - average
    m2 += deviation ** 2
    m3 += deviation ** 3
    m4 += deviation ** 4
  }
  m2 /= count
  m3 /= count
  m4 /= count
  if (!(m2 > 0)) return { skewness: 0, excessKurtosis: 0, observations: count }
  return {
    skewness: Math.max(-1, Math.min(1, m3 / m2 ** 1.5)),
    excessKurtosis: Math.max(0, Math.min(6, m4 / m2 ** 2 - 3)),
    observations: count,
  }
}

/** Cornish–Fisher standardised quantile for skewness s and excess kurtosis k. */
export const cornishFisher = (probability: number, skewness: number, excessKurtosis: number) => {
  const z = normalQuantile(probability)
  return (
    z +
    ((z * z - 1) * skewness) / 6 +
    ((z ** 3 - 3 * z) * excessKurtosis) / 24 -
    ((2 * z ** 3 - 5 * z) * skewness * skewness) / 36
  )
}

/**
 * Continuously compounded risk-free rate over the horizon from the first
 * available series of `seriesIds` (percent per year, e.g. €STR), using its
 * last value known at the cutoff. Missing series → 0 and `missing: true`.
 */
export const riskFreeLogReturn = (
  panel: PointInTimePanel,
  seriesIds: readonly string[],
  years: number
): { value: number; missing: boolean; seriesId: string | null } => {
  for (const seriesId of seriesIds) {
    const series: PanelSeries = panel.series(seriesId)
    const last =
      series.values.length > 0 ? (series.values[series.values.length - 1] as number) : null
    const lastDate = series.dates.at(-1)
    // A rate older than 31 days is not "current".
    if (last !== null && lastDate && daysBetween(lastDate, panel.cutoffDate) <= 31) {
      return { value: Math.log(1 + last / 100) * years, missing: false, seriesId }
    }
  }
  return { value: 0, missing: true, seriesId: null }
}

export const DEFAULT_RISK_FREE_SERIES: Readonly<Record<string, readonly string[]>> = {
  EUR: ['ecb:ESTR', 'ecb:YC_AAA_SPOT_1Y'],
  // No US rate source is licensed for storage (FRED terms): USD instruments run without one.
  USD: [],
}

export const abstained = (
  base: Pick<
    MarketForecast,
    'instrumentId' | 'horizon' | 'knowledgeCutoff' | 'modelId' | 'modelVersion' | 'family'
  >,
  code: AbstentionCode,
  detail: string,
  observations = 0
): MarketForecast => ({
  ...base,
  status: 'abstained',
  abstention: { code, detail },
  distribution: null,
  diagnostics: { observations, dataQuality: 0, notes: {} },
})

export const issued = (
  base: Pick<
    MarketForecast,
    'instrumentId' | 'horizon' | 'knowledgeCutoff' | 'modelId' | 'modelVersion' | 'family'
  >,
  distribution: ReturnDistribution,
  diagnostics: MarketForecast['diagnostics']
): MarketForecast => ({ ...base, status: 'issued', abstention: null, distribution, diagnostics })

export const forecastBase = (
  model: { id: string; version: string; family: ForecastModelFamily },
  panel: PointInTimePanel,
  instrumentId: string,
  horizon: ForecastHorizon
) => ({
  instrumentId,
  horizon,
  knowledgeCutoff: panel.cutoff,
  modelId: model.id,
  modelVersion: model.version,
  family: model.family,
})

/** Cumulative log return over the last `window` observations ending `skip` observations ago. */
export const trailingLogReturn = (logReturns: Float64Array, window: number, skip = 0) => {
  const end = logReturns.length - skip
  const start = end - window
  if (start < 0) return null
  let sum = 0
  for (let index = start; index < end; index += 1) sum += logReturns[index] as number
  return sum
}
