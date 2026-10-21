import { addDays, formatEur, formatPct, WRAPPER_LABELS } from '../format'
import type { DecisionOutput, Recommendation } from '../types'
import type { CandidateEvaluation, MetaDecision, PrimitiveAction } from './types'

/**
 * Turns the meta decision into the recommendations every surface reads.
 * Where the Wealth Core's own proposal won, its recommendations stay as they
 * are, enriched with the comparison; where another candidate won (parking,
 * keeping the cash, holding a line, half or staged plans, another wrapper),
 * the core's recommendations of that resource are replaced by the winner's
 * primitives. Doing nothing is a recommendation too (WAIT or HOLD), with its
 * reason. Recommendations outside any compared resource are untouched.
 */

const main = (evaluation: Pick<CandidateEvaluation, 'metrics'>) =>
  evaluation.metrics[evaluation.metrics.length - 1]

const comparisonLines = (winner: CandidateEvaluation, doNothingLabel = 'ne rien faire') => {
  const metrics = main(winner)
  if (!metrics) return []
  const gain = metrics.deltaCeEur
  return [
    `Équivalent certain à ${metrics.horizon} : ${gain >= 0 ? '+' : ''}${formatEur(gain)} par rapport à « ${doNothingLabel} » (± ${formatEur(metrics.deltaCeStdErrEur)} d’erreur de simulation), après frais et impôts.`,
    `Pire 5 % des scénarios (CVaR) : ${formatEur(metrics.cvar95Eur)} ; probabilité de perte : ${formatPct(metrics.probLoss, 0)}.`,
  ]
}

const rejectedOf = (
  resourceCandidates: readonly CandidateEvaluation[],
  winner: CandidateEvaluation
) =>
  resourceCandidates
    .filter(candidate => candidate !== winner && candidate.kind !== 'DO_NOTHING')
    .map(candidate => ({
      action: candidate.label,
      deltaCeNetEur: main(candidate)?.deltaCeEur ?? null,
      reason: candidate.rejectionReason ?? candidate.violations.join(' ; '),
    }))

const metaRecommendation = (
  meta: MetaDecision,
  winner: CandidateEvaluation,
  base: Omit<
    Recommendation,
    | 'why'
    | 'alternativesRejected'
    | 'expectedImpact'
    | 'attribution'
    | 'confidence'
    | 'flash'
    | 'invalidation'
    | 'priceGuard'
    | 'sizing'
    | 'abstentionCode'
    | 'executionMode'
    | 'reviewAt'
    | 'book'
  > & {
    book?: Recommendation['book']
    why?: string[]
    reviewAt?: string
  },
  resourceCandidates: readonly CandidateEvaluation[],
  asOf: string
): Recommendation => ({
  book: base.book ?? 'core',
  ...base,
  why: [...(base.why ?? []), ...comparisonLines(winner)],
  attribution: [],
  expectedImpact: {
    deltaCeNetEur: Math.round((main(winner)?.deltaCeEur ?? 0) * 100) / 100,
    deltaCeSeEur: Math.round((main(winner)?.deltaCeStdErrEur ?? 0) * 100) / 100,
    taxEur: Math.round(winner.taxesEur * 100) / 100,
    feesEur: Math.round(winner.feesEur * 100) / 100,
  },
  confidence: { kind: 'not_applicable' },
  risks: [
    ...base.risks,
    ...(meta.evidence.alphaTiltApplied
      ? []
      : ['Aucune prévision de rendement n’incline ce choix : distribution de référence M0.']),
  ],
  invalidation: [],
  alternativesRejected: rejectedOf(resourceCandidates, winner),
  abstentionCode: null,
  executionMode: 'human',
  priceGuard: null,
  sizing: null,
  flash: null,
  reviewAt: base.reviewAt ?? addDays(asOf, 30),
})

const primitiveSummary = (primitive: PrimitiveAction) => {
  const wrapper = WRAPPER_LABELS[primitive.wrapper] ?? primitive.wrapper
  switch (primitive.action) {
    case 'PARK':
      return primitive.opensAccount
        ? `Ouvrir un ${wrapper} et y verser ${formatEur(primitive.amountEur)}.`
        : `Verser ${formatEur(primitive.amountEur)} sur le ${wrapper}.`
    case 'BUY':
    case 'ADD':
    case 'CONTRIBUTE':
      return `Acheter pour ${formatEur(primitive.amountEur)} de ${primitive.instrumentName ?? primitive.instrumentId} (${wrapper})${primitive.timing === 'staged_3_months' ? ', ce mois-ci (premier tiers d’un plan étalé sur 3 mois)' : ''}.`
    default:
      return `Vendre pour ${formatEur(primitive.amountEur)} de ${primitive.instrumentName ?? primitive.instrumentId} (${wrapper}).`
  }
}

/** Merges primitives of the same action, account and instrument (funding split over several sources). */
const mergePrimitives = (primitives: readonly PrimitiveAction[]) => {
  const merged = new Map<string, PrimitiveAction>()
  for (const primitive of primitives) {
    const key = `${primitive.action}|${primitive.accountId}|${primitive.instrumentId ?? ''}|${primitive.timing}`
    const current = merged.get(key)
    merged.set(
      key,
      current ? { ...current, amountEur: current.amountEur + primitive.amountEur } : primitive
    )
  }
  return [...merged.values()]
}

