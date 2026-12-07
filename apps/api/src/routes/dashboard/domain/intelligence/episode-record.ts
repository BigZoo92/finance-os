import type { DecisionEpisodeInput } from '@finance-os/db/decision'
import type {
  DecisionInput,
  DecisionOutput,
  Recommendation,
} from '@finance-os/finance-engine/decision'
import type { MetaDecision } from '@finance-os/finance-engine/decision/meta-engine'

/** The meta engine's full CandidateSet and comparison, with the forecast ids it read. */
/** What a meta decision stood on, frozen with it (absent on episodes before it existed). */
export type MetaDecisionContext = {
  regime: {
    asOf: string
    modelVersion: string
    mostLikely: string
    probabilities: Readonly<Record<string, number>>
    volatilityScale: number
    outOfDistribution: boolean
  } | null
  /** Every model@version whose forecast entered the decision. */
  models: string[]
  /** Evidence level of each model@horizon at decision time. */
  standings: Record<string, string>
  promotedStrategies: string[]
}

export type StoredMetaDecision = MetaDecision & {
  forecastIds: string[]
  context?: MetaDecisionContext
}

/**
 * One decision episode as written to the hash-chained journal and read back
 * by every surface (web, Flash, monthly report). Recommendation ids are the
 * engine's subject ids prefixed by the episode id, so they are unique across
 * episodes while the subject stays comparable from one episode to the next.
 */

export type WithdrawnRecommendation = {
  recommendationId: string
  action: Recommendation['action']
  summary: string
  reason: string
}

export type StoredDecisionBody = Pick<
  DecisionOutput,
  'headline' | 'capital' | 'exposures' | 'engineVersion'
> & {
  withdrawn: WithdrawnRecommendation[]
  recommendationCount: number
  /** Stable digest of what the owner would be told; unchanged digest = no new episode. */
  fingerprint: string
  taxRuleSetId: string | null
  /** Absent when the core decided alone (no market data, no forecast, or an error). */
  meta?: StoredMetaDecision
}

export type StoredDecision = {
  episode: {
    id: string
    hash: string
    kind: 'cycle' | 'flash' | 'replay'
    decidedAt: Date
    knowledgeWatermark: Date
    policyVersionId: number | null
    rules: Array<{ ruleKey: string; version: number }>
    inputs: DecisionInput
    decision: StoredDecisionBody
    candidates: DecisionOutput['candidates']
    riskGate: DecisionOutput['riskGate']
    dataQuality: DecisionOutput['dataQuality']
  }
  recommendations: Recommendation[]
  responses: Array<{ recommendationId: string; response: string; recordedAt: Date }>
  /** Latest narrative that passed verification, if any. */
  narrative?: { text: string; producer: 'template' | 'llm'; model: string | null } | null
}

/** Engine subject id of a stored recommendation id (`<episode>:<subject>`). */
export const subjectOf = (recommendationId: string, episodeId: string) =>
  recommendationId.startsWith(`${episodeId}:`)
    ? recommendationId.slice(episodeId.length + 1)
    : recommendationId

const ACTIONABLE = new Set(['ABSTAIN', 'HOLD'])

export const isActionable = (recommendation: Pick<Recommendation, 'action'>) =>
  !ACTIONABLE.has(recommendation.action)

/**
 * Open recommendations of the previous episode whose subject the new decision
 * no longer carries at all. A subject still present, even suspended on a stale
 * price, is not withdrawn; an answered recommendation is no longer open.
 */
export const withdrawnRecommendations = (
  previous: StoredDecision | null,
  output: Pick<DecisionOutput, 'recommendations'>
): WithdrawnRecommendation[] => {
  if (!previous) return []
  const current = new Set(output.recommendations.map(rec => rec.id))
  const answered = new Set(previous.responses.map(response => response.recommendationId))
  return previous.recommendations
    .filter(isActionable)
    .filter(rec => !answered.has(rec.id))
    .filter(rec => !current.has(subjectOf(rec.id, previous.episode.id)))
    .map(rec => ({
      recommendationId: rec.id,
      action: rec.action,
      summary: rec.summary,
      reason: 'La situation a changé : cette recommandation ne s’applique plus.',
    }))
}

