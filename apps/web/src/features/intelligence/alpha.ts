import type {
  AlphaEvidenceDto,
  CounterfactualPortfolioDto,
  EvidenceLevelDto,
  ExperimentRegistrationViewDto,
  IntervalDto,
  InvestmentsDecisionView,
  MetaCandidateDto,
  MetaDecisionViewDto,
  MetaMetricsDto,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'
import type { StatusTone } from '@finance-os/ui/components'
import { formatDecimal, formatRatio } from './labels'

/*
 * Human vocabulary of the AlphaFabric surfaces: evidence levels, the alpha engine's state, the
 * meta engine's comparison and the research ledger. Nothing here scores or ranks: it arranges
 * what the API recorded, and keeps every interval and sample size next to its figure.
 */

export const EVIDENCE_LEVEL_VIEW: Record<
  EvidenceLevelDto,
  { code: string; label: string; tone: StatusTone }
> = {
  NONE: { code: 'E0', label: 'Aucune preuve', tone: 'neutral' },
  BACKTEST_ONLY: { code: 'E1', label: 'Backtest seulement', tone: 'neutral' },
  SHADOW: { code: 'E2', label: 'Observation prospective', tone: 'progress' },
  PROMOTED: { code: 'E3', label: 'Prévision promue par test préenregistré', tone: 'positive' },
  DEMOTED: { code: 'E4', label: 'Rétrogradé', tone: 'attention' },
}

export const evidenceLevelLabel = (level: EvidenceLevelDto) => {
  const view = EVIDENCE_LEVEL_VIEW[level]
  return `${view.code} ${view.label}`
}

/**
 * The laboratory's state in four statements, shown as separate items (the copy rules forbid the
 * middle dot as a separator). Forecasting skill and net alpha are separate claims: a forecast
 * gate only shows forecasts better than the reference; net alpha needs the strategy gate.
 */
export const alphaStatusLines = (evidence: AlphaEvidenceDto) => [
  {
    key: 'engine',
    label: evidence.engineOperational
      ? 'Laboratoire de prévision opérationnel'
      : 'Laboratoire de prévision en attente de prévisions',
    tone: evidence.engineOperational ? ('progress' as const) : ('neutral' as const),
  },
  {
    key: 'collection',
    label: evidence.collectingEvidence ? 'Collecte de preuves active' : 'Aucune collecte en cours',
    tone: evidence.collectingEvidence ? ('progress' as const) : ('neutral' as const),
  },
  {
    key: 'forecast',
    label:
      evidence.forecastStatus === 'FORECAST_BETTER_THAN_REFERENCE'
        ? 'Prévision meilleure que la référence (test préenregistré)'
        : 'Aucune prévision meilleure que la référence à ce jour',
    tone:
      evidence.forecastStatus === 'FORECAST_BETTER_THAN_REFERENCE'
        ? ('positive' as const)
        : ('neutral' as const),
  },
  {
    key: 'alpha',
    label:
      evidence.status === 'ALPHA_DEMONSTRATED'
        ? 'Alpha net démontré par le test de stratégie préenregistré'
        : evidence.strategyGate.status === 'NO_STRATEGY_REGISTERED'
          ? 'Aucun alpha net démontré : aucune stratégie enregistrée'
          : 'Aucun alpha net démontré à ce jour',
    tone: evidence.status === 'ALPHA_DEMONSTRATED' ? ('positive' as const) : ('neutral' as const),
  },
]

const HORIZON_LABEL: Record<string, string> = {
  '3m': '3 mois',
  '1y': '1 an',
  '5s': '5 séances',
  '21s': '21 séances',
  '63s': '63 séances',
  '252s': '252 séances',
  '7d': '7 jours',
  '30d': '30 jours',
  '90d': '90 jours',
  '365d': '365 jours',
}

export const horizonLabel = (horizon: string) => HORIZON_LABEL[horizon] ?? horizon

export const RISK_AVERSION_SOURCE_LABEL: Record<
  MetaDecisionViewDto['riskAversion']['source'],
  string
> = {
  override: 'fixée par vous',
  implied_by_policy: 'déduite de votre politique',
  default: 'valeur par défaut',
}

export const CANDIDATE_STATUS_VIEW: Record<
  MetaCandidateDto['status'],
  { label: string; tone: StatusTone }
> = {
  selected: { label: 'Retenu', tone: 'positive' },
  rejected: { label: 'Écarté', tone: 'neutral' },
  infeasible: { label: 'Impossible', tone: 'attention' },
}

export const FORECAST_SOURCE_LABEL: Record<
  MetaDecisionViewDto['forecasts']['sources'][number]['source'],
  string
> = {
  forecast: 'Prévision enregistrée',
  forecast_short_history: 'Prévision enregistrée, historique court (1 an)',
  proxy: 'Approchée par un indice',
  class_prior: 'Hypothèse de classe d’actifs',
  deterministic: 'Rendement contractuel',
}

/** Metrics of a candidate (or of the plan) at one horizon; null when not scored there. */
export const metricsAt = (metrics: readonly MetaMetricsDto[], horizon: string) =>
  metrics.find(row => row.horizon === horizon) ?? null

/** Resource of the meta comparison a recommendation belongs to (its line, else the surplus). */
const resourceOf = (meta: MetaDecisionViewDto, recommendation: RecommendationViewDto) => {
  const line = meta.resources.find(
    resource =>
      resource.kind === 'line' &&
      resource.accountId === recommendation.accountId &&
      recommendation.instrument !== null &&
      resource.resource.endsWith(`:${recommendation.instrument.id}`)
  )
  if (line) return line
  return ['BUY', 'ADD', 'CONTRIBUTE', 'PARK', 'WAIT'].includes(recommendation.action)
    ? (meta.resources.find(resource => resource.kind === 'surplus') ?? null)
    : null
}

/** Actions that wait for nothing: they are not part of the month's to-do list. */
const NOT_TO_DO = new Set(['HOLD', 'ABSTAIN'])

export type PlanRow = {
  recommendation: RecommendationViewDto
  accountName: string | null
  /**
   * What the option retained for this money changes in the household's scenario risk at the
   * decision horizon, against doing nothing: the worst-5 % mean and the probability of a loss.
   */
  risk: {
    horizon: string
    cvar95ChangeEur: number
    probLoss: number
    probLossWithoutAction: number
  } | null
}

/**
 * The month's to-do list from the recorded recommendations: what to do now (a `now` timing),
 * then what can wait within the month, by priority. Each row keeps its account and, when the
 * meta engine compared options, the risk of the retained option.
 */
export const planRows = (view: InvestmentsDecisionView) => {
  const accountName = new Map(
    view.accounts.map(account => [account.accountId, account.displayName])
  )
  const rows: PlanRow[] = [
    ...view.accounts.flatMap(account => account.recommendations),
    ...view.general,
  ]
    .filter(recommendation => !NOT_TO_DO.has(recommendation.action))
    .filter(recommendation => recommendation.status === 'open')
    .sort((left, right) => left.priority - right.priority || (left.id < right.id ? -1 : 1))
    .map(recommendation => {
      const resource = view.meta ? resourceOf(view.meta, recommendation) : null
      const selected = resource?.candidates.find(candidate => candidate.status === 'selected')
      const metrics =
        selected && view.meta ? metricsAt(selected.metrics, view.meta.decisionHorizon) : null
      const nothing = view.meta ? metricsAt(view.meta.doNothing, view.meta.decisionHorizon) : null
      return {
        recommendation,
        accountName: recommendation.accountId
          ? (accountName.get(recommendation.accountId) ?? null)
          : null,
        risk:
          metrics && nothing
            ? {
                horizon: metrics.horizon,
                cvar95ChangeEur: Math.round(metrics.cvar95Eur - nothing.cvar95Eur),
                probLoss: metrics.probLoss,
                probLossWithoutAction: nothing.probLoss,
              }
            : null,
      }
    })
  return {
    now: rows.filter(row => row.recommendation.timing.mode === 'now'),
    later: rows.filter(row => row.recommendation.timing.mode !== 'now'),
  }
}

const SIGNED_PERCENT = new Intl.NumberFormat('fr-FR', {
  style: 'percent',
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
})

/** Signed return (−0.0018 → `−0,2 %`), shown in neutral ink: a sign is not a skill. */
export const formatSignedRatio = (value: number) => SIGNED_PERCENT.format(value)

/** `78,5 %` then its bounds `47,5 à 93,6 %`, for proportions. */
export const ratioInterval = (interval: IntervalDto) => ({
  estimate: formatRatio(interval.estimate),
  bounds: `${formatRatio(interval.lower)} à ${formatRatio(interval.upper)}`,
})

/** Annualised active return and its bounds, signed. */
export const returnInterval = (interval: IntervalDto) => ({
  estimate: formatSignedRatio(interval.estimate),
  bounds: `${formatSignedRatio(interval.lower)} à ${formatSignedRatio(interval.upper)}`,
})

const ARM_LABEL: Record<string, string> = {
  ADVISOR_ALL: 'Tout suivre',
  CORE_ONLY: 'Cœur seul',
  PASSIVE_REFERENCE: 'Référence passive',
  DO_NOTHING: 'Ne rien faire',
  ADVISOR_PROMOTED_ONLY: 'Suivre les seuls promus',
  CURRENT_CHAMPION: 'Champion en service',
  EQUAL_ALPHA: 'Satellites à poids égal',
  NO_FLASH: 'Sans les Flash',
  FLASH_ONLY: 'Flash seuls',
  REAL: 'Réel',
}

export const armLabel = (arm: string) =>
  ARM_LABEL[arm] ??
  (arm.startsWith('CHALLENGER:')
    ? `Challenger ${modelLabel(arm.slice('CHALLENGER:'.length))}`
    : arm)

export const SUFFICIENCY_VIEW: Record<
  CounterfactualPortfolioDto['sufficiency'],
  { label: string; tone: StatusTone; detail: string }
> = {
  too_short: {
    label: 'Trop court pour conclure',
    tone: 'attention',
    detail: 'Moins de 12 mois : aucun de ces chiffres n’a de sens statistique.',
  },
  indicative: {
    label: 'Indicatif seulement',
    tone: 'neutral',
    detail: 'Moins de 36 mois : les écarts restent dans le bruit, lisez les intervalles.',
  },
  sufficient: {
    label: 'Historique de 36 mois ou plus',
    tone: 'neutral',
    detail: 'Les intervalles restent la mesure de l’incertitude.',
  },
}

const MODEL_LABEL: Record<string, string> = {
  'market.m0.fhs_shrunk': 'M0 référence',
  'market.m0s.short_history': 'M0s référence, historique court (1 an)',
  'market.trend.tsmom_12m': 'Momentum 12 mois',
  'market.xsmom.12_1': 'Momentum relatif 12-1',
  'market.vol.garch11': 'GARCH(1,1)',
  'market.vol.har': 'HAR',
  'market.regime.vol_scaled': 'Volatilité par régime',
  'market.event.exposure_vol': 'Volatilité par exposition aux événements',
  'household_flows.trailing_quantiles': 'Flux du foyer, référence',
  'household_flows.ewma_residuals': 'Flux du foyer, challenger',
}

const LEARNED_VOLATILITY_PREFIX = 'market.learned.vol_scale.'

/** Human name of a model; a learned challenger keeps its segment (`equity.21s`). */
export const modelLabel = (modelId: string) =>
  MODEL_LABEL[modelId] ??
  (modelId.startsWith(LEARNED_VOLATILITY_PREFIX)
    ? `Volatilité apprise (${modelId.slice(LEARNED_VOLATILITY_PREFIX.length)})`
    : modelId)

export const GATE_VERDICT_VIEW: Record<
  NonNullable<ExperimentRegistrationViewDto['latest']>['verdict'],
  { label: string; tone: StatusTone }
> = {
  PROMOTE: { label: 'Promu', tone: 'positive' },
  CONTINUE: { label: 'Collecte en cours', tone: 'progress' },
  REJECT: { label: 'Rejeté', tone: 'attention' },
}

const MARKET_GATE_CHECK_LABEL: Record<string, string> = {
  preregistration_integrity: 'Préenregistrement intact',
  prospective_evidence: 'Preuves prospectives seulement',
  no_pit_leakage: 'Aucune fuite temporelle',
  no_survivorship_bias: 'Aucun biais du survivant',
  stopping_rule: 'Règle d’arrêt respectée',
  not_significantly_worse: 'Pas significativement pire que M0',
  effective_resolutions: 'Résolutions effectives suffisantes',
  mean_score_improvement: 'Amélioration moyenne du score',
  diebold_mariano: 'Test de Diebold et Mariano',
  e_process: 'Test séquentiel (e-processus)',
  group_sequential: 'Test séquentiel par paliers préenregistrés',
  calibration_not_degraded: 'Calibration préservée',
  economic_effect: 'Effet économique',
  sign_stability: 'Stabilité sur les sous-périodes',
}

export const marketGateCheckLabel = (id: string) => MARKET_GATE_CHECK_LABEL[id] ?? id

/** A check's measured value or threshold: hashes shortened, booleans in words. */
export const formatCheckValue = (value: number | string | boolean | null) => {
  if (value === null) return 'non calculable'
  if (typeof value === 'boolean') return value ? 'oui' : 'non'
  if (typeof value === 'number') return formatDecimal(value, 4)
  return /^[0-9a-f]{40,}$/.test(value) ? value.slice(0, 12) : value
}

const REGIME_LABEL: Record<string, string> = {
  calm: 'Calme',
  normal: 'Normal',
  stressed: 'Tendu',
}

export const regimeLabel = (regime: string) => REGIME_LABEL[regime] ?? regime

const SHADOW_KIND_LABEL: Record<string, string> = {
  KEEP_CASH: 'Garder les liquidités',
  PARK_DEFENSIVE: 'Épargne réglementée',
  CORE_PLAN: 'Plan du cœur',
  CORE_PLAN_HALF: 'Moitié du plan',
  STAGED_PLAN: 'Plan étalé',
  ALT_WRAPPER: 'Autre enveloppe',
  HOLD: 'Conserver la ligne',
  CORE_ACTION: 'Action du cœur',
  HALF_ACTION: 'Moitié de l’action',
  SATELLITE: 'Idée satellite',
}

export const shadowKindLabel = (kind: string) => SHADOW_KIND_LABEL[kind] ?? kind

const TRIAL_KIND_LABEL: Record<string, [string, string]> = {
  backtest: ['backtest', 'backtests'],
  shadow: ['essai en observation', 'essais en observation'],
  experiment: ['expérience', 'expériences'],
  calibration: ['calibration', 'calibrations'],
}

export const trialKindLabel = (kind: string, count: number) => {
  const labels = TRIAL_KIND_LABEL[kind]
  return labels ? labels[count > 1 ? 1 : 0] : kind
}