export const applyMetaDecision = (
  output: DecisionOutput,
  meta: MetaDecision,
  asOf: string
): DecisionOutput => {
  const byResource = new Map<string, CandidateEvaluation[]>()
  for (const candidate of meta.candidates) {
    if (candidate.kind === 'DO_NOTHING') continue
    byResource.set(candidate.resource, [...(byResource.get(candidate.resource) ?? []), candidate])
  }
  const replaced = new Set<string>()
  const added: Recommendation[] = []
  const enriched = new Map<
    string,
    Pick<Recommendation, 'why' | 'alternativesRejected' | 'expectedImpact'>
  >()

  for (const [resource, candidates] of byResource) {
    const winner = candidates.find(candidate => candidate.status === 'selected')
    if (!winner) continue
    const coreIds = new Set(candidates.flatMap(candidate => candidate.coreRecommendationIds))
    if (winner.kind === 'CORE_PLAN' || winner.kind === 'CORE_ACTION') {
      // The core's proposal won: keep it, add the comparison.
      for (const id of winner.coreRecommendationIds) {
        const recommendation = output.recommendations.find(rec => rec.id === id)
        if (!recommendation) continue
        enriched.set(id, {
          why: [...recommendation.why, ...comparisonLines(winner)],
          alternativesRejected: [
            ...recommendation.alternativesRejected,
            ...rejectedOf(candidates, winner),
          ],
          expectedImpact: {
            ...recommendation.expectedImpact,
            deltaCeNetEur: Math.round((main(winner)?.deltaCeEur ?? 0) * 100) / 100,
            deltaCeSeEur: Math.round((main(winner)?.deltaCeStdErrEur ?? 0) * 100) / 100,
            feesEur: Math.round(winner.feesEur * 100) / 100,
          },
        })
      }
      continue
    }
    for (const id of coreIds) replaced.add(id)
    if (winner.kind === 'KEEP_CASH' || winner.kind === 'HOLD') {
      const sale = winner.kind === 'HOLD'
      const coreRec = output.recommendations.find(rec => coreIds.has(rec.id))
      added.push(
        metaRecommendation(
          meta,
          winner,
          {
            id: `meta:${winner.kind}:${resource}`,
            action: sale ? 'HOLD' : 'WAIT',
            priority: coreRec?.priority ?? 60,
            accountId: coreRec?.accountId ?? null,
            wrapper: coreRec?.wrapper ?? null,
            instrument: sale ? (coreRec?.instrument ?? null) : null,
            amountEur: null,
            timing: {
              mode: 'on_condition',
              notAfter: null,
              condition: 'prochaine revue mensuelle',
            },
            summary: sale
              ? `Conserver ${coreRec?.instrument?.name ?? 'la ligne'} : la vente proposée ne bat pas le statu quo après impôts.`
              : 'Garder l’excédent en liquidités ce mois-ci : aucun placement ne bat l’attente au-delà du seuil.',
            why: [
              'Ne rien faire est une décision : toutes les alternatives ont été chiffrées et aucune ne dépasse le seuil (gain minimal de la politique et deux erreurs-types de simulation).',
            ],
            risks: [],
          },
          candidates,
          asOf
        )
      )
      continue
    }
    for (const [index, primitive] of mergePrimitives(winner.primitives).entries()) {
      added.push(
        metaRecommendation(
          meta,
          winner,
          {
            id: `meta:${winner.kind}:${resource}:${index}`,
            book: primitive.book,
            action: primitive.action,
            priority: 40 + index,
            accountId: primitive.accountId.startsWith('virtual:') ? null : primitive.accountId,
            wrapper: primitive.wrapper,
            instrument: primitive.instrumentId
              ? {
                  id: primitive.instrumentId,
                  name: primitive.instrumentName ?? primitive.instrumentId,
                  isin: primitive.instrumentId.startsWith('isin:')
                    ? primitive.instrumentId.slice(5)
                    : null,
                }
              : null,
            amountEur: Math.round(primitive.amountEur * 100) / 100,
            timing: {
              mode: primitive.timing === 'staged_3_months' ? 'staged' : 'now',
              notAfter: addDays(asOf, 7),
              condition: null,
            },
            summary: primitiveSummary(primitive),
            why: [`Choix retenu parmi ${candidates.length} options comparées : ${winner.label}.`],
            risks: [],
          },
          candidates,
          asOf
        )
      )
    }
  }

  const recommendations = [
    ...output.recommendations
      .filter(recommendation => !replaced.has(recommendation.id))
      .map(recommendation => {
        const extra = enriched.get(recommendation.id)
        return extra ? { ...recommendation, ...extra } : recommendation
      }),
    ...added,
  ].sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1))

  const acting = recommendations.some(rec => !['WAIT', 'HOLD', 'ABSTAIN'].includes(rec.action))
  const headline =
    output.headline.verdict === 'URGENT' || output.headline.verdict === 'ABSTAIN' || acting
      ? output.headline
      : {
          verdict: 'HOLD' as const,
          text: 'Ne rien faire est la meilleure décision ce mois-ci : aucune action ne bat le statu quo après frais, impôts et risque.',
        }
  return { ...output, headline, recommendations }
}
