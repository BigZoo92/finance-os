import type { AssetClass } from '../../../decision/types'
import { createPrng } from '../../../evaluation/prng'
import type { PointInTimePanel } from '../../../market/panel'
import type { MarketForecast, MarketForecaster } from '../types'
import {
  abstained,
  cornishFisher,
  daysBetween,
  ewmaVariances,
  forecastBase,
  horizonVariance,
  issued,
  logReturnHistory,
  periodsPerYear,
  riskFreeLogReturn,
  robustShape,
} from './common'
import {
  deriveSeed,
  distributionFromLogDraws,
  REFERENCE_MODEL_CONFIG,
  type ReferenceModelConfig,
} from './reference'

/**
 * M0s, the short-history reference: the reference of an instrument with
 * about one year of daily history (120 to 503 returns), where M0
 * (`market.m0.fhs_shrunk`, 504 returns) abstains. It never replaces M0: at
 * 504 returns and more it abstains and M0 applies. Explicitly labelled
 * "historique court (1 an)" wherever it is shown; it claims no skill.
 *
 * Same skeleton as M0 (filtered historical simulation, EWMA volatility
 * reverting to a long-run level, Cornish–Fisher shape, log-normal volatility
 * forecast error, premium shrunk toward the same asset-class prior), with
 * what a one-year sample cannot estimate pulled toward priors and its
 * estimation error carried into the forecast:
 *
 * - long-run variance: precision-weighted average, in log variance, of the
 *   sample variance and an asset-class prior. The sampling variance of a log
 *   sample variance is (κ − 1)/n (κ the kurtosis of the standardised
 *   returns), the prior's is `volatilityPriorLogSd²`;
 * - shape: skewness and excess kurtosis shrunk toward the normal with weight
 *   m / (m + 250) (m standardised residuals): a one-year third or fourth
 *   moment is mostly noise;
 * - premium: M0's normal–normal shrinkage with M0's priors (a year of data
 *   barely moves it);
 * - estimation error (parametric bootstrap of the parameters): every draw
 *   uses its own premium, drawn from the premium posterior, and its own
 *   long-run variance, drawn from the log-variance posterior (variance
 *   preserving), on top of M0's volatility forecast error. The quantiles
 *   widen by exactly the parameter uncertainty a short sample leaves;
 * - `estimationWidening` scales the whole dispersion around the drift. The
 *   research calibration check (scripts/research/short-history-calibration.ts,
 *   qualification/01-data-path.md, label R) found the unwidened model too
 *   narrow on one-year crypto windows (90 % intervals covering 77–81 %, as
 *   M0 itself on those series): 1.4 was chosen on the first half of the
 *   cutoffs and held on the second half at 7, 30 and 90 days. It is a
 *   research choice on crypto, not prospective evidence; on calmer ETFs it
 *   errs wide, which only makes decisions abstain more often.
 *
 * Nothing else is fitted to returns; every other constant is a documented prior.
 */

export type ShortHistoryConfig = {
  readonly minHistory: number
  /** At and above this many returns the model abstains (M0 applies); null: never (research). */
  readonly deferToReferenceAt: number | null
  /** Returns used at most (the most recent). */
  readonly maxHistory: number
  /** Prior annual volatility by asset class. */
  readonly volatilityPrior: Readonly<Partial<Record<AssetClass, number>>>
  /** Prior standard deviation of the log annual variance by asset class. */
  readonly volatilityPriorLogSd: Readonly<Partial<Record<AssetClass, number>>>
  /** Residual count at which the sample shape gets half its weight. */
  readonly shapeHalfWeight: number
  /** Multiplier of the forecast's dispersion around its drift (1: none). */
  readonly estimationWidening: number
  readonly reference: ReferenceModelConfig
}

/**
 * Volatility priors: long-run annual volatilities of broad indices of each
 * class (world equities ≈ 15–17 %, euro aggregate bonds ≈ 5–7 %, listed real
 * estate ≈ 18 %, large crypto assets ≈ 60–80 %), with a log-variance spread
 * wide enough to cover the funds of the class (a log-variance sd of 0.5 puts
 * one standard deviation of volatility at ×/÷ 1.28).
 */
export const SHORT_HISTORY_CONFIG: ShortHistoryConfig = {
  minHistory: 120,
  deferToReferenceAt: REFERENCE_MODEL_CONFIG.minHistory,
  maxHistory: REFERENCE_MODEL_CONFIG.minHistory - 1,
  volatilityPrior: {
    equity: 0.16,
    bond: 0.06,
    money_market: 0.005,
    euro_fund: 0.01,
    real_estate: 0.18,
    crypto: 0.7,
    stablecoin: 0.01,
    cash: 0.001,
    other: 0.15,
  },
  volatilityPriorLogSd: {
    equity: 0.5,
    bond: 0.8,
    money_market: 1,
    euro_fund: 1,
    real_estate: 0.5,
    crypto: 0.5,
    stablecoin: 1,
    cash: 1,
    other: 0.7,
  },
  shapeHalfWeight: 250,
  estimationWidening: 1.4,
  reference: REFERENCE_MODEL_CONFIG,
}

