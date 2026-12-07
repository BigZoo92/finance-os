import { pitFromQuantiles } from '../evaluation/calibration'
import { brierScore, crpsFromQuantiles, qlikeLoss } from '../evaluation/scoring'
import { quantileAt } from '../forecast/market/distribution'
import type {
  ForecastHorizon,
  MarketForecast,
  MarketForecaster,
  ReturnDistribution,
} from '../forecast/market/types'
import type { MarketIndex, PanelMode, PointInTimePanel } from '../market/panel'
import type { IsoDate, IsoInstant } from '../market/types'

/**
 * Walk-forward evaluation of market forecasters. At each cutoff, every model
 * forecasts from the panel at that cutoff only; each forecast is resolved
 * later on the realised total return from the close of the last session known
 * at the cutoff to the close h sessions after it, and scored with proper
 * scores. The resolution panel is built at `resolutionCutoff` and never seen
 * by the forecasters.
 *
 * `research` mode replays what was publicly available (history recorded
 * later): results are BACKTEST evidence, never prospective evidence.
 */

/** Equally spaced midpoints used to score every distribution the same way. */
const SCORING_LEVELS = Array.from({ length: 100 }, (_, index) => (index + 0.5) / 100)

export const crpsOfDistribution = (
  distribution: Pick<ReturnDistribution, 'levels' | 'quantiles'>,
  outcome: number
) =>
  crpsFromQuantiles({
    levels: SCORING_LEVELS,
    quantiles: SCORING_LEVELS.map(level => quantileAt(distribution, level)),
    outcome,
  })

/**
 * sup over every outcome y of crpsOfDistribution(model, y) − crpsOfDistribution(reference, y):
 * the largest CRPS loss the model can suffer against the reference, known as
 * soon as both forecasts are issued. On the scoring grid the difference
 * (2/K) Σ_k [ρ_τk(y − a_k) − ρ_τk(y − b_k)] (a: model, b: reference
 * quantiles) is piecewise linear in y, constant beyond the outermost kinks,
 * and its slope rises by 2/K at each a_k and falls by 2/K at each b_k; a
 * sweep over the sorted kinks finds its maximum exactly, in O(K log K).
 * Never negative (0 when the forecasts coincide).
 */
export const crpsLossBound = (
  model: Pick<ReturnDistribution, 'levels' | 'quantiles'>,
  reference: Pick<ReturnDistribution, 'levels' | 'quantiles'>
): number => {
  const count = SCORING_LEVELS.length
  const kinks: Array<{ at: number; step: number }> = []
  // Value left of every kink: Σ (τ − 1)(b − a), times 2/K.
  let value = 0
  for (const level of SCORING_LEVELS) {
    const a = quantileAt(model, level)
    const b = quantileAt(reference, level)
    value += (level - 1) * (b - a)
    kinks.push({ at: a, step: 1 }, { at: b, step: -1 })
  }
  kinks.sort((left, right) => left.at - right.at)
  let worst = Math.max(0, value)
  let slope = 0
  let position = kinks[0]?.at ?? 0
  for (const kink of kinks) {
    value += slope * (kink.at - position)
    position = kink.at
    slope += kink.step
    worst = Math.max(worst, value)
  }
  return (2 * worst) / count
}

/** Variance of the horizon log return log(1 + R), integrated on the scoring grid. */
export const logReturnVariance = (distribution: ReturnDistribution) => {
  let sum = 0
  let squares = 0
  for (const level of SCORING_LEVELS) {
    const value = Math.log(Math.max(1e-4, 1 + quantileAt(distribution, level)))
    sum += value
    squares += value * value
  }
  const mean = sum / SCORING_LEVELS.length
  return Math.max(0, squares / SCORING_LEVELS.length - mean * mean)
}

export type ForecastOutcome = {
  /** Last session known at the cutoff: the forecast's origin. */
  readonly originSession: IsoDate
  readonly resolutionSession: IsoDate
  /** Simple total return over the horizon. */
  readonly realisedReturn: number
  /** Sum of squared daily log returns over the horizon (variance proxy). */
  readonly realisedVariance: number
}

