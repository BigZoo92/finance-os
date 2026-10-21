import type { AssetClass } from '../../../decision/types'
import { createPrng } from '../../../evaluation/prng'
import type { PointInTimePanel } from '../../../market/panel'
import { distributionFromSamples } from '../distribution'
import type { ForecastHorizon, MarketForecast, MarketForecaster } from '../types'
import {
  abstained,
  cornishFisher,
  DEFAULT_RISK_FREE_SERIES,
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

/**
 * M0, the reference every challenger must beat (alphafabric/01_DESIGN.md
 * AF-04). Deliberately hard to beat and deliberately unexciting:
 *
 * - mean: risk-free (€STR) plus a Bayesian-shrunk log excess return — the
 *   instrument's own history pulled strongly toward an asset-class prior
 *   (normal–normal update), because historical means are noisy and hard to
 *   beat out of sample (Welch & Goyal 2008; Campbell & Thompson 2008);
 * - volatility: one-step EWMA variance (λ = 0.94) reverting to the long-run
 *   variance along a fixed persistence (no fitting);
 * - shape: Cornish–Fisher quantiles from the skewness and excess kurtosis of
 *   out-of-sample standardised residuals (filtered historical simulation,
 *   Barone-Adesi, Giannopoulos & Vosper 1999), aggregated over the horizon as
 *   for iid sums;
 * - volatility forecast error: the horizon volatility is multiplied by a
 *   log-normal factor whose dispersion is measured on the instrument's own
 *   past horizon forecasts (shrunk to 0.25), which fattens the tails the way
 *   real volatility uncertainty does.
 *
 * Nothing here is fitted to maximise returns; every constant is documented.
 */

export type ReferenceModelConfig = {
  /** Prior annual log excess return over the risk-free rate, by asset class. */
  readonly premiumPrior: Readonly<Partial<Record<AssetClass, number>>>
  /** Prior standard deviation of that premium (annual), by asset class. */
  readonly premiumPriorSd: Readonly<Partial<Record<AssetClass, number>>>
  readonly minHistory: number
  readonly maxHistory: number
  /** Calendar days after which the last bar is too old to forecast from. */
  readonly maxStalenessDays: { readonly listed: number; readonly crypto: number }
  readonly samples: number
  readonly riskFreeSeries: Readonly<Record<string, readonly string[]>>
  readonly defaultVolatilityError: number
  /**
   * Bond and money-market funds whose expected return is anchored on a
   * current yield (series in percent per year) plus a credit spread, instead
   * of the class prior: the market-implied expectation is the honest
   * baseline for these sleeves (alphafabric/02_RESEARCH.md Δ5).
   */
  readonly yieldAnchors: Readonly<
    Record<string, { readonly seriesId: string; readonly spreadBps: number }>
  >
}

/**
 * Priors: long-run geometric premia over bills (Dimson, Marsh & Staunton,
 * Global Investment Returns Yearbook: world equities ≈ 3–4 %, bonds ≈ 1 %).
 * Crypto has no defensible premium prior: 0 with a wide uncertainty.
 */
export const REFERENCE_MODEL_CONFIG: ReferenceModelConfig = {
  premiumPrior: {
    equity: 0.035,
    bond: 0.008,
    money_market: 0,
    euro_fund: 0.005,
    real_estate: 0.025,
    crypto: 0,
    stablecoin: 0,
    cash: 0,
    other: 0.01,
  },
  premiumPriorSd: {
    equity: 0.02,
    bond: 0.01,
    money_market: 0.002,
    euro_fund: 0.005,
    real_estate: 0.02,
    crypto: 0.1,
    stablecoin: 0.005,
    cash: 0.001,
    other: 0.02,
  },
  minHistory: 504,
  maxHistory: 5040,
  maxStalenessDays: { listed: 10, crypto: 4 },
  samples: 4000,
  riskFreeSeries: DEFAULT_RISK_FREE_SERIES,
  defaultVolatilityError: 0.25,
  yieldAnchors: {},
}

const SEED_RETURNS = 60

/** FNV-1a 32-bit: derives independent, reproducible seeds per forecast. */
export const deriveSeed = (seed: number, ...parts: readonly string[]) => {
  let hash = 0x811c9dc5 ^ (seed >>> 0)
  for (const part of parts) {
    for (let index = 0; index < part.length; index += 1) {
      hash ^= part.charCodeAt(index)
      hash = Math.imul(hash, 0x01000193)
    }
    hash ^= 0x2f
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export type ReferenceDraws = {
  /** Horizon log returns (risk-free included), one per draw. */
  readonly logSamples: Float64Array
  readonly riskFreeLog: number
  /** Annualised current volatility (EWMA), for challengers sizing their tilts. */
  readonly annualVolatility: number
  readonly years: number
  readonly observations: number
  readonly dataQuality: number
  readonly notes: Record<string, number>
}

export type ReferenceOverrides = {
  /** Replaces the EWMA horizon variance (volatility challengers). */
  readonly horizonVariance?: number
  /** Multiplies the horizon volatility (regime scaling challengers). */
  readonly volatilityScale?: number
}

/**
 * Draws of the reference distribution, or an abstention. Challengers reuse
 * these draws (common random numbers) and transform them.
 */
export const referenceDraws = (
  panel: PointInTimePanel,
  instrumentId: string,
  horizon: ForecastHorizon,
  seed: number,
  config: ReferenceModelConfig = REFERENCE_MODEL_CONFIG,
  overrides: ReferenceOverrides = {}
):
  | ReferenceDraws
  | { abstain: NonNullable<MarketForecast['abstention']>; observations: number } => {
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
      ? config.maxStalenessDays.crypto
      : config.maxStalenessDays.listed
  if (staleDays > staleLimit) {
    return {
      abstain: {
        code: 'DATA_QUALITY_TOO_LOW',
        detail: `last bar ${lastDate} is ${staleDays} days old`,
      },
      observations: total,
    }
  }

  const start = Math.max(0, total - config.maxHistory)
  const returns = history.logReturns.subarray(start)
  const count = returns.length
  const periods = periodsPerYear(instrument)
  const years = horizon.sessions / periods

  const variances = ewmaVariances(returns)
  let longRun = 0
  for (let index = SEED_RETURNS; index < count; index += 1)
    longRun += (returns[index] as number) ** 2
  longRun /= Math.max(1, count - SEED_RETURNS)
  const current = variances[count] as number

  const standardised = new Float64Array(count - SEED_RETURNS)
  for (let index = SEED_RETURNS; index < count; index += 1) {
    const variance = variances[index] as number
    standardised[index - SEED_RETURNS] =
      variance > 0 ? (returns[index] as number) / Math.sqrt(variance) : 0
  }
  const shape = robustShape(standardised)
  const skewness = shape.skewness / Math.sqrt(horizon.sessions)
  const excessKurtosis = shape.excessKurtosis / horizon.sessions

  // Dispersion of log(realised / predicted) horizon variance on past,
  // non-overlapping horizons, shrunk toward the default with weight 10.
  let errorSum = 0
  let errorCount = 0
  for (let origin = SEED_RETURNS; origin + horizon.sessions <= count; origin += horizon.sessions) {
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
        (errorSum + priorWeight * config.defaultVolatilityError ** 2) / (errorCount + priorWeight)
      )
    )
  )

  const riskFree = riskFreeLogReturn(panel, config.riskFreeSeries[instrument.currency] ?? [], years)
  const riskFreeAnnual = years > 0 ? riskFree.value / years : 0

  // Normal–normal shrinkage of the annual log excess return.
  const assetClass = instrument.assetClass
  const prior = config.premiumPrior[assetClass] ?? 0
  const priorSd = config.premiumPriorSd[assetClass] ?? 0.02
  let sum = 0
  for (const value of returns) sum += value
  const historyYears = count / periods
  const sampleExcess = (sum / count) * periods - riskFreeAnnual
  const annualVariance = longRun * periods
  const dataPrecision = annualVariance > 0 ? historyYears / annualVariance : 0
  const priorPrecision = 1 / (priorSd * priorSd)
  const shrunk =
    (prior * priorPrecision + sampleExcess * dataPrecision) / (priorPrecision + dataPrecision)
  const anchor = config.yieldAnchors[instrumentId]
  const anchored = anchor ? riskFreeLogReturn(panel, [anchor.seriesId], 1) : null
  const yieldAnchored = Boolean(anchor && anchored && !anchored.missing)
  const excess =
    anchor && anchored && yieldAnchored
      ? anchored.value + Math.log(1 + anchor.spreadBps / 10_000) - riskFreeAnnual
      : shrunk

  const sigma =
    Math.sqrt(
      Math.max(0, overrides.horizonVariance ?? horizonVariance(current, longRun, horizon.sessions))
    ) * (overrides.volatilityScale ?? 1)
  const drift = riskFree.value + excess * years

  const prng = createPrng(deriveSeed(seed, instrumentId, String(horizon.sessions)))
  const logSamples = new Float64Array(config.samples)
  for (let index = 0; index < config.samples; index += 1) {
    // E[u²] = 1: the mixture keeps the variance and fattens the tails.
    const u = Math.exp(volatilityError * prng.normal() - volatilityError * volatilityError)
    const probability = Math.min(1 - 1e-12, Math.max(1e-12, prng.uniform()))
    logSamples[index] = drift + sigma * u * cornishFisher(probability, skewness, excessKurtosis)
  }

  let quality = 1
  if (riskFree.missing) quality -= 0.3
  if (staleDays > staleLimit / 2) quality -= 0.2
  if (total < 1260) quality -= 0.2

  return {
    logSamples,
    riskFreeLog: riskFree.value,
    annualVolatility: Math.sqrt(current * periods),
    years,
    observations: count,
    dataQuality: Math.max(0, quality),
    notes: {
      horizonVolatility: sigma,
      annualVolatility: Math.sqrt(current * periods),
      longRunVolatility: Math.sqrt(annualVariance),
      skewness: shape.skewness,
      excessKurtosis: shape.excessKurtosis,
      volatilityError,
      excessPosterior: excess,
      sampleExcess,
      yieldAnchored: yieldAnchored ? 1 : 0,
      riskFreeMissing: riskFree.missing ? 1 : 0,
    },
  }
}

/** Turns log-return draws into the stored distribution of simple returns. */
export const distributionFromLogDraws = (logSamples: Float64Array, riskFreeLog: number) =>
  distributionFromSamples(
    Float64Array.from(logSamples, value => Math.exp(value) - 1),
    Math.exp(riskFreeLog) - 1
  )

export const REFERENCE_MODEL = {
  id: 'market.m0.fhs_shrunk',
  version: '1',
  family: 'reference',
} as const

export const createReferenceForecaster = (
  config: ReferenceModelConfig = REFERENCE_MODEL_CONFIG
): MarketForecaster => ({
  ...REFERENCE_MODEL,
  hypothesis:
    'Rendement de l’horizon = sans risque + prime log shrinkée vers la classe d’actifs ; volatilité EWMA à retour vers la moyenne ; forme Cornish–Fisher des résidus filtrés ; erreur de volatilité log-normale.',
  requires: [{ kind: 'total_returns', minSessions: config.minHistory }],
  forecast: ({ panel, instrumentIds, horizon, seed }) =>
    instrumentIds.map(instrumentId => {
      const base = forecastBase(REFERENCE_MODEL, panel, instrumentId, horizon)
      const draws = referenceDraws(panel, instrumentId, horizon, seed, config)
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
