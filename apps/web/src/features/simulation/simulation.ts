import type {
  DecisionActionDto,
  InvestmentsDecisionView,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'
import type { StatusTone } from '@finance-os/ui/components'
import { ApiRequestError } from '@/lib/api'
import { toErrorMessage } from '@/lib/format'
import type { IntentState, KillSwitchTarget, SimulationState } from './api'

/*
 * Vocabulary and validation of the simulation surface. Nothing here decides whether an order may
 * run: the API owns the pre-trade checks, the kill switch and the approval binding.
 */

export const INTENT_STATE_VIEW: Record<IntentState, { label: string; tone: StatusTone }> = {
  PROPOSED: { label: 'Proposé', tone: 'neutral' },
  RISK_REJECTED: { label: 'Refusé par les contrôles', tone: 'attention' },
  AWAITING_APPROVAL: { label: 'En attente de votre approbation', tone: 'progress' },
  EXPIRED: { label: 'Expiré', tone: 'neutral' },
  APPROVED: { label: 'Approuvé', tone: 'progress' },
  SUBMITTING: { label: 'Envoi au simulateur', tone: 'progress' },
  SUBMITTED: { label: 'Transmis au simulateur', tone: 'progress' },
  PARTIALLY_FILLED: { label: 'Partiellement exécuté', tone: 'progress' },
  FILLED: { label: 'Exécuté en simulation', tone: 'positive' },
  CANCELLED: { label: 'Annulé', tone: 'neutral' },
  REJECTED: { label: 'Refusé par le simulateur', tone: 'attention' },
  UNKNOWN: { label: 'État inconnu', tone: 'attention' },
}

export const SIDE_LABEL: Record<'BUY' | 'SELL', string> = { BUY: 'Achat', SELL: 'Vente' }

export const killSwitchView = (state: SimulationState['killSwitch']) => {
  if (state === 'ARMED') {
    return {
      label: 'Armé',
      tone: 'positive' as const,
      detail: 'Un ordre simulé approuvé peut être exécuté par le simulateur.',
    }
  }
  if (state === 'TRIPPED') {
    return { label: 'Coupé', tone: 'negative' as const, detail: 'Aucun ordre simulé ne passe.' }
  }
  if (state === 'RECOVERY') {
    return {
      label: 'Reprise en cours',
      tone: 'attention' as const,
      detail: 'Aucun ordre simulé ne passe avant d’être réarmé.',
    }
  }
  return {
    label: 'Jamais armé',
    tone: 'neutral' as const,
    detail: 'Aucun ordre simulé ne passe avant d’être armé.',
  }
}

const PRE_TRADE_CHECK_LABEL: Record<string, string> = {
  kill_switch_armed: 'Coupe-circuit armé',
  venue_authorized: 'Plateforme autorisée',
  positive_quantity: 'Quantité et prix valides',
  order_limit: 'Plafond par ordre',
  daily_limit: 'Plafond journalier',
  reference_price_fresh: 'Prix de référence récent',
  price_collar: 'Écart au prix de référence',
}

export const preTradeCheckLabel = (check: string) =>
  PRE_TRADE_CHECK_LABEL[check] ?? 'Contrôle avant ordre'

// ---------------------------------------------------------------------------
// Kill switch
// ---------------------------------------------------------------------------

export const KILL_SWITCH_REASON = { min: 3, max: 280 } as const

export const buildKillSwitchBody = (
  state: KillSwitchTarget,
  reason: string
):
  | { ok: true; body: { state: KillSwitchTarget; reason: string } }
  | { ok: false; error: string } => {
  const trimmed = reason.trim()
  if (trimmed.length < KILL_SWITCH_REASON.min || trimmed.length > KILL_SWITCH_REASON.max) {
    return { ok: false, error: 'La raison compte de 3 à 280 caractères.' }
  }
  return { ok: true, body: { state, reason: trimmed } }
}

// ---------------------------------------------------------------------------
// Recommendations an order can be simulated from
// ---------------------------------------------------------------------------

// Mirrors the API: only a buy or a sell becomes an order.
const ORDER_ACTIONS = new Set<DecisionActionDto>([
  'BUY',
  'ADD',
  'SELL',
  'REDUCE',
  'DE_RISK',
  'REBALANCE',
  'HARVEST',
])

/**
 * A pre-filter for the picker, never a guarantee: the API checks again and answers why a
 * recommendation cannot become a simulated order.
 */
export const isSimulable = (recommendation: RecommendationViewDto) =>
  recommendation.status === 'open' &&
  ORDER_ACTIONS.has(recommendation.action) &&
  recommendation.instrument !== null &&
  recommendation.accountId !== null &&
  recommendation.amountEur !== null &&
  recommendation.priceGuard !== null

const recommendationsOf = (view: InvestmentsDecisionView) => [
  ...view.accounts.flatMap(account => account.recommendations),
  ...view.general,
]

export const simulableRecommendations = (view: InvestmentsDecisionView | undefined) =>
  view?.status === 'ready' ? recommendationsOf(view).filter(isSimulable) : []

/** Human names of the instruments and accounts the current decision knows. */
export const decisionNames = (view: InvestmentsDecisionView | undefined) => {
  const instruments = new Map<string, string>()
  const accounts = new Map<string, string>()
  if (view?.status !== 'ready') return { instruments, accounts }
  for (const account of view.accounts) accounts.set(account.accountId, account.displayName)
  for (const recommendation of recommendationsOf(view)) {
    if (recommendation.instrument) {
      instruments.set(recommendation.instrument.id, recommendation.instrument.name)
    }
  }
  return { instruments, accounts }
}

// ---------------------------------------------------------------------------
// Failures
// ---------------------------------------------------------------------------

const REFUSAL_MESSAGE: Record<string, string> = {
  NOT_AN_ORDER: 'Cette recommandation ne correspond à aucun ordre (ni achat ni vente).',
  MISSING_DATA:
    'Il manque l’instrument, le compte, le montant, le prix de référence ou la plateforme du compte.',
  DUPLICATE: 'Un ordre simulé existe déjà pour cette recommandation.',
  HASH_MISMATCH: 'L’empreinte ne correspond plus à l’ordre. Actualisez avant d’approuver.',
  WRONG_STATE: 'L’ordre n’est plus dans l’état attendu. Actualisez la page.',
  NOT_FOUND: 'Introuvable. Actualisez la page.',
}

/** Simulation write failures, in the owner's words; never the internal API details. */
export const simulationErrorMessage = (error: unknown) => {
  if (error instanceof ApiRequestError) {
    const refusal = error.code ? REFUSAL_MESSAGE[error.code] : undefined
    if (refusal) return refusal
    if (error.status === 400 || error.status === 422) {
      return 'Valeurs refusées. Vérifiez le formulaire.'
    }
  }
  return toErrorMessage(error)
}
