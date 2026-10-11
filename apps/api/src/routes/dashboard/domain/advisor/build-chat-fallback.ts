import type { ChatGroundedAnswer } from '@finance-os/ai'
import type { InvestmentsDecisionView } from '@finance-os/api-contract/intelligence'
import { decisionRecommendations } from './decision-chat-grounding'

/**
 * Deterministic chat answer, read from the latest stored decision episode:
 * it restates what the decision engine recorded and never computes, projects
 * or recommends anything of its own. Used when no model is configured, when
 * the model fails, and when a model answer fails verification.
 */

const formatEur = (value: number) =>
  new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  }).format(value)

const formatDate = (isoDate: string) =>
  new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${isoDate.slice(0, 10)}T00:00:00.000Z`))

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')

const CAPACITY_QUESTION =
  /capacite|investissable|investir|placer|combien|excedent|surplus|disponible|tampon|precaution/

const CAVEATS = [
  'Réponse déterministe : elle reprend la décision enregistrée sans rien calculer de nouveau.',
  'Aucune prévision de marché : c’est vous qui décidez et exécutez, ou non, chaque recommandation.',
]

/** "A. ; B." from sentences that already end with a period. */
const listOf = (texts: string[]) => `${texts.map(text => text.replace(/\.\s*$/, '')).join(' ; ')}.`

const withoutDecision = (answer: string): ChatGroundedAnswer => ({
  answer,
  citations: [],
  assumptions: [],
  caveats: CAVEATS,
  simulations: [],
})

export const buildDecisionChatFallback = ({
  question,
  view,
}: {
  question: string
  view: InvestmentsDecisionView | null
}): ChatGroundedAnswer => {
  if (!view) {
    return withoutDecision(
      'Le système de décision est momentanément indisponible : sans la dernière décision enregistrée, je ne peux pas répondre. Réessayez plus tard ou ouvrez la page Investissements.'
    )
  }
  const { episode } = view
  if (view.status === 'no_episode' || !episode) {
    return withoutDecision(
      'Aucune décision n’a encore été enregistrée : lancez un premier cycle de décision depuis la page Investissements. Je ne produis aucune recommandation par moi-même.'
    )
  }

  const decidedOn = formatDate(episode.asOf)
  const open = decisionRecommendations(view).filter(item => item.status === 'open')
  const issues = view.dataQuality.issues.slice(0, 3)
  const citations: ChatGroundedAnswer['citations'] = [
    { sourceType: 'decision_episode', sourceId: episode.id, label: `Décision du ${episode.asOf}` },
  ]
  const cite = (items: typeof open) => {
    for (const item of items) {
      citations.push({ sourceType: 'recommendation', sourceId: item.id, label: item.summary })
    }
  }

  if (CAPACITY_QUESTION.test(normalize(question))) {
    const { investableEur, bufferTargetEur, bufferMonths } = view.capital
    const allocation = open.filter(item => item.action === 'CONTRIBUTE' || item.action === 'BUY')
    cite(allocation)
    const parts = [
      investableEur === null
        ? `D’après la décision du ${decidedOn}, la capacité d’investissement est non calculable${issues.length > 0 ? ` (${issues.join(' ; ')})` : ''}. Complétez les données manquantes puis relancez un cycle de décision.`
        : `D’après la décision du ${decidedOn}, la capacité d’investissement (excédent au-delà du tampon de sécurité) est de ${formatEur(investableEur)}.`,
      bufferTargetEur === null
        ? 'Le tampon de sécurité visé est non calculable.'
        : `Le tampon de sécurité visé est de ${formatEur(bufferTargetEur)}${bufferMonths === null ? '' : ` (${bufferMonths} mois de dépenses essentielles)`}.`,
      allocation.length > 0
        ? `La décision répartit cet excédent ainsi : ${listOf(allocation.map(item => item.summary))}`
        : 'La décision ne prévoit aucun versement en attente.',
    ]
    return {
      answer: parts.join(' '),
      citations,
      assumptions: [],
      caveats: CAVEATS,
      simulations: [],
    }
  }

  const top = open.slice(0, 3)
  cite(top)
  const parts = [
    `Décision du ${decidedOn} : ${view.headline.text}`,
    top.length > 0
      ? `Recommandations en attente : ${listOf(top.map(item => item.summary))}`
      : 'Aucune recommandation n’est en attente.',
    view.withdrawn.length > 0
      ? `Retirées depuis la décision précédente : ${listOf(view.withdrawn.map(item => item.summary))}`
      : null,
    issues.length > 0 ? `Données à compléter : ${listOf(issues)}` : null,
  ]
  return {
    answer: parts.filter((part): part is string => part !== null).join(' '),
    citations,
    assumptions: [],
    caveats: CAVEATS,
    simulations: [],
  }
}
