import { addDays, formatEur, formatPct, WRAPPER_LABELS } from '../format'
import type { AbstentionCode, DecisionOutput, Recommendation } from '../types'
import type {
  CandidateEvaluation,
  DecisionAbstention,
  MetaDecision,
  PrimitiveAction,
} from './types'

/**
 * Turns the meta decision into the recommendations every surface reads.
 * Where the Wealth Core's own proposal won, its recommendations stay as they
 * are, enriched with the comparison; where another candidate won (parking,
 * keeping the cash, holding a line, half or staged plans, another wrapper),
 * the core's recommendations of that resource are replaced by the winner's
 * primitives. Doing nothing is a recommendation too (WAIT or HOLD), with its
 * reason; when an apparent gain did not survive the economic uncertainty it is
 * an explicit abstention (ABSTAIN) that says what was proposed and why it is
 * held back. Recommendations outside any compared resource are untouched.
 */

const main = (evaluation: Pick<CandidateEvaluation, 'metrics'>) =>
  evaluation.metrics[evaluation.metrics.length - 1]

/** Whole euros below 100 €, then 5 € and 10 € beyond 1 000 €: no false precision. */
const roughEur = (value: number) => {
  const size = Math.abs(value)
  const step = size >= 1_000 ? 10 : size >= 100 ? 5 : 1
  return formatEur(Math.round(value / step) * step)
}
const signed = (value: number) => `${value >= 0 ? '+' : ''}${roughEur(value)}`

/** Expected gain over doing nothing: predictive under the robust rule, plug-in otherwise. */
const expectedGain = (evaluation: CandidateEvaluation) =>
  evaluation.robustness?.predictiveDeltaCeEur ?? main(evaluation)?.deltaCeEur ?? 0

const HORIZON_LABEL: Readonly<Record<string, string>> = {
  '3m': '3 mois',
  '1y': '1 an',
  '63s': '3 mois',
  '252s': '1 an',
}

const comparisonLines = (winner: CandidateEvaluation, doNothingLabel = 'ne rien faire') => {
  const metrics = main(winner)
  // Keeping the cash or the line is doing nothing: there is no gain to compare.
  if (!metrics || winner.kind === 'KEEP_CASH' || winner.kind === 'HOLD') return []
  const horizon = HORIZON_LABEL[metrics.horizon] ?? metrics.horizon
  const robust = winner.robustness
  if (!robust) {
    const gain = metrics.deltaCeEur
    return [
      `Équivalent certain à ${horizon} : ${gain >= 0 ? '+' : ''}${formatEur(gain)} par rapport à « ${doNothingLabel} » (± ${formatEur(metrics.deltaCeStdErrEur)} d’erreur de simulation), après frais et impôts.`,
      `Pire 5 % des scénarios (CVaR) : ${formatEur(metrics.cvar95Eur)}, probabilité de perte ${formatPct(metrics.probLoss, 0)}.`,
    ]
  }
  return [
    `Gain attendu à ${horizon} : ${signed(robust.predictiveDeltaCeEur)} d’équivalent certain par rapport à « ${doNothingLabel} », après frais et impôts. Fourchette plausible de ${signed(robust.parameterLowerEur)} à ${signed(robust.parameterUpperEur)} selon les rendements et volatilités possibles. Une simulation n’est pas une promesse.`,
    ...(robust.worstModel
      ? [
          `Sous le modèle de prévision plausible le plus défavorable (${robust.worstModel.modelId}) : ${signed(robust.worstModel.deltaCeEur)}.`,
        ]
      : []),
    `Pire 5 % des scénarios (CVaR) : ${roughEur(metrics.cvar95Eur)}, ${roughEur(robust.downsideCvar95Eur)} avec des paramètres défavorables, probabilité de perte ${formatPct(metrics.probLoss, 0)}.`,
  ]
}

const impactOf = (
  winner: CandidateEvaluation,
  level: number
): Pick<Recommendation['expectedImpact'], 'deltaCeNetEur' | 'deltaCeSeEur'> &
  Partial<Pick<Recommendation['expectedImpact'], 'range' | 'robustLowerEur'>> => {
  const robust = winner.robustness
  const round = (value: number) => Math.round(value * 100) / 100
  return {
    deltaCeNetEur: round(expectedGain(winner)),
    deltaCeSeEur: round(main(winner)?.deltaCeStdErrEur ?? 0),
    ...(robust
      ? {
          range: {
            lowerEur: round(robust.parameterLowerEur),
            upperEur: round(robust.parameterUpperEur),
            level,
          },
          robustLowerEur: round(robust.robustLowerEur),
        }
      : {}),
  }
}

const rejectedOf = (
  resourceCandidates: readonly CandidateEvaluation[],
  winner: CandidateEvaluation
) =>
  resourceCandidates
    .filter(candidate => candidate !== winner && candidate.kind !== 'DO_NOTHING')
    .map(candidate => ({
      action: candidate.label,
      deltaCeNetEur: main(candidate) ? Math.round(expectedGain(candidate) * 100) / 100 : null,
      reason: (candidate.rejectionReason ?? candidate.violations.join(', ')).replaceAll(
        ' ; ',
        ', '
      ),
    }))

