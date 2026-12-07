import type {
  DecisionActionDto,
  DecisionEpisodeListDto,
  FlashItemDto,
  InvestmentsDecisionView,
  PerformanceViewDto,
  RecommendationViewDto,
  WrapperDto,
} from '@finance-os/api-contract/intelligence'
import type { BadgeVariant, StatusTone } from '@finance-os/ui/components'
import type { DecisionCycleResponse } from './api'

/*
 * Human vocabulary for the decision episode. The page only arranges what the engine recorded:
 * nothing here decides, ranks or recomputes a recommendation.
 */

type Verdict = InvestmentsDecisionView['headline']['verdict']
type VenueStatus = NonNullable<InvestmentsDecisionView['accounts'][number]['venueStatus']>
type RecommendationStatus = RecommendationViewDto['status']

export const ACTION_LABEL: Record<DecisionActionDto, string> = {
  CONTRIBUTE: 'Verser',
  BUY: 'Acheter',
  ADD: 'Renforcer',
  HOLD: 'Conserver',
  WAIT: 'Attendre',
  REDUCE: 'Réduire',
  SELL: 'Vendre',
  REBALANCE: 'Rééquilibrer',
  DE_RISK: 'Réduire le risque',
  RAISE_CASH: 'Reconstituer le tampon',
  PARK: 'Placer en épargne',
  MOVE: 'Déplacer',
  HARVEST: 'Réaliser',
  ABSTAIN: 'S’abstenir',
  REVIEW: 'Vérifier',
  CANCEL: 'Annuler',
}

/** Actions that move money: only they take executed quantity, price and amount. */
const TRADE_ACTIONS = new Set<DecisionActionDto>([
  'CONTRIBUTE',
  'BUY',
  'ADD',
  'REDUCE',
  'SELL',
  'REBALANCE',
  'DE_RISK',
  'RAISE_CASH',
  'PARK',
  'MOVE',
  'HARVEST',
])

export const isTradeAction = (action: DecisionActionDto) => TRADE_ACTIONS.has(action)

export const VERDICT_VIEW: Record<
  Verdict,
  { label: string; badge: BadgeVariant; tone: StatusTone }
> = {
  URGENT: { label: 'Urgent', badge: 'destructive', tone: 'negative' },
  ACT: { label: 'Agir', badge: 'warning', tone: 'attention' },
  HOLD: { label: 'Rien à faire', badge: 'positive', tone: 'positive' },
  ABSTAIN: { label: 'Abstention', badge: 'outline', tone: 'neutral' },
}

export const WRAPPER_LABEL: Record<WrapperDto, string> = {
  PEA: 'PEA',
  PEA_PME: 'PEA-PME',
  CTO: 'Compte-titres',
  CRYPTO: 'Crypto',
  LIVRET_A: 'Livret A',
  LDDS: 'LDDS',
  LEP: 'LEP',
  ASSURANCE_VIE: 'Assurance vie',
  PER: 'PER',
  CURRENT: 'Compte courant',
  SAVINGS_OTHER: 'Épargne',
  OTHER: 'Autre',
}

/** An unknown venue status stays visible: it is never presented as authorized. */
export const VENUE_STATUS_VIEW: Record<VenueStatus, { label: string; tone: StatusTone }> = {
  authorized: { label: 'Autorisée', tone: 'positive' },
  struck_off: { label: 'Radiée', tone: 'negative' },
  not_listed: { label: 'Non répertoriée', tone: 'attention' },
  unknown: { label: 'Statut inconnu', tone: 'attention' },
}

export const RECOMMENDATION_STATUS_VIEW: Record<
  RecommendationStatus,
  { label: string; tone: StatusTone }
> = {
  open: { label: 'À traiter', tone: 'progress' },
  executed: { label: 'Fait', tone: 'positive' },
  modified: { label: 'Fait autrement', tone: 'positive' },
  not_followed: { label: 'Pas suivi', tone: 'neutral' },
  acknowledged: { label: 'Vu', tone: 'neutral' },
  expired: { label: 'Expiré', tone: 'attention' },
}

export const FLASH_CLASS_LABEL: Record<FlashItemDto['flashClass'], string> = {
  RISK: 'Risque',
  LIQUIDITY: 'Liquidité',
  REGULATORY: 'Réglementaire',
  PLATFORM: 'Plateforme',
  THESIS: 'Thèse',
  CANCEL: 'Annulation',
  SURPLUS: 'Excédent',
  OPPORTUNITY: 'Opportunité',
}

export const FLASH_SEVERITY_VIEW: Record<
  FlashItemDto['severity'],
  { label: string; tone: StatusTone }
> = {
  critical: { label: 'Critique', tone: 'negative' },
  important: { label: 'Important', tone: 'attention' },
  info: { label: 'Info', tone: 'neutral' },
}

