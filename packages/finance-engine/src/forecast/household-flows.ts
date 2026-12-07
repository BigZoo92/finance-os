import { crpsFromQuantiles, pinballLoss } from '../evaluation/scoring'
import { createEProcess } from '../evaluation/sequential'

/**
 * Household-flow forecasts (docs/finance-os-intelligence/06 §3, family
 * `household_flows`): next month's current-account outflows in EUR, as
 * quantiles. Two pre-registered models compete:
 *
 * - reference: empirical quantiles of the last 12 complete months;
 * - challenger: exponentially weighted mean plus the empirical quantiles of
 *   its one-step residuals.
 *
 * The comparison is an anytime-valid e-process on clipped, scaled CRPS
 * differences, so it can be read every month without inflating false
 * discoveries. Nothing here claims skill: a rejection only says the
 * challenger forecasts this target better than the reference.
 */

export const HOUSEHOLD_FLOW_LEVELS = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95] as const

export const HOUSEHOLD_FLOW_MODELS = {
  reference: {
    modelId: 'household_flows.trailing_quantiles',
    version: '1',
    kind: 'reference' as const,
    window: 12,
    minMonths: 6,
    hypothesis: 'Les sorties du mois suivent la distribution des 12 derniers mois complets.',
  },
  challenger: {
    modelId: 'household_flows.ewma_residuals',
    version: '1',
    kind: 'challenger' as const,
    alpha: 0.3,
    minMonths: 9,
    hypothesis:
      'Une moyenne exponentielle (α = 0,3) avec les quantiles de ses résidus prévoit mieux les sorties du mois que la distribution des 12 derniers mois.',
  },
} as const

/** Pre-registered test (06 §8): fixed before any evaluation. */
export const HOUSEHOLD_FLOW_PREREGISTRATION = {
  minEffect: 0.05,
  scoreRule:
    'CRPS sur 7 quantiles, d = clip((CRPS_réf − CRPS_challenger) / échelle, −1, 1), échelle = 10 % de la médiane de référence',
  alpha: 0.05,
  maxDurationDays: 3 * 365,
}

export type MonthlyTotal = { month: string; total: number }

export type QuantileForecast =
  | { status: 'issued'; levels: number[]; quantiles: number[] }
  | { status: 'abstained'; code: 'INSUFFICIENT_EVIDENCE'; reason: string }

/** Linear interpolation between order statistics (Hyndman-Fan type 7). */
export const empiricalQuantile = (sorted: readonly number[], probability: number) => {
  if (sorted.length === 0) throw new RangeError('empty sample')
  const position = (sorted.length - 1) * probability
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  const low = sorted[lower] ?? 0
  const high = sorted[upper] ?? low
  return low + (high - low) * (position - lower)
}

const round2 = (value: number) => Math.round(value * 100) / 100

const ordered = (history: readonly MonthlyTotal[]) =>
  [...history].sort((left, right) => left.month.localeCompare(right.month))

const abstain = (reason: string): QuantileForecast => ({
  status: 'abstained',
  code: 'INSUFFICIENT_EVIDENCE',
  reason,
})

export const forecastTrailingQuantiles = (history: readonly MonthlyTotal[]): QuantileForecast => {
  const { window, minMonths } = HOUSEHOLD_FLOW_MODELS.reference
  const recent = ordered(history).slice(-window)
  if (recent.length < minMonths) {
    return abstain(`${recent.length} mois complets, ${minMonths} requis`)
  }
  const sorted = recent.map(item => item.total).sort((left, right) => left - right)
  return {
    status: 'issued',
    levels: [...HOUSEHOLD_FLOW_LEVELS],
    quantiles: HOUSEHOLD_FLOW_LEVELS.map(level => round2(empiricalQuantile(sorted, level))),
  }
}

export const forecastEwmaResiduals = (history: readonly MonthlyTotal[]): QuantileForecast => {
  const { alpha, minMonths } = HOUSEHOLD_FLOW_MODELS.challenger
  const series = ordered(history).map(item => item.total)
  if (series.length < minMonths) {
    return abstain(`${series.length} mois complets, ${minMonths} requis`)
  }
  let mean = series[0] ?? 0
  const residuals: number[] = []
  for (const value of series.slice(1)) {
    residuals.push(value - mean)
    mean = alpha * value + (1 - alpha) * mean
  }
  const sorted = residuals.sort((left, right) => left - right)
  const quantiles = HOUSEHOLD_FLOW_LEVELS.map(level =>
    round2(Math.max(0, mean + empiricalQuantile(sorted, level)))
  )
  // Quantiles stay non-decreasing after the floor at zero.
  for (let index = 1; index < quantiles.length; index += 1) {
    quantiles[index] = Math.max(quantiles[index] ?? 0, quantiles[index - 1] ?? 0)
  }
  return { status: 'issued', levels: [...HOUSEHOLD_FLOW_LEVELS], quantiles }
}

/** Pre-registered scale of a round: 10 % of the reference median, at least 1 EUR. */
export const comparisonScale = (referenceQuantiles: readonly number[]) =>
  Math.max(1, 0.1 * Math.abs(referenceQuantiles[HOUSEHOLD_FLOW_LEVELS.indexOf(0.5)] ?? 0))

export const scoreQuantileForecast = (input: {
  levels: readonly number[]
  quantiles: readonly number[]
  outcome: number
}) => {
  const lowest = input.quantiles[0] ?? 0
  const highest = input.quantiles.at(-1) ?? 0
  return {
    crps: crpsFromQuantiles(input),
    pinballMedian: pinballLoss({
      quantile: input.quantiles[HOUSEHOLD_FLOW_LEVELS.indexOf(0.5)] ?? 0,
      level: 0.5,
      outcome: input.outcome,
    }),
    covered90: input.outcome >= lowest && input.outcome <= highest ? 1 : 0,
  }
}

export type PairedRound = { referenceCrps: number; challengerCrps: number; scale: number }

/**
 * Sequential comparison of the challenger against the reference. `rejects`
 * is the only evidence of an edge; before it, the status is
 * NO_DEMONSTRATED_EDGE whatever the average looks like.
 */
export const compareForecasters = (
  rounds: readonly PairedRound[],
  alpha = HOUSEHOLD_FLOW_PREREGISTRATION.alpha
) => {
  const process = createEProcess({ bound: 1 })
  let sum = 0
  for (const round of rounds) {
    const difference = Math.max(
      -1,
      Math.min(1, (round.referenceCrps - round.challengerCrps) / round.scale)
    )
    sum += difference
    process.update(difference)
  }
  const rejects = process.rejectsAt(alpha)
  return {
    rounds: rounds.length,
    eValue: Number.isFinite(process.value) ? process.value : Number.MAX_VALUE,
    threshold: 1 / alpha,
    meanScaledImprovement: rounds.length > 0 ? sum / rounds.length : null,
    status: rejects ? ('EDGE_DEMONSTRATED' as const) : ('NO_DEMONSTRATED_EDGE' as const),
  }
}