export type ScoredForecast = {
  readonly forecast: MarketForecast
  readonly outcome: ForecastOutcome | null
  readonly scores: {
    readonly crps: number
    readonly brierPositive: number
    readonly brierExcess: number
    readonly pit: number
    readonly qlike: number | null
    readonly inside90: boolean
  } | null
}

/** Realised outcome of a horizon starting after `originSession`, or null if not yet resolvable. */
export const resolveOutcome = (
  resolutionPanel: PointInTimePanel,
  instrumentId: string,
  originSession: IsoDate,
  horizon: ForecastHorizon
): ForecastOutcome | null => {
  const series = resolutionPanel.totalReturns(instrumentId)
  const start = series.dates.findIndex(date => date > originSession)
  if (start < 0 || start + horizon.sessions > series.dates.length) return null
  let growth = 1
  let variance = 0
  for (let index = start; index < start + horizon.sessions; index += 1) {
    const value = series.values[index] as number
    growth *= 1 + value
    variance += Math.log(Math.max(1e-4, 1 + value)) ** 2
  }
  return {
    originSession,
    resolutionSession: series.dates[start + horizon.sessions - 1] as IsoDate,
    realisedReturn: growth - 1,
    realisedVariance: variance,
  }
}

export const scoreForecast = (
  forecast: MarketForecast,
  outcome: ForecastOutcome | null
): ScoredForecast => {
  const distribution = forecast.distribution
  if (!distribution || !outcome) return { forecast, outcome, scores: null }
  const y = outcome.realisedReturn
  const q05 = quantileAt(distribution, 0.05)
  const q95 = quantileAt(distribution, 0.95)
  const forecastVariance = logReturnVariance(distribution)
  return {
    forecast,
    outcome,
    scores: {
      crps: crpsOfDistribution(distribution, y),
      brierPositive: brierScore(distribution.probPositive, y > 0 ? 1 : 0),
      brierExcess: brierScore(distribution.probExcessPositive, y > distribution.riskFree ? 1 : 0),
      pit: pitFromQuantiles({
        levels: distribution.levels,
        quantiles: distribution.quantiles,
        outcome: y,
      }),
      qlike:
        forecastVariance > 0 && outcome.realisedVariance > 0
          ? qlikeLoss({ forecastVariance, realizedVariance: outcome.realisedVariance })
          : null,
      inside90: y >= q05 && y <= q95,
    },
  }
}

export type WalkForwardConfig = {
  readonly cutoffs: readonly IsoInstant[]
  readonly horizons: readonly ForecastHorizon[]
  readonly models: readonly MarketForecaster[]
  /** Instruments to forecast; default: every tradable instrument known at each cutoff. */
  readonly instrumentIds?: readonly string[]
  readonly seed: number
  readonly mode: PanelMode
  /** Instant whose panel resolves outcomes (end of the data). */
  readonly resolutionCutoff: IsoInstant
}

export type ModelHorizonSummary = {
  readonly modelId: string
  readonly horizon: ForecastHorizon['label']
  readonly issued: number
  readonly abstained: number
  readonly resolved: number
  /** Cutoffs whose horizons do not overlap: a floor on independent evidence. */
  readonly nonOverlappingCutoffs: number
  readonly meanCrps: number | null
  readonly meanBrierPositive: number | null
  readonly meanBrierExcess: number | null
  readonly meanQlike: number | null
  readonly coverage90: number | null
  readonly pitHistogram: readonly number[]
}

export type WalkForwardResult = {
  readonly scored: readonly ScoredForecast[]
  readonly summaries: readonly ModelHorizonSummary[]
}