export const SHORT_HISTORY_MODEL = {
  id: 'market.m0s.short_history',
  version: '1',
  family: 'reference',
} as const

/** The label every surface shows next to a forecast of this model. */
export const SHORT_HISTORY_LABEL = 'historique court (1 an)'

const SEED_RETURNS = 60

type Draws =
  | {
      readonly logSamples: Float64Array
      readonly riskFreeLog: number
      readonly observations: number
      readonly dataQuality: number
      readonly notes: Record<string, number>
    }
  | {
      readonly abstain: NonNullable<MarketForecast['abstention']>
      readonly observations: number
    }

export const shortHistoryDraws = (
  panel: PointInTimePanel,
  instrumentId: string,
  horizon: { readonly sessions: number; readonly label: string },
  seed: number,
  config: ShortHistoryConfig = SHORT_HISTORY_CONFIG
): Draws => {
  const instrument = panel.instrument(instrumentId)
  if (!instrument) {
    return {
      abstain: { code: 'INSUFFICIENT_EVIDENCE', detail: 'instrument unknown at the cutoff' },
      observations: 0,
    }
  }
  if (panel.delisting(instrumentId)) {
    return {
      abstain: { code: 'OUT_OF_DISTRIBUTION', detail: 'instrument delisted' },
      observations: 0,
    }
  }
  const history = logReturnHistory(panel, instrumentId)
  const total = history.logReturns.length
  if (config.deferToReferenceAt !== null && total >= config.deferToReferenceAt) {
    return {
      abstain: {
        code: 'OUT_OF_DISTRIBUTION',
        detail: `${total} daily returns: the full reference M0 applies (short-history reference below ${config.deferToReferenceAt})`,
      },
      observations: total,
    }
  }
  if (total < config.minHistory) {
    return {
      abstain: {
        code: 'INSUFFICIENT_EVIDENCE',
        detail: `${total} daily returns, ${config.minHistory} required`,
      },
      observations: total,
    }
  }
  const lastDate = history.dates.at(-1) as string
  const staleDays = daysBetween(lastDate, panel.cutoffDate)
  const staleLimit =
    instrument.calendar === 'CRYPTO'
      ? config.reference.maxStalenessDays.crypto
      : config.reference.maxStalenessDays.listed
  if (staleDays > staleLimit) {
    return {
      abstain: {
        code: 'DATA_QUALITY_TOO_LOW',
        detail: `last bar ${lastDate} is ${staleDays} days old`,
      },
      observations: total,
    }
  }

  const returns = history.logReturns.subarray(Math.max(0, total - config.maxHistory))
  const count = returns.length
  const periods = periodsPerYear(instrument)
  const years = horizon.sessions / periods
  const seedCount = Math.min(SEED_RETURNS, Math.floor(count / 2))

  const variances = ewmaVariances(returns, undefined, seedCount)
  const current = variances[count] as number
  const standardised = new Float64Array(count - seedCount)
  for (let index = seedCount; index < count; index += 1) {
    const variance = variances[index] as number
    standardised[index - seedCount] =
      variance > 0 ? (returns[index] as number) / Math.sqrt(variance) : 0
  }
  const shape = robustShape(standardised)
  const shapeWeight = standardised.length / (standardised.length + config.shapeHalfWeight)
  const skewness = (shape.skewness * shapeWeight) / Math.sqrt(horizon.sessions)
  const excessKurtosis = (shape.excessKurtosis * shapeWeight) / horizon.sessions

  // Long-run variance: log-variance shrinkage toward the class prior.
  let sumSquares = 0
  for (const value of returns) sumSquares += value * value
  const sampleVariance = Math.max(1e-12, sumSquares / count)
  const assetClass = instrument.assetClass
  const priorVolatility = config.volatilityPrior[assetClass] ?? config.volatilityPrior.other ?? 0.15
  const priorLogSd = config.volatilityPriorLogSd[assetClass] ?? 0.7
  const kurtosis = Math.min(12, Math.max(3, 3 + shape.excessKurtosis))
  const dataPrecisionLogVar = count / (kurtosis - 1)
  const priorPrecisionLogVar = 1 / (priorLogSd * priorLogSd)
  const logVariancePost =
    (Math.log(sampleVariance) * dataPrecisionLogVar +
      Math.log((priorVolatility * priorVolatility) / periods) * priorPrecisionLogVar) /
    (dataPrecisionLogVar + priorPrecisionLogVar)
  const logVariancePostSd = 1 / Math.sqrt(dataPrecisionLogVar + priorPrecisionLogVar)
  const longRun = Math.exp(logVariancePost)

  // Volatility forecast error on past non-overlapping horizons, as M0 (few with one year).
  let errorSum = 0
  let errorCount = 0
  for (let origin = seedCount; origin + horizon.sessions <= count; origin += horizon.sessions) {
    const predicted = horizonVariance(variances[origin] as number, longRun, horizon.sessions)
    let realised = 0
    for (let index = origin; index < origin + horizon.sessions; index += 1)
      realised += (returns[index] as number) ** 2
    if (predicted > 0 && realised > 0) {
      errorSum += Math.log(realised / predicted) ** 2
      errorCount += 1
    }
  }
  const priorWeight = 10
  const volatilityError = Math.min(
    0.8,
    Math.max(
      0.1,
      Math.sqrt(
        (errorSum + priorWeight * config.reference.defaultVolatilityError ** 2) /
          (errorCount + priorWeight)
      )
    )
  )

  const riskFree = riskFreeLogReturn(
    panel,
    config.reference.riskFreeSeries[instrument.currency] ?? [],
    years
  )
  const riskFreeAnnual = years > 0 ? riskFree.value / years : 0

  // Premium: M0's normal–normal shrinkage with M0's priors.
  const prior = config.reference.premiumPrior[assetClass] ?? 0
  const priorSd = config.reference.premiumPriorSd[assetClass] ?? 0.02
  let sum = 0
  for (const value of returns) sum += value
  const historyYears = count / periods
  const sampleExcess = (sum / count) * periods - riskFreeAnnual
  const annualVariance = longRun * periods
  const dataPrecision = annualVariance > 0 ? historyYears / annualVariance : 0
  const priorPrecision = 1 / (priorSd * priorSd)
  const excess =
    (prior * priorPrecision + sampleExcess * dataPrecision) / (priorPrecision + dataPrecision)
  const excessSd = 1 / Math.sqrt(priorPrecision + dataPrecision)

  const sigma = Math.sqrt(Math.max(0, horizonVariance(current, longRun, horizon.sessions)))
  const widening = Math.max(1, config.estimationWidening)
  const prng = createPrng(deriveSeed(seed, instrumentId, String(horizon.sessions), 'm0s'))
  const samples = config.reference.samples
  const logSamples = new Float64Array(samples)
  const halfVariance = (logVariancePostSd * logVariancePostSd) / 2
  for (let index = 0; index < samples; index += 1) {
    // Parameter draw: premium and long-run variance level (variance preserving).
    const premium = excess + excessSd * prng.normal()
    const level = Math.exp((logVariancePostSd * prng.normal() - halfVariance) / 2)
    // E[u²] = 1: the volatility forecast error keeps the variance and fattens the tails.
    const u = Math.exp(volatilityError * prng.normal() - volatilityError * volatilityError)
    const probability = Math.min(1 - 1e-12, Math.max(1e-12, prng.uniform()))
    logSamples[index] =
      riskFree.value +
      premium * years +
      widening * sigma * level * u * cornishFisher(probability, skewness, excessKurtosis)
  }

  let quality = 0.6
  if (riskFree.missing) quality -= 0.3
  if (staleDays > staleLimit / 2) quality -= 0.2

  return {
    logSamples,
    riskFreeLog: riskFree.value,
    observations: count,
    dataQuality: Math.max(0, quality),
    notes: {
      shortHistory: 1,
      horizonVolatility: sigma,
      annualVolatility: Math.sqrt(current * periods),
      sampleVolatility: Math.sqrt(sampleVariance * periods),
      priorVolatility,
      longRunVolatility: Math.sqrt(annualVariance),
      volatilityDataWeight: dataPrecisionLogVar / (dataPrecisionLogVar + priorPrecisionLogVar),
      logVariancePosteriorSd: logVariancePostSd,
      skewness: shape.skewness * shapeWeight,
      excessKurtosis: shape.excessKurtosis * shapeWeight,
      volatilityError,
      excessPosterior: excess,
      excessPosteriorSd: excessSd,
      sampleExcess,
      estimationWidening: widening,
      riskFreeMissing: riskFree.missing ? 1 : 0,
    },
  }
}

export const createShortHistoryForecaster = (
  config: ShortHistoryConfig = SHORT_HISTORY_CONFIG
): MarketForecaster => ({
  ...SHORT_HISTORY_MODEL,
  hypothesis:
    'Référence historique court (1 an) : mêmes hypothèses que M0, volatilité de long terme shrinkée vers un a priori de classe, forme ramenée vers la loi normale, incertitude d’estimation de la prime et de la volatilité propagée dans chaque tirage. Ne s’applique qu’entre 120 et 503 rendements quotidiens.',
  requires: [{ kind: 'total_returns', minSessions: config.minHistory }],
  forecast: ({ panel, instrumentIds, horizon, seed }) =>
    instrumentIds.map(instrumentId => {
      const base = forecastBase(SHORT_HISTORY_MODEL, panel, instrumentId, horizon)
      const draws = shortHistoryDraws(panel, instrumentId, horizon, seed, config)
      if ('abstain' in draws) {
        return abstained(base, draws.abstain.code, draws.abstain.detail, draws.observations)
      }
      return issued(base, distributionFromLogDraws(draws.logSamples, draws.riskFreeLog), {
        observations: draws.observations,
        dataQuality: draws.dataQuality,
        notes: draws.notes,
      })
    }),
})