const ABSTENTION_CODE: Record<DecisionAbstention['code'], AbstentionCode> = {
  PARAMETER_UNCERTAINTY: 'INSUFFICIENT_EVIDENCE',
  MODEL_DISAGREEMENT: 'MODEL_DISAGREEMENT',
  TAIL_RISK: 'TAIL_RISK',
}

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
    abstentionCode?: AbstentionCode | null
    invalidation?: Recommendation['invalidation']
  },
  resourceCandidates: readonly CandidateEvaluation[],
  asOf: string
): Recommendation => ({
  book: base.book ?? 'core',
  ...base,
  why: [...(base.why ?? []), ...comparisonLines(winner)],
  attribution: [],
  expectedImpact: {
    ...impactOf(winner, meta.rule?.quantile ?? 0.1),
    taxEur: Math.round(winner.taxesEur * 100) / 100,
    feesEur: Math.round(winner.feesEur * 100) / 100,
  },
  basis:
    base.basis ?? (winner.origin === 'satellite_promoted' ? 'promoted_strategy' : 'model_informed'),
  confidence: { kind: 'not_applicable' },
  risks: [
    ...base.risks,
    ...(meta.evidence.alphaTiltApplied
      ? []
      : ['Aucune prévision de rendement n’incline ce choix : distribution de référence M0.']),
  ],
  invalidation: base.invalidation ?? [],
  alternativesRejected: rejectedOf(resourceCandidates, winner),
  abstentionCode: base.abstentionCode ?? null,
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

const robustInvalidation = (abstention: DecisionAbstention) => [
  {
    predicate: 'robust_gain_above_threshold',
    description: `Revoir si le gain dans le cas plausible défavorable dépasse le gain minimal de ${formatEur(abstention.minimumGainEur)} (aujourd’hui ${signed(abstention.robustLowerEur)}).`,
  },
]

export const applyMetaDecision = (
  output: DecisionOutput,
  meta: MetaDecision,
  asOf: string
): DecisionOutput => {
  const level = meta.rule?.quantile ?? 0.1
  const robustRule = meta.rule?.kind === 'robust'
  const byResource = new Map<string, CandidateEvaluation[]>()
  for (const candidate of meta.candidates) {
    if (candidate.kind === 'DO_NOTHING') continue
    byResource.set(candidate.resource, [...(byResource.get(candidate.resource) ?? []), candidate])
  }
  const abstentionOf = new Map((meta.abstentions ?? []).map(item => [item.resource, item]))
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
            ...impactOf(winner, level),
            feesEur: Math.round(winner.feesEur * 100) / 100,
          },
        })
      }
      continue
    }
    for (const id of coreIds) replaced.add(id)
    if (winner.kind === 'KEEP_CASH' || winner.kind === 'HOLD') {
      const sale = winner.kind === 'HOLD'
      const coreRecs = output.recommendations.filter(rec => coreIds.has(rec.id))
      const coreRec = coreRecs[0]
      const abstention = abstentionOf.get(resource)
      const subject = sale ? (coreRec?.instrument?.name ?? 'la ligne') : 'l’excédent'
      added.push(
        metaRecommendation(
          meta,
          winner,
          {
            id: `meta:${winner.kind}:${resource}`,
            action: abstention ? 'ABSTAIN' : sale ? 'HOLD' : 'WAIT',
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
            summary: abstention
              ? `Abstention : ${sale ? `conserver ${subject}` : 'garder l’excédent en liquidités'} ce mois-ci. « ${abstention.candidateLabel} » rapporterait ${signed(abstention.predictiveDeltaCeEur)} en espérance, mais ${signed(abstention.robustLowerEur)} seulement dans le cas plausible défavorable.`
              : sale
                ? `Conserver ${subject} : la vente proposée ne bat pas le statu quo après impôts.`
                : 'Garder l’excédent en liquidités ce mois-ci : aucun placement ne bat l’attente au-delà du seuil.',
            why: abstention
              ? [
                  `Abstention (${abstention.code === 'MODEL_DISAGREEMENT' ? 'modèles en désaccord' : abstention.code === 'TAIL_RISK' ? 'perte extrême au-delà de la tolérance' : 'incertitude des paramètres'}) : ${abstention.reason}.`,
                  ...(coreRecs.length > 0
                    ? [
                        `Proposition du cœur non retenue : ${coreRecs.map(rec => rec.summary).join(' ')}`,
                        // A held line keeps its own reasons (weight, cap, tax priced with the PMP).
                        ...(sale ? coreRecs.flatMap(rec => rec.why) : []),
                      ]
                    : []),
                ]
              : [
                  robustRule
                    ? 'Ne rien faire est une décision : toutes les alternatives ont été chiffrées et aucune ne dépasse le seuil (gain minimal de la politique, au-delà de l’incertitude des paramètres et de l’erreur de simulation).'
                    : 'Ne rien faire est une décision : toutes les alternatives ont été chiffrées et aucune ne dépasse le seuil (gain minimal de la politique et deux erreurs-types de simulation).',
                ],
            risks: [],
            basis: 'model_informed',
            ...(abstention
              ? {
                  abstentionCode: ABSTENTION_CODE[abstention.code],
                  invalidation: robustInvalidation(abstention),
                }
              : {}),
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
