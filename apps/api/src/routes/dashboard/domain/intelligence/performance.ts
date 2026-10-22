import type { PerformanceViewDto } from '@finance-os/api-contract/intelligence'
import {
  compareForecasters,
  HOUSEHOLD_FLOW_LEVELS,
  HOUSEHOLD_FLOW_MODELS,
  HOUSEHOLD_FLOW_PREREGISTRATION,
  type PairedRound,
} from '@finance-os/finance-engine/forecast'

/**
 * Performance view (06 §9): what the forecasters actually did on resolved
 * targets, compared under the pre-registered test, and how the decisions were
 * followed. It reports evidence; it never turns averages into a claim.
 */

type Distribution = { kind: string; levels?: number[]; values?: number[] }

export type ForecastRow = {
  id: string
  modelId: string
  modelVersion: string
  status: 'issued' | 'abstained'
  target: Record<string, unknown>
  distribution: Distribution
  baselineForecastId: string | null
}

export type ResolvedRow = {
  id: string
  outcome: { value: number } | { occurred: boolean }
  scores: Record<string, number>
}

export type ModelRow = {
  modelId: string
  version: string
  kind: 'reference' | 'challenger' | 'canary'
  hypothesis: string
  status: string | null
}

const median = (distribution: Distribution) => {
  const index = (HOUSEHOLD_FLOW_LEVELS as readonly number[]).indexOf(0.5)
  return distribution.values && distribution.values.length > index
    ? (distribution.values[index] ?? null)
    : null
}

const mean = (values: number[]) =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length

const round4 = (value: number | null) => (value === null ? null : Math.round(value * 1e4) / 1e4)

export const householdFlowPerformance = (input: {
  forecasts: ForecastRow[]
  resolved: ResolvedRow[]
  models: ModelRow[]
}): PerformanceViewDto['forecasting'][number] => {
  const resolvedById = new Map(input.resolved.map(row => [row.id, row]))
  const modelSummaries = [HOUSEHOLD_FLOW_MODELS.reference, HOUSEHOLD_FLOW_MODELS.challenger].map(
    model => {
      const own = input.forecasts.filter(row => row.modelId === model.modelId)
      const scored = own.flatMap(row => {
        const resolution = resolvedById.get(row.id)
        return resolution && typeof resolution.scores.crps === 'number' ? [resolution.scores] : []
      })
      const registered = input.models.find(
        row => row.modelId === model.modelId && row.version === model.version
      )
      return {
        modelId: model.modelId,
        version: model.version,
        kind: model.kind,
        status: registered?.status ?? 'unregistered',
        hypothesis: model.hypothesis,
        issued: own.filter(row => row.status === 'issued').length,
        abstained: own.filter(row => row.status === 'abstained').length,
        resolved: own.filter(row => resolvedById.has(row.id)).length,
        meanCrps: round4(mean(scored.map(scores => scores.crps ?? 0))),
        coverage90: round4(mean(scored.map(scores => scores.covered90 ?? 0))),
      }
    }
  )

  const rounds: PairedRound[] = []
  const recent: PerformanceViewDto['forecasting'][number]['recent'] = []
  const byId = new Map(input.forecasts.map(row => [row.id, row]))
  for (const challenger of input.forecasts.filter(
    row => row.modelId === HOUSEHOLD_FLOW_MODELS.challenger.modelId
  )) {
    const reference = challenger.baselineForecastId
      ? byId.get(challenger.baselineForecastId)
      : undefined
    if (!reference) continue
    const referenceScores = resolvedById.get(reference.id)
    const challengerScores = resolvedById.get(challenger.id)
    const scale = typeof challenger.target.scaleEur === 'number' ? challenger.target.scaleEur : null
    const outcome =
      referenceScores && 'value' in referenceScores.outcome ? referenceScores.outcome.value : null
    recent.push({
      month: String(challenger.target.month),
      outcome,
      referenceMedian: median(reference.distribution),
      challengerMedian: median(challenger.distribution),
    })
    if (
      scale !== null &&
      typeof referenceScores?.scores.crps === 'number' &&
      typeof challengerScores?.scores.crps === 'number'
    ) {
      rounds.push({
        referenceCrps: referenceScores.scores.crps,
        challengerCrps: challengerScores.scores.crps,
        scale,
      })
    }
  }
  const comparison = compareForecasters(rounds)
  return {
    family: 'household_flows',
    target: 'Sorties des comptes courants du mois (EUR)',
    models: modelSummaries,
    comparison: {
      ...comparison,
      eValue: Math.round(comparison.eValue * 1e4) / 1e4,
      meanScaledImprovement: round4(comparison.meanScaledImprovement),
    },
    preRegistration: HOUSEHOLD_FLOW_PREREGISTRATION,
    recent: recent.slice(-12).reverse(),
  }
}

export const buildPerformanceView = (input: {
  mode: 'demo' | 'admin'
  forecasting: PerformanceViewDto['forecasting']
  counterfactuals?: PerformanceViewDto['counterfactuals']
  alpha: Pick<
    PerformanceViewDto,
    'evidence' | 'portfolio' | 'marketForecasts' | 'research' | 'shadow'
  >
  adherence: {
    episodes: number
    actionableRecommendations: number
    responses: Partial<Record<'executed' | 'modified' | 'not_followed' | 'acknowledged', number>>
  }
}): PerformanceViewDto => {
  const { responses } = input.adherence
  const executed = responses.executed ?? 0
  const modified = responses.modified ?? 0
  const notFollowed = responses.not_followed ?? 0
  const acknowledged = responses.acknowledged ?? 0
  const answered = executed + modified + notFollowed + acknowledged
  const edge = input.forecasting.some(family => family.comparison.status === 'EDGE_DEMONSTRATED')
  return {
    mode: input.mode,
    edgeStatus: edge ? 'EDGE_DEMONSTRATED' : 'NO_DEMONSTRATED_EDGE',
    forecasting: input.forecasting,
    counterfactuals: input.counterfactuals ?? [],
    decisions: {
      episodes: input.adherence.episodes,
      actionableRecommendations: input.adherence.actionableRecommendations,
      executed,
      modified,
      notFollowed,
      acknowledged,
      unanswered: Math.max(0, input.adherence.actionableRecommendations - answered),
    },
    ...input.alpha,
    notes: [
      'Une compétence n’est reconnue que lorsque le test séquentiel préenregistré la démontre. Une moyenne favorable ne suffit pas.',
      'Les prévisions mensuelles demandent des années de mois résolus avant toute conclusion.',
      'Les décisions du cœur ne dépendent d’aucune prévision. Elles suivent la politique, la liquidité et la fiscalité.',
      'Un backtest ou une simulation n’est jamais une preuve prospective : seules les prévisions enregistrées avant leur résultat comptent.',
    ],
  }
}
