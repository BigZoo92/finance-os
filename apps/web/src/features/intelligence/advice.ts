import type {
  InvestmentsDecisionView,
  MetaDecisionViewDto,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'
import type { StatusTone } from '@finance-os/ui/components'
import { EVIDENCE_LEVEL_VIEW } from './alpha'
import { formatDecimal } from './labels'

/*
 * What each piece of advice rests on. The Investments page keeps four kinds apart so a rule,
 * an experimental model suggestion, a prospectively validated strategy and an abstention are
 * never read as the same thing. Nothing here scores anything: it reads what the decision
 * episode recorded.
 */

export type AdviceKind = 'household' | 'model' | 'promoted' | 'abstention'

export const ADVICE_KIND_ORDER: readonly AdviceKind[] = [
  'household',
  'model',
  'promoted',
  'abstention',
]

export const ADVICE_KIND_VIEW: Record<
  AdviceKind,
  { code: string; label: string; tone: StatusTone; description: string; evidence: string }
> = {
  household: {
    code: 'A',
    label: 'Règle du foyer',
    tone: 'neutral',
    description:
      'Déterministe : liquidités, risque, frais, impôts et objectifs, selon la politique validée. Aucune prévision de marché.',
    evidence: 'Règles et données du foyer, sans prévision',
  },
  model: {
    code: 'B',
    label: 'Suggestion de modèle, expérimentale',
    tone: 'progress',
    description:
      'Issue de la comparaison par simulation, sur la distribution de rendement de référence. Pas encore validée sur des décisions réelles.',
    evidence: 'Simulation sur la distribution de référence, non validée prospectivement',
  },
  promoted: {
    code: 'C',
    label: 'Stratégie promue',
    tone: 'positive',
    description:
      'Repose sur une stratégie qui a passé son test préenregistré sur des données prospectives, nette de frais et d’impôts.',
    evidence: 'Validée prospectivement (test de stratégie préenregistré)',
  },
  abstention: {
    code: 'D',
    label: 'Abstention',
    tone: 'attention',
    description:
      'Données manquantes ou confiance insuffisante : rien n’est recommandé, et la raison est donnée.',
    evidence: 'Gain incertain ou données insuffisantes',
  },
}

const ABSTENTION_REASON: Record<string, string> = {
  INSUFFICIENT_EVIDENCE: 'Gain non robuste à l’incertitude des paramètres',
  MODEL_DISAGREEMENT: 'Modèles plausibles en désaccord',
  TAIL_RISK: 'Perte extrême au-delà de la tolérance',
  DATA_QUALITY_TOO_LOW: 'Données insuffisantes',
  OUT_OF_DISTRIBUTION: 'Situation hors du cadre connu',
  REGIME_BREAK: 'Rupture de régime',
  NO_DEMONSTRATED_EDGE: 'Aucun avantage démontré',
  WAIT_FOR_EVENT: 'En attente d’un événement',
}

export const abstentionReasonLabel = (code: string | null) =>
  code ? (ABSTENTION_REASON[code] ?? 'Abstention') : 'Abstention'

/** The kind of a recommendation: an abstention first, then what it rests on. */
export const adviceKindOf = (recommendation: RecommendationViewDto): AdviceKind => {
  if (recommendation.action === 'ABSTAIN' || recommendation.abstentionCode !== null)
    return 'abstention'
  if (recommendation.basis === 'promoted_strategy' || recommendation.book === 'satellite')
    return 'promoted'
  // Episodes recorded before `basis` existed: the meta engine's own recommendations.
  if (recommendation.basis === 'model_informed' || recommendation.id.includes(':meta:'))
    return 'model'
  return 'household'
}

/** The evidence statement shown on a recommendation, with the engine's level when one applies. */
export const adviceEvidence = (
  recommendation: RecommendationViewDto,
  meta: MetaDecisionViewDto | null
) => {
  const kind = adviceKindOf(recommendation)
  switch (kind) {
    case 'household':
      return recommendation.expectedImpact.range
        ? `${ADVICE_KIND_VIEW.household.evidence}, comparée par simulation à ne rien faire`
        : ADVICE_KIND_VIEW.household.evidence
    case 'promoted':
      return ADVICE_KIND_VIEW.promoted.evidence
    case 'abstention':
      return abstentionReasonLabel(recommendation.abstentionCode)
    case 'model': {
      const level = meta ? EVIDENCE_LEVEL_VIEW[meta.evidence.level] : null
      return level
        ? `${ADVICE_KIND_VIEW.model.evidence} (prévisions des challengers : ${level.code} ${level.label})`
        : ADVICE_KIND_VIEW.model.evidence
    }
  }
}

/** Whole euros below 100 €, then 5 € and 10 € beyond 1 000 €: no false precision. */
export const roughEuros = (value: number) => {
  const size = Math.abs(value)
  const step = size >= 1_000 ? 10 : size >= 100 ? 5 : 1
  const rounded = Math.round(value / step) * step
  return rounded === 0 ? 0 : rounded
}

/** The gain over doing nothing as a range, or null when the advice was not simulated. */
export const gainRange = (recommendation: RecommendationViewDto) => {
  const { range, deltaCeNetEur, robustLowerEur } = recommendation.expectedImpact
  if (!range) return null
  return {
    expectedEur: roughEuros(deltaCeNetEur),
    lowerEur: roughEuros(range.lowerEur),
    upperEur: roughEuros(range.upperEur),
    robustLowerEur: robustLowerEur === undefined ? null : roughEuros(robustLowerEur),
    levelPercent: Math.round(range.level * 100),
  }
}

/** The key assumptions behind a simulated recommendation, from the recorded decision. */
export const adviceAssumptions = (meta: MetaDecisionViewDto | null) => {
  if (!meta) return ['Règles de la politique validée et données du foyer au moment de la décision.']
  const horizon = meta.decisionHorizon === '1y' ? '1 an' : meta.decisionHorizon
  return [
    `Horizon de décision ${horizon}, après frais et impôts estimés (barèmes en vigueur).`,
    `Aversion au risque ${formatDecimal(meta.riskAversion.value, 2)}${meta.riskAversion.source === 'implied_by_policy' ? ', déduite de l’allocation de la politique' : ''}.`,
    meta.evidence.alphaTiltApplied
      ? 'Rendements : distribution de référence inclinée par une stratégie promue, dans la limite de son poids.'
      : 'Rendements : distribution de référence M0, sans inclinaison par une prévision.',
    meta.rule?.kind === 'robust'
      ? `${meta.scenarioCount.toLocaleString('fr-FR')} scénarios, chacun repris sous ${meta.rule.parameterDraws} jeux de rendements attendus et volatilités plausibles.`
      : `${meta.scenarioCount.toLocaleString('fr-FR')} scénarios, paramètres tenus pour connus (règle antérieure).`,
  ]
}

/** Why a recommendation could be wrong: its own conditions first, then the model's limits. */
export const adviceCaveats = (
  recommendation: RecommendationViewDto,
  meta: MetaDecisionViewDto | null
) => {
  const own = recommendation.invalidation.map(item => item.description)
  const kind = adviceKindOf(recommendation)
  const range = gainRange(recommendation)
  const generic =
    kind === 'household'
      ? ['Les données du foyer (soldes, dépenses, objectifs) ont changé depuis la décision.']
      : [
          'Les rendements futurs peuvent sortir de la distribution simulée : une simulation n’est pas une promesse.',
          ...(range && range.lowerEur < 0
            ? ['Dans le cas plausible défavorable, le gain est négatif.']
            : []),
          ...(meta?.rule?.kind === 'robust'
            ? []
            : [
                'Décision antérieure à la règle robuste : l’incertitude des paramètres n’a pas été chiffrée.',
              ]),
        ]
  return [...own, ...generic]
}

/** Every recommendation of the episode, grouped by kind, in the engine's priority order. */
export const adviceByKind = (view: InvestmentsDecisionView) => {
  const all = [...view.accounts.flatMap(account => account.recommendations), ...view.general].sort(
    (left, right) => left.priority - right.priority || (left.id < right.id ? -1 : 1)
  )
  const groups: Record<AdviceKind, RecommendationViewDto[]> = {
    household: [],
    model: [],
    promoted: [],
    abstention: [],
  }
  for (const recommendation of all) groups[adviceKindOf(recommendation)].push(recommendation)
  return groups
}