export const runForecastWalkForward = (
  index: MarketIndex,
  config: WalkForwardConfig
): WalkForwardResult => {
  const resolutionPanel = index.panelAt(config.resolutionCutoff, config.mode)
  const scored: ScoredForecast[] = []
  for (const cutoff of config.cutoffs) {
    const panel = index.panelAt(cutoff, config.mode)
    const instrumentIds =
      config.instrumentIds ??
      panel
        .instruments()
        .filter(row => row.tradable)
        .map(row => row.id)
    const origins = new Map<string, IsoDate | null>()
    for (const instrumentId of instrumentIds) {
      origins.set(instrumentId, panel.totalReturns(instrumentId).dates.at(-1) ?? null)
    }
    for (const horizon of config.horizons) {
      for (const model of config.models) {
        for (const forecast of model.forecast({
          panel,
          instrumentIds,
          horizon,
          seed: config.seed,
        })) {
          const origin = origins.get(forecast.instrumentId) ?? null
          const outcome =
            forecast.status === 'issued' && origin
              ? resolveOutcome(resolutionPanel, forecast.instrumentId, origin, horizon)
              : null
          scored.push(scoreForecast(forecast, outcome))
        }
      }
    }
  }
  return { scored, summaries: summarise(scored, config) }
}

const average = (values: readonly number[]) =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length

const summarise = (
  scored: readonly ScoredForecast[],
  config: WalkForwardConfig
): ModelHorizonSummary[] => {
  const groups = new Map<string, ScoredForecast[]>()
  for (const entry of scored) {
    const key = `${entry.forecast.modelId}|${entry.forecast.horizon.label}`
    const group = groups.get(key) ?? []
    group.push(entry)
    groups.set(key, group)
  }
  const sortedCutoffs = [...config.cutoffs].sort()
  return [...groups.entries()].map(([key, entries]) => {
    const [modelId, label] = key.split('|') as [string, ForecastHorizon['label']]
    const horizon = config.horizons.find(row => row.label === label) as ForecastHorizon
    const withScores = entries.filter(entry => entry.scores !== null)
    const scores = withScores.map(entry => entry.scores as NonNullable<ScoredForecast['scores']>)
    const histogram = Array.from({ length: 10 }, () => 0)
    for (const score of scores) {
      const bin = Math.min(9, Math.floor(score.pit * 10))
      histogram[bin] = (histogram[bin] as number) + 1
    }
    // Cutoffs at least h sessions apart (≈ 1.45 calendar days per session).
    let last = -Infinity
    let nonOverlapping = 0
    for (const cutoff of sortedCutoffs) {
      const time = Date.parse(cutoff)
      if (time - last >= horizon.sessions * 1.45 * 86_400_000) {
        nonOverlapping += 1
        last = time
      }
    }
    const qlikes = scores.flatMap(score => (score.qlike === null ? [] : [score.qlike]))
    return {
      modelId,
      horizon: label,
      issued: entries.filter(entry => entry.forecast.status === 'issued').length,
      abstained: entries.filter(entry => entry.forecast.status === 'abstained').length,
      resolved: scores.length,
      nonOverlappingCutoffs: nonOverlapping,
      meanCrps: average(scores.map(score => score.crps)),
      meanBrierPositive: average(scores.map(score => score.brierPositive)),
      meanBrierExcess: average(scores.map(score => score.brierExcess)),
      meanQlike: average(qlikes),
      coverage90: average(scores.map(score => (score.inside90 ? 1 : 0))),
      pitHistogram: histogram,
    }
  })
}

/** Month-end cutoffs (22:00 UTC on the last weekday of each month) between two dates. */
export const monthEndCutoffs = (from: IsoDate, to: IsoDate): IsoInstant[] => {
  const cutoffs: IsoInstant[] = []
  let year = Number(from.slice(0, 4))
  let month = Number(from.slice(5, 7))
  for (;;) {
    const lastDay = new Date(Date.UTC(year, month, 0))
    while (lastDay.getUTCDay() === 0 || lastDay.getUTCDay() === 6)
      lastDay.setUTCDate(lastDay.getUTCDate() - 1)
    const date = lastDay.toISOString().slice(0, 10)
    if (date > to) break
    if (date >= from) cutoffs.push(`${date}T22:00:00.000Z`)
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
  }
  return cutoffs
}
