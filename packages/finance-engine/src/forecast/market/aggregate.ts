import { averageQuantiles, quantileAt } from './distribution'
import type {
  AggregatedForecast,
  EvidenceLevel,
  ForecastModelFamily,
  MarketForecast,
} from './types'

/**
 * Meta-model (alphafabric/01_DESIGN.md AF-05). Until a challenger passes its
 * pre-registered gate, the aggregate IS the reference: no tilt. A promoted
 * member enters the quantile average with the weight governance gave it
 * (shrunk, never learned from recent trades); everything else is shadow and
 * only contributes to the disagreement diagnostic, never to the aggregate.
 */

export type ModelStanding = {
  readonly modelId: string
  readonly family: ForecastModelFamily
  readonly evidenceLevel: EvidenceLevel
  /** Weight relative to the reference (1); only read for PROMOTED models. */
  readonly weight: number
}

const EVIDENCE_ORDER: readonly EvidenceLevel[] = [
  'NONE',
  'DEMOTED',
  'BACKTEST_ONLY',
  'SHADOW',
  'PROMOTED',
]

const median = (forecast: MarketForecast) =>
  forecast.distribution ? quantileAt(forecast.distribution, 0.5) : null

const interquartile = (distribution: NonNullable<MarketForecast['distribution']>) =>
  quantileAt(distribution, 0.75) - quantileAt(distribution, 0.25)

/**
 * Aggregates the forecasts of one instrument and horizon. Returns null when
 * the reference did not issue (the decision layer then abstains on market
 * views for this instrument).
 */
export const aggregateForecasts = ({
  forecasts,
  referenceModelId,
  standings,
}: {
  readonly forecasts: readonly MarketForecast[]
  readonly referenceModelId: string
  readonly standings: ReadonlyMap<string, ModelStanding>
}): AggregatedForecast | null => {
  const reference = forecasts.find(forecast => forecast.modelId === referenceModelId)
  if (!reference?.distribution) return null
  const promoted = forecasts.filter(
    forecast =>
      forecast.modelId !== referenceModelId &&
      forecast.distribution !== null &&
      standings.get(forecast.modelId)?.evidenceLevel === 'PROMOTED' &&
      (standings.get(forecast.modelId)?.weight ?? 0) > 0
  )
  const members = [
    { forecast: reference, weight: 1 },
    ...promoted.map(forecast => ({
      forecast,
      weight: standings.get(forecast.modelId)?.weight ?? 0,
    })),
  ]
  const aggregate =
    members.length === 1
      ? reference.distribution
      : averageQuantiles(
          members.map(member => ({
            distribution: member.forecast.distribution as NonNullable<
              MarketForecast['distribution']
            >,
            weight: member.weight,
          }))
        )

  const medians = forecasts.flatMap(forecast => {
    const value = median(forecast)
    return value === null ? [] : [value]
  })
  const centre = medians.reduce((sum, value) => sum + value, 0) / Math.max(1, medians.length)
  const disagreement =
    medians.length < 2
      ? 0
      : Math.sqrt(
          medians.reduce((sum, value) => sum + (value - centre) ** 2, 0) / (medians.length - 1)
        )
  const referenceSpread = interquartile(reference.distribution)

  const challengerLevels = forecasts
    .filter(forecast => forecast.modelId !== referenceModelId)
    .map(forecast => standings.get(forecast.modelId)?.evidenceLevel ?? 'NONE')
  const evidenceLevel = challengerLevels.reduce<EvidenceLevel>(
    (best, level) => (EVIDENCE_ORDER.indexOf(level) > EVIDENCE_ORDER.indexOf(best) ? level : best),
    'NONE'
  )
  const challengerWeight = members.slice(1).reduce((sum, member) => sum + member.weight, 0)

  return {
    instrumentId: reference.instrumentId,
    horizon: reference.horizon,
    knowledgeCutoff: reference.knowledgeCutoff,
    reference: reference.distribution,
    aggregate,
    members: members.map(member => ({
      modelId: member.forecast.modelId,
      version: member.forecast.modelVersion,
      weight: member.weight,
    })),
    modelDisagreement: disagreement,
    modelUncertainty: referenceSpread > 0 ? interquartile(aggregate) / referenceSpread : 1,
    evidenceLevel,
    alphaTiltWeight: challengerWeight / (1 + challengerWeight),
    dataQuality: reference.diagnostics.dataQuality,
  }
}