/** Every Flash keeps its state: a held-back or ignored alert is listed, never dropped. */
const FLASH_STATE_VIEW: Record<string, { label: string; tone: StatusTone }> = {
  detected: { label: 'Détectée', tone: 'neutral' },
  // Orange means act now; an emitted flash is an informational state.
  emitted: { label: 'Émise', tone: 'neutral' },
  suppressed: { label: 'Retenue', tone: 'neutral' },
  acknowledged: { label: 'Vue', tone: 'neutral' },
  acted: { label: 'Traitée', tone: 'positive' },
  ignored: { label: 'Ignorée', tone: 'attention' },
  expired: { label: 'Expirée', tone: 'neutral' },
  scored: { label: 'Évaluée', tone: 'neutral' },
}

export const flashStateView = (state: string) =>
  FLASH_STATE_VIEW[state] ?? { label: 'État inconnu', tone: 'neutral' as const }

const FLASH_SUPPRESSION_LABEL: Record<string, string> = {
  duplicate_within_cooldown: 'Déjà signalée ces 30 derniers jours',
  monthly_budget_exhausted: 'Budget d’attention du mois épuisé',
}

export const flashSuppressionLabel = (reason: string | null) =>
  reason ? (FLASH_SUPPRESSION_LABEL[reason] ?? 'Retenue par la politique d’attention') : null

type ForecastModel = PerformanceViewDto['forecasting'][number]['models'][number]

export const MODEL_KIND_LABEL: Record<ForecastModel['kind'], string> = {
  reference: 'Référence',
  challenger: 'Challenger',
  canary: 'Canari',
}

const MODEL_STATUS_LABEL: Record<string, string> = {
  proposed: 'Proposé',
  research: 'Recherche',
  shadow: 'En observation',
  champion: 'Champion de prévision',
  rolled_back: 'Retiré après incident',
  rejected: 'Rejeté',
  retired: 'Retiré',
  unregistered: 'Non enregistré',
}

export const modelStatusLabel = (status: string) => MODEL_STATUS_LABEL[status] ?? 'Statut inconnu'

const FORECAST_FAMILY_LABEL: Record<string, string> = {
  household_flows: 'Flux du foyer',
}

export const forecastFamilyLabel = (family: string) =>
  FORECAST_FAMILY_LABEL[family] ?? 'Famille de prévision'

/** The engine's skill claim: nothing is claimed until the pre-registered test rejects. */
export const edgeStatusView = (status: PerformanceViewDto['edgeStatus']) =>
  status === 'EDGE_DEMONSTRATED'
    ? { label: 'Compétence démontrée par le test préenregistré', tone: 'positive' as const }
    : { label: 'Aucune compétence démontrée', tone: 'neutral' as const }

const ABSTENTION_LABEL: Record<string, string> = {
  DATA_QUALITY_TOO_LOW: 'Données insuffisantes',
  OUT_OF_DISTRIBUTION: 'Situation hors du cadre connu',
  MODEL_DISAGREEMENT: 'Modèles en désaccord',
  REGIME_BREAK: 'Rupture de régime',
  NO_DEMONSTRATED_EDGE: 'Aucun avantage démontré',
  WAIT_FOR_EVENT: 'En attente d’un événement',
  INSUFFICIENT_EVIDENCE: 'Preuves insuffisantes',
}

export const abstentionLabel = (code: string | null) =>
  code ? (ABSTENTION_LABEL[code] ?? 'Abstention') : null

const GATE_CHECK_LABEL: Record<string, string> = {
  buys_funded: 'Achats financés',
  no_buy_on_unauthorized_venue: 'Aucun achat sur une plateforme non autorisée',
  amounts_valid: 'Montants valides',
  pea_eligibility_known: 'Éligibilité PEA connue',
}

// These details list recommendation identifiers: the label alone carries the meaning.
const GATE_CHECKS_WITH_TECHNICAL_DETAIL = new Set([
  'no_buy_on_unauthorized_venue',
  'pea_eligibility_known',
])

export const gateCheckView = (check: InvestmentsDecisionView['riskGate']['checks'][number]) => ({
  label: GATE_CHECK_LABEL[check.check] ?? 'Contrôle de risque',
  detail:
    check.detail === 'ok' || GATE_CHECKS_WITH_TECHNICAL_DETAIL.has(check.check)
      ? null
      : check.detail,
})

const EPISODE_KIND_LABEL: Record<DecisionEpisodeListDto['items'][number]['kind'], string> = {
  cycle: 'Cycle',
  flash: 'Flash',
  replay: 'Rejeu',
}

export const episodeKindLabel = (kind: DecisionEpisodeListDto['items'][number]['kind']) =>
  EPISODE_KIND_LABEL[kind]

// Fixed time zones keep the server render and the hydrated render identical.
const DAY_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})
const PARIS_DAY_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Europe/Paris',
})

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** `2026-10-01` → `1 oct. 2026`. A timestamp is read on the Paris calendar. */
export const formatDecisionDate = (value: string | null | undefined) => {
  if (!value) return null
  const dateOnly = DATE_ONLY.test(value)
  const parsed = new Date(dateOnly ? `${value}T00:00:00Z` : value)
  if (Number.isNaN(parsed.getTime())) return value
  return (dateOnly ? DAY_FORMAT : PARIS_DAY_FORMAT).format(parsed)
}

