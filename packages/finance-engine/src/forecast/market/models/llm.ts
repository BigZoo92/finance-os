import { sha256Hex } from '../../../evaluation/hash'
import { normalQuantile } from '../../../evaluation/normal'
import type { PointInTimePanel } from '../../../market/panel'
import { distributionFromSamples } from '../distribution'
import type { ForecastHorizon, MarketForecaster } from '../types'
import {
  abstained,
  DEFAULT_RISK_FREE_SERIES,
  forecastBase,
  issued,
  logReturnHistory,
  periodsPerYear,
  riskFreeLogReturn,
} from './common'

/**
 * Language-model challenger (family `llm`). A model reads a point-in-time
 * context (trailing returns, volatility, drawdown, the risk-free rate, all as
 * known at the cutoff) and answers five quantiles of the simple return over
 * the horizon; they become a full distribution here and are scored like any
 * challenger, in shadow. Prospective evidence only: a model's training data
 * covers the past it would be backtested on, so no backtest of it is valid.
 * The version names the model and the prompt: changing either is a new
 * model, registered anew. Without an answer for an instrument and horizon
 * (no model configured, budget reached, invalid answer) it abstains.
 */

export const LLM_FORECAST_MODEL_ID = 'market.llm.quantiles'
export const LLM_PROMPT_VERSION = 'market-llm-quantiles-v1'

export type LlmQuantiles = {
  readonly q05: number
  readonly q25: number
  readonly q50: number
  readonly q75: number
  readonly q95: number
}

export const llmAnswerKey = (instrumentId: string, horizon: ForecastHorizon['label']) =>
  `${instrumentId}|${horizon}`

const LEVELS = [0.05, 0.25, 0.5, 0.75, 0.95] as const
const GRID = 2_000
const MIN_HISTORY = 260

/**
 * Quantile function through the five answered quantiles, linear in the
 * normal score between them and extended from the outer segments beyond,
 * floored at −99 %: evaluated on a fixed grid, so the distribution is
 * reproducible without any random draw.
 */
export const samplesFromQuantiles = (answer: LlmQuantiles): Float64Array => {
  const values = [answer.q05, answer.q25, answer.q50, answer.q75, answer.q95]
  const scores = LEVELS.map(level => normalQuantile(level))
  const samples = new Float64Array(GRID)
  for (let index = 0; index < GRID; index += 1) {
    const z = normalQuantile((index + 0.5) / GRID)
    let segment = 0
    while (segment < scores.length - 2 && z > (scores[segment + 1] as number)) segment += 1
    const z0 = scores[segment] as number
    const z1 = scores[segment + 1] as number
    const v0 = values[segment] as number
    const v1 = values[segment + 1] as number
    samples[index] = Math.max(-0.99, v0 + ((z - z0) * (v1 - v0)) / (z1 - z0))
  }
  return samples
}

const pct = (value: number) => `${(value * 100).toFixed(1)} %`

/**
 * The context a model reads, from the panel as known at its cutoff only;
 * null without a year of history. Its hash keys the router's cache: one
 * answer per instrument, horizon and cutoff day.
 */
export const marketContextOf = (
  panel: PointInTimePanel,
  instrumentId: string,
  horizon: ForecastHorizon
): { text: string; sha256: string } | null => {
  const instrument = panel.instrument(instrumentId)
  const history = logReturnHistory(panel, instrumentId)
  if (!instrument || history.logReturns.length < MIN_HISTORY) return null
  const perYear = periodsPerYear(instrument)
  const returns = history.logReturns
  const trailing = (sessions: number) => {
    let sum = 0
    for (let index = returns.length - sessions; index < returns.length; index += 1) {
      sum += returns[index] as number
    }
    return Math.exp(sum) - 1
  }
  const volatility = (sessions: number) => {
    let sum = 0
    let squares = 0
    for (let index = returns.length - sessions; index < returns.length; index += 1) {
      sum += returns[index] as number
      squares += (returns[index] as number) ** 2
    }
    const mean = sum / sessions
    return Math.sqrt(Math.max(0, squares / sessions - mean * mean) * perYear)
  }
  const month = Math.round(perYear / 12)
  let level = 0
  let peak = 0
  let drawdown = 0
  for (let index = returns.length - perYear; index < returns.length; index += 1) {
    level += returns[index] as number
    peak = Math.max(peak, level)
    drawdown = Math.min(drawdown, Math.exp(level - peak) - 1)
  }
  const riskFree = riskFreeLogReturn(panel, DEFAULT_RISK_FREE_SERIES[instrument.currency] ?? [], 1)
  const text = [
    `Instrument: ${instrument.name} (${instrument.id}), asset class ${instrument.assetClass}, currency ${instrument.currency}.`,
    `As of: ${panel.cutoffDate}, last session ${history.dates.at(-1)}.`,
    `Horizon: ${horizon.label} (${horizon.sessions} ${instrument.calendar === 'CRYPTO' ? 'days' : 'trading sessions'}).`,
    `Trailing total return: 1 month ${pct(trailing(month))}, 3 months ${pct(trailing(3 * month))}, 12 months ${pct(trailing(perYear))}.`,
    `Annualised volatility: 1 month ${pct(volatility(month))}, 3 months ${pct(volatility(3 * month))}, 12 months ${pct(volatility(perYear))}.`,
    `Worst drawdown over 12 months: ${pct(drawdown)}.`,
    `Risk-free rate (annual): ${riskFree.missing ? 'not available' : pct(Math.exp(riskFree.value) - 1)}.`,
  ].join('\n')
  return { text, sha256: sha256Hex(text) }
}

export const createLlmForecaster = (input: {
  /** `provider:model` of the answering model: part of the version. */
  readonly modelId: string
  readonly answers: ReadonlyMap<string, LlmQuantiles>
}): MarketForecaster => {
  const model = {
    id: LLM_FORECAST_MODEL_ID,
    version: `${input.modelId}:${LLM_PROMPT_VERSION}`,
    family: 'llm' as const,
  }
  return {
    ...model,
    hypothesis:
      'Un modèle de langage, interrogé avec le seul contexte connu à la date de coupure (rendements, volatilités, perte maximale, taux sans risque), produit des distributions de rendement mieux notées (CRPS) que la référence M0. Preuve prospective uniquement.',
    requires: [{ kind: 'total_returns', minSessions: MIN_HISTORY }],
    forecast: ({ panel, instrumentIds, horizon }) =>
      instrumentIds.map(instrumentId => {
        const base = forecastBase(model, panel, instrumentId, horizon)
        const answer = input.answers.get(llmAnswerKey(instrumentId, horizon.label))
        if (!answer) {
          return abstained(
            base,
            'INSUFFICIENT_EVIDENCE',
            'no model answer for this instrument and horizon'
          )
        }
        const instrument = panel.instrument(instrumentId)
        const years = horizon.sessions / (instrument ? periodsPerYear(instrument) : 252)
        const riskFree = riskFreeLogReturn(
          panel,
          DEFAULT_RISK_FREE_SERIES[instrument?.currency ?? 'EUR'] ?? [],
          years
        )
        return issued(
          base,
          distributionFromSamples(samplesFromQuantiles(answer), Math.exp(riskFree.value) - 1),
          {
            observations: logReturnHistory(panel, instrumentId).logReturns.length,
            dataQuality: riskFree.missing ? 0.8 : 1,
            notes: { q05: answer.q05, q50: answer.q50, q95: answer.q95 },
          }
        )
      }),
  }
}