/** What the owner would be told, without timestamps: decides whether a run is news. */
export const decisionFingerprintMaterial = (output: DecisionOutput) => ({
  verdict: output.headline.verdict,
  recommendations: output.recommendations.map(recommendation => ({
    id: recommendation.id,
    action: recommendation.action,
    amountEur: recommendation.amountEur,
    deadline: recommendation.flash?.deadline ?? null,
  })),
  issues: output.dataQuality.issues,
})

export const toEpisodeRecord = (params: {
  id: string
  kind: 'cycle' | 'flash' | 'replay'
  trigger: Record<string, unknown>
  input: DecisionInput
  output: DecisionOutput
  rules: Array<{ ruleKey: string; version: number }>
  householdProfileVersionId: number | null
  codeCommit: string | null
  withdrawn: WithdrawnRecommendation[]
  fingerprint: string
  taxRuleSetId: string | null
  meta?: StoredMetaDecision
}): DecisionEpisodeInput => {
  const { output } = params
  const body: StoredDecisionBody = {
    engineVersion: output.engineVersion,
    headline: output.headline,
    capital: output.capital,
    exposures: output.exposures,
    withdrawn: params.withdrawn,
    recommendationCount: output.recommendations.length,
    fingerprint: params.fingerprint,
    taxRuleSetId: params.taxRuleSetId,
    ...(params.meta ? { meta: params.meta } : {}),
  }
  return {
    id: params.id,
    kind: params.kind,
    trigger: params.trigger,
    decidedAt: new Date(params.input.decidedAt),
    knowledgeWatermark: new Date(params.input.knowledgeWatermark),
    engineVersion: output.engineVersion,
    codeCommit: params.codeCommit,
    policyVersionId: params.input.policy.id,
    householdProfileVersionId: params.householdProfileVersionId,
    rules: params.rules,
    inputs: params.input,
    candidates: output.candidates,
    decision: body,
    riskGate: output.riskGate,
    dataQuality: output.dataQuality,
    recommendations: output.recommendations.map(recommendation => {
      const id = `${params.id}:${recommendation.id}`
      return {
        id,
        book: recommendation.book,
        action: recommendation.action,
        wrapper: recommendation.wrapper,
        accountId: recommendation.accountId,
        instrumentId: recommendation.instrument?.id ?? null,
        amountEur: recommendation.amountEur === null ? null : String(recommendation.amountEur),
        priority: recommendation.priority,
        payload: { ...recommendation, id },
        reviewAt: recommendation.reviewAt,
        expiresAt: recommendation.timing.notAfter
          ? new Date(`${recommendation.timing.notAfter}T23:59:59.000Z`)
          : null,
      }
    }),
  }
}

type EpisodeRow = {
  id: string
  hash: string
  kind: 'cycle' | 'flash' | 'replay'
  decidedAt: Date
  knowledgeWatermark: Date
  policyVersionId: number | null
  rules: Array<{ ruleKey: string; version: number }>
  inputs: Record<string, unknown>
  decision: Record<string, unknown>
  candidates: unknown[]
  riskGate: Record<string, unknown>
  dataQuality: Record<string, unknown>
}

/** Reads a stored episode back into the shapes the engine produced (our own rows). */
export const fromEpisodeRows = (
  episode: EpisodeRow,
  recommendations: Array<{ payload: Record<string, unknown>; priority: number; id: string }>,
  responses: StoredDecision['responses']
): StoredDecision => ({
  episode: {
    id: episode.id,
    hash: episode.hash,
    kind: episode.kind,
    decidedAt: episode.decidedAt,
    knowledgeWatermark: episode.knowledgeWatermark,
    policyVersionId: episode.policyVersionId,
    rules: episode.rules,
    inputs: episode.inputs as DecisionInput,
    decision: episode.decision as StoredDecisionBody,
    candidates: episode.candidates as DecisionOutput['candidates'],
    riskGate: episode.riskGate as DecisionOutput['riskGate'],
    dataQuality: episode.dataQuality as DecisionOutput['dataQuality'],
  },
  recommendations: [...recommendations]
    .sort((left, right) => left.priority - right.priority || left.id.localeCompare(right.id))
    .map(row => row.payload as Recommendation),
  responses,
})
