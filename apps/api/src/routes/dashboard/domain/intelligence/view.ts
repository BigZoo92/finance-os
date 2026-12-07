import {
  flashClassSchema,
  type FlashItemDto,
  type FlashListDto,
  type InvestmentsDecisionView,
  type RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'
import { addDays, type Recommendation } from '@finance-os/finance-engine/decision'
import type { StoredDecision } from './episode-record'
import { FLASH_BUDGET_EXEMPT, summarizeFlash } from './flash-policy'
import { toMetaView } from './view-meta'

/**
 * Maps one stored decision episode to the Investments page. The page, Flash
 * and the monthly report all read the same episode: nothing here decides,
 * it only arranges what the engine recorded.
 */

export type FlashSummary = InvestmentsDecisionView['flash']

const OWNER_STATUSES = new Set(['executed', 'not_followed', 'modified', 'acknowledged'])

const recommendationStatus = (
  recommendation: Recommendation,
  responses: StoredDecision['responses'],
  today: string
): Pick<RecommendationViewDto, 'status' | 'lastResponseAt'> => {
  const last = responses
    .filter(response => response.recommendationId === recommendation.id)
    .sort((left, right) => left.recordedAt.getTime() - right.recordedAt.getTime())
    .at(-1)
  if (last && OWNER_STATUSES.has(last.response)) {
    return {
      status: last.response as RecommendationViewDto['status'],
      lastResponseAt: last.recordedAt.toISOString(),
    }
  }
  if (recommendation.timing.notAfter && recommendation.timing.notAfter < today) {
    return { status: 'expired', lastResponseAt: null }
  }
  return { status: 'open', lastResponseAt: null }
}

export const toInvestmentsView = (input: {
  mode: 'demo' | 'admin'
  stored: StoredDecision
  flash: FlashSummary
  today: string
}): InvestmentsDecisionView => {
  const { episode, recommendations, responses } = input.stored
  const venues = new Map(episode.inputs.venues.map(venue => [venue.id, venue]))
  const toView = (recommendation: Recommendation): RecommendationViewDto => ({
    ...recommendation,
    ...recommendationStatus(recommendation, responses, input.today),
  })
  const urgency = (account: { recommendations: RecommendationViewDto[] }) =>
    Math.min(...account.recommendations.map(rec => rec.priority), Number.POSITIVE_INFINITY)
  const accounts = episode.inputs.accounts
    .map(account => {
      const holdings = episode.inputs.holdings.filter(holding => holding.accountId === account.id)
      const known = holdings.filter(holding => holding.valueEur !== null)
      const venue = account.venueId ? venues.get(account.venueId) : undefined
      return {
        accountId: account.id,
        wrapper: account.wrapper,
        displayName: account.displayName,
        venueName: account.venueId ? (venue?.name ?? account.venueId) : null,
        venueStatus: account.venueId ? (venue?.authorization ?? 'unknown') : null,
        executionMode: 'human' as const,
        // Unknown when every line lacks a price; an empty account is worth 0.
        valueEur:
          holdings.length === 0
            ? 0
            : known.length === 0
              ? null
              : Math.round(known.reduce((sum, holding) => sum + (holding.valueEur ?? 0), 0) * 100) /
                100,
        recommendations: recommendations.filter(rec => rec.accountId === account.id).map(toView),
      }
    })
    .sort(
      (left, right) =>
        urgency(left) - urgency(right) ||
        (right.valueEur ?? 0) - (left.valueEur ?? 0) ||
        left.accountId.localeCompare(right.accountId)
    )
  const reviewDates = recommendations.map(rec => rec.reviewAt).sort()
  return {
    mode: input.mode,
    status: 'ready',
    episode: {
      id: episode.id,
      hash: episode.hash,
      kind: episode.kind,
      decidedAt: episode.decidedAt.toISOString(),
      asOf: episode.inputs.asOf,
      knowledgeWatermark: episode.knowledgeWatermark.toISOString(),
    },
    nextReview: reviewDates[0] ?? addDays(episode.inputs.asOf, 30),
    headline: episode.decision.headline,
    capital: episode.decision.capital,
    accounts,
    general: recommendations.filter(rec => rec.accountId === null).map(toView),
    withdrawn: episode.decision.withdrawn,
    exposures: episode.decision.exposures,
    notRecommended: episode.candidates.filter(candidate => !candidate.accepted),
    riskGate: episode.riskGate,
    dataQuality: episode.dataQuality,
    flash: input.flash,
    selfEvaluation: {
      edgeStatus: 'NO_DEMONSTRATED_EDGE',
      note: 'Aucune compétence de prévision n’est démontrée : les décisions du cœur suivent la politique, la liquidité et la fiscalité, sans pari sur les marchés.',
    },
    meta: toMetaView(input.stored),
    narrative: input.stored.narrative ?? null,
    provenance: {
      engineVersion: episode.decision.engineVersion,
      policyVersionId: episode.policyVersionId,
      policyApprovedBy: episode.inputs.policy.approvedBy,
      rules: episode.rules,
    },
  }
}

export const emptyInvestmentsView = (
  mode: 'demo' | 'admin',
  flash: FlashSummary
): InvestmentsDecisionView => ({
  mode,
  status: 'no_episode',
  episode: null,
  nextReview: null,
  headline: {
    verdict: 'ABSTAIN',
    text: 'Aucune décision n’a encore été calculée : lancez un premier cycle de décision.',
  },
  capital: {
    financialWealthEur: 0,
    liquidEur: 0,
    bufferTargetEur: null,
    bufferMonths: null,
    investableEur: null,
    deficitEur: null,
  },
  accounts: [],
  general: [],
  withdrawn: [],
  exposures: { byWrapper: [], byAssetClass: [], cryptoWeight: 0, largestLines: [] },
  notRecommended: [],
  riskGate: { passed: true, checks: [] },
  dataQuality: { score: 0, issues: ['aucune décision calculée'], staleRules: [] },
  flash,
  selfEvaluation: {
    edgeStatus: 'NO_DEMONSTRATED_EDGE',
    note: 'Aucune compétence de prévision n’est démontrée.',
  },
  meta: null,
  provenance: { engineVersion: '', policyVersionId: null, policyApprovedBy: null, rules: [] },
})

export type FlashRow = {
  id: string
  episodeId: string | null
  dedupeKey: string
  flashClass: FlashItemDto['flashClass']
  severity: FlashItemDto['severity']
  state: string
  suppressionReason: string | null
  payload: Record<string, unknown>
  deadline: Date | null
  createdAt: Date
}

export const toFlashItem = (row: FlashRow): FlashItemDto => ({
  id: row.id,
  flashClass: row.flashClass,
  severity: row.severity,
  state: row.state,
  title:
    typeof row.payload.summary === 'string'
      ? row.payload.summary
      : typeof row.payload.text === 'string'
        ? row.payload.text
        : row.flashClass,
  deadline: row.deadline ? row.deadline.toISOString().slice(0, 10) : null,
  createdAt: row.createdAt.toISOString(),
  episodeId: row.episodeId,
  suppressionReason: row.suppressionReason,
})

/** Every recent alert, newest first as stored, with the month's budget and its exemptions. */
export const toFlashList = (input: {
  mode: FlashListDto['mode']
  rows: FlashRow[]
  now: Date
}): FlashListDto => {
  const summary = summarizeFlash(input.rows, input.now)
  return {
    mode: input.mode,
    items: input.rows.map(toFlashItem),
    budgetUsedThisMonth: summary.budgetUsedThisMonth,
    budgetMonthly: summary.budgetMonthly,
    budgetExemptClasses: flashClassSchema.options.filter(flashClass =>
      FLASH_BUDGET_EXEMPT.has(flashClass)
    ),
  }
}