const PARIS_DATE_TIME_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Paris',
})

/** A timestamp on the Paris clock: `11 oct. 2026, 14:05`. */
export const formatDecisionDateTime = (value: string | null | undefined) => {
  if (!value) return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : PARIS_DATE_TIME_FORMAT.format(parsed)
}

const MONTH_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/

/** `2026-10` → `Octobre 2026`. */
export const formatMonth = (month: string) => {
  if (!MONTH_PATTERN.test(month)) return month
  const label = MONTH_FORMAT.format(new Date(`${month}-01T00:00:00Z`))
  return label.charAt(0).toUpperCase() + label.slice(1)
}

const SHORT_MONTH_FORMAT = new Intl.DateTimeFormat('fr-FR', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})

/** `2026-10` → `oct. 2026`, for dense tables. */
export const formatShortMonth = (month: string) =>
  MONTH_PATTERN.test(month) ? SHORT_MONTH_FORMAT.format(new Date(`${month}-01T00:00:00Z`)) : month

/** `2026-01` shifted by -1 → `2025-12`. Calendar arithmetic only, no clock. */
export const shiftMonth = (month: string, delta: number) => {
  const [year = 0, monthIndex = 1] = month.split('-').map(Number)
  const total = year * 12 + (monthIndex - 1) + delta
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

const PERCENT_FORMAT = new Intl.NumberFormat('fr-FR', {
  style: 'percent',
  maximumFractionDigits: 1,
})

/** Ratio (0.096) → `9,6 %`. */
export const formatRatio = (value: number) => PERCENT_FORMAT.format(value)

const decimalFormats = new Map<number, Intl.NumberFormat>()

/** A score or statistic (CRPS, e-value, Brier), never a currency: `0,0912`. */
export const formatDecimal = (value: number, maximumFractionDigits = 2) => {
  let format = decimalFormats.get(maximumFractionDigits)
  if (!format) {
    format = new Intl.NumberFormat('fr-FR', { maximumFractionDigits })
    decimalFormats.set(maximumFractionDigits, format)
  }
  return format.format(value)
}

export const timingLabel = (timing: RecommendationViewDto['timing']) => {
  const deadline = formatDecisionDate(timing.notAfter)
  if (timing.mode === 'now') return deadline ? `Maintenant, avant le ${deadline}` : 'Maintenant'
  if (timing.mode === 'staged') return deadline ? `Par étapes, avant le ${deadline}` : 'Par étapes'
  if (timing.mode === 'on_condition') {
    return timing.condition ? `Sous condition : ${timing.condition}` : 'Sous condition'
  }
  return deadline ? `À date : ${deadline}` : 'À date'
}

/** Null tax is unknown, a negative tax is a saving, anything else is an estimate. */
export const taxView = (
  taxEur: number | null
):
  | { kind: 'unknown'; label: string }
  | { kind: 'saving' | 'estimated'; label: string; amountEur: number } => {
  if (taxEur === null) return { kind: 'unknown', label: 'Impôt inconnu' }
  if (taxEur < 0) return { kind: 'saving', label: 'Économie d’impôt', amountEur: -taxEur }
  return { kind: 'estimated', label: 'Impôt estimé', amountEur: taxEur }
}

export const chainView = (chain: DecisionEpisodeListDto['chain']) => {
  const plural = chain.checked > 1 ? 's' : ''
  if (chain.problems > 0) {
    return {
      tone: 'negative' as const,
      label: `Journal à vérifier : ${chain.problems} anomalie${chain.problems > 1 ? 's' : ''} sur ${chain.checked} décision${plural}`,
    }
  }
  if (!chain.verified) {
    return { tone: 'attention' as const, label: 'Intégrité du journal non vérifiée' }
  }
  return {
    tone: 'positive' as const,
    label: `Journal intègre : ${chain.checked} décision${plural} vérifiée${plural}`,
  }
}

/** A manual cycle that finds nothing new says so instead of pretending to a new decision. */
export const cycleResultView = (result: DecisionCycleResponse) => {
  if (result.status === 'unchanged') {
    return {
      tone: 'neutral' as const,
      label: 'Rien n’a changé depuis la dernière décision : aucun nouvel épisode',
    }
  }
  const plural = result.recommendations > 1 ? 's' : ''
  return {
    tone: 'positive' as const,
    label: `Nouvelle décision enregistrée : ${VERDICT_VIEW[result.verdict].label}, ${result.recommendations} recommandation${plural}`,
  }
}

export const policyView = (provenance: InvestmentsDecisionView['provenance']) => {
  if (provenance.policyApprovedBy === 'owner') {
    return { tone: 'positive' as const, label: 'Validée par vous' }
  }
  if (provenance.policyApprovedBy === 'seed') {
    return {
      tone: 'attention' as const,
      label: 'Politique par défaut, pas encore validée par vous',
    }
  }
  return { tone: 'neutral' as const, label: 'Validation inconnue' }
}
