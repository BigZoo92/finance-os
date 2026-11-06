import type { Recommendation } from '@finance-os/finance-engine/decision'

/**
 * Attention discipline for Flash (docs/finance-os-intelligence/07 §5): a
 * monthly budget for discretionary classes, a cooldown per subject, and
 * notifications that never carry amounts, balances or instrument names
 * (privacy level P1, 07 §8).
 */

export const FLASH_BUDGET_MONTHLY = 4
export const FLASH_COOLDOWN_DAYS = 30
/** Classes that protect against forced losses are never held back by the budget. */
export const FLASH_BUDGET_EXEMPT = new Set(['REGULATORY', 'PLATFORM', 'LIQUIDITY'])
/**
 * A cancellation retracts an alert the owner already received: holding it
 * back would leave a stale instruction standing. It still counts against the
 * budget like any other discretionary Flash.
 */
const NEVER_HELD_BY_BUDGET = new Set([...FLASH_BUDGET_EXEMPT, 'CANCEL'])

export type RecentFlash = {
  dedupeKey: string
  flashClass: string
  state: string
  createdAt: Date
}

export const startOfMonth = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))

const QUIET_START_MINUTES = 22 * 60
const QUIET_END_MINUTES = 7 * 60 + 30
const parisClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

const parisMinutesOfDay = (date: Date) => {
  const parts = parisClock.formatToParts(date)
  const hour = Number(parts.find(part => part.type === 'hour')?.value ?? 0)
  const minute = Number(parts.find(part => part.type === 'minute')?.value ?? 0)
  return hour * 60 + minute
}

/**
 * Non-critical notifications wait for the end of quiet hours (22:00-07:30,
 * Paris time). Returns the earliest delivery time, or null to send now.
 */
export const quietHoursRelease = (now: Date, severity: 'info' | 'important' | 'critical') => {
  if (severity === 'critical') return null
  const minutes = parisMinutesOfDay(now)
  const wait =
    minutes >= QUIET_START_MINUTES
      ? 24 * 60 - minutes + QUIET_END_MINUTES
      : minutes < QUIET_END_MINUTES
        ? QUIET_END_MINUTES - minutes
        : 0
  if (wait === 0) return null
  // The wait is in wall-clock minutes; on a daylight-saving night the clock
  // jumps by an hour, so the candidate is corrected back onto 07:30 Paris.
  const candidate = now.getTime() + wait * 60_000
  const drift = parisMinutesOfDay(new Date(candidate)) - QUIET_END_MINUTES
  const release = new Date(candidate - drift * 60_000)
  release.setUTCSeconds(0, 0)
  return release
}

export const summarizeFlash = <TRow extends RecentFlash>(rows: TRow[], now: Date) => ({
  open: rows.filter(row => row.state === 'emitted'),
  budgetUsedThisMonth: budgetUsed(rows, now),
  budgetMonthly: FLASH_BUDGET_MONTHLY,
})

export const decideFlash = (input: {
  flashClass: string
  dedupeKey: string
  now: Date
  recent: RecentFlash[]
  /**
   * OPPORTUNITY only: the promoted strategy whose forecasts showed skill. The
   * class is empty by construction until a strategy is promoted (07 §5).
   */
  promotedStrategyId?: string | null
}): { state: 'emitted' | 'suppressed'; reason: string | null } => {
  if (input.flashClass === 'OPPORTUNITY' && !input.promotedStrategyId?.trim()) {
    return { state: 'suppressed', reason: 'opportunity_strategy_not_promoted' }
  }
  const cooldownStart = input.now.getTime() - FLASH_COOLDOWN_DAYS * 86_400_000
  const duplicate = input.recent.some(
    flash =>
      flash.dedupeKey === input.dedupeKey &&
      flash.createdAt.getTime() >= cooldownStart &&
      flash.state !== 'suppressed' &&
      flash.state !== 'expired'
  )
  if (duplicate) return { state: 'suppressed', reason: 'duplicate_within_cooldown' }
  if (
    !NEVER_HELD_BY_BUDGET.has(input.flashClass) &&
    budgetUsed(input.recent, input.now) >= FLASH_BUDGET_MONTHLY
  ) {
    return { state: 'suppressed', reason: 'monthly_budget_exhausted' }
  }
  return { state: 'emitted', reason: null }
}

const budgetUsed = (rows: RecentFlash[], now: Date) => {
  const monthStart = startOfMonth(now).getTime()
  return rows.filter(
    row =>
      !FLASH_BUDGET_EXEMPT.has(row.flashClass) &&
      row.state !== 'suppressed' &&
      row.createdAt.getTime() >= monthStart
  ).length
}

const CLASS_LABELS: Record<string, string> = {
  RISK: 'RISQUE',
  LIQUIDITY: 'LIQUIDITÉ',
  REGULATORY: 'RÉGLEMENTAIRE',
  PLATFORM: 'PLATEFORME',
  THESIS: 'THÈSE',
  CANCEL: 'ANNULATION',
  SURPLUS: 'EXCÉDENT',
  OPPORTUNITY: 'OPPORTUNITÉ',
}

const WRAPPER_LABELS: Record<string, string> = {
  PEA: 'PEA',
  PEA_PME: 'PEA-PME',
  CTO: 'CTO',
  CRYPTO: 'CRYPTO',
  LIVRET_A: 'LIVRETS',
  LDDS: 'LIVRETS',
  LEP: 'LIVRETS',
  ASSURANCE_VIE: 'ASSURANCE-VIE',
  PER: 'PER',
  CURRENT: 'TRÉSORERIE',
}

const ACTION_TEXT: Record<string, string> = {
  MOVE: 'Sortie à organiser : une position n’est plus conforme à la réglementation.',
  SELL: 'Vente à examiner : une condition de sortie est remplie.',
  REDUCE: 'Réduction recommandée : une ligne dépasse son plafond de concentration.',
  DE_RISK: 'Exposition à réduire : un budget de risque est dépassé.',
  RAISE_CASH: 'Tampon de sécurité à reconstituer avant tout investissement.',
  REBALANCE: 'Rééquilibrage recommandé : une poche sort durablement de sa bande.',
  PARK: 'Liquidités à placer sur l’épargne réglementée.',
  CONTRIBUTE: 'Excédent à investir selon la politique.',
  BUY: 'Achat recommandé selon la politique.',
  CANCEL: 'Ne faites pas ce qui était prévu : la décision précédente est caduque.',
  REVIEW: 'Revue nécessaire avant toute action.',
}

const formatDate = (isoDate: string) => {
  const [year, month, day] = isoDate.slice(0, 10).split('-')
  return `${day}/${month}/${year}`
}

/** P1 text: action type, wrapper, deadline, severity, short episode id — never amounts or names. */
export const flashNotificationText = (
  recommendation: {
    action: string
    wrapper: Recommendation['wrapper']
    flash: { flashClass: string; deadline: string | null } | null
  },
  episodeId: string
) => {
  const flash = recommendation.flash
  const classLabel = flash ? (CLASS_LABELS[flash.flashClass] ?? flash.flashClass) : 'DÉCISION'
  const wrapperLabel = recommendation.wrapper
    ? (WRAPPER_LABELS[recommendation.wrapper] ?? recommendation.wrapper)
    : 'PATRIMOINE'
  const body = ACTION_TEXT[recommendation.action] ?? 'Une décision demande votre attention.'
  const deadline = flash?.deadline ? ` À faire avant le ${formatDate(flash.deadline)}.` : ''
  return `[FLASH · ${classLabel} · ${wrapperLabel}] ${body}${deadline} Détail dans Finance-OS (épisode ${episodeId.slice(0, 8)}).`
}

const MONTHS = [
  'JANVIER',
  'FÉVRIER',
  'MARS',
  'AVRIL',
  'MAI',
  'JUIN',
  'JUILLET',
  'AOÛT',
  'SEPTEMBRE',
  'OCTOBRE',
  'NOVEMBRE',
  'DÉCEMBRE',
]

/** P1 monthly summary: counts and wrappers only. */
export const monthlyNotificationText = (input: {
  decidedAt: Date
  recommendations: Recommendation[]
  episodeId: string
  /** Hash of the journal head: an external anchor of the decision journal. */
  chainHead?: string
}) => {
  // Waiting, holding and abstaining are decisions, not something the owner has to do.
  const actionable = input.recommendations.filter(
    rec => rec.action !== 'ABSTAIN' && rec.action !== 'HOLD' && rec.action !== 'WAIT'
  )
  const wrappers = [
    ...new Set(
      actionable.flatMap(rec => (rec.wrapper ? [WRAPPER_LABELS[rec.wrapper] ?? rec.wrapper] : []))
    ),
  ]
  const month = `${MONTHS[input.decidedAt.getUTCMonth()] ?? ''} ${input.decidedAt.getUTCFullYear()}`
  const actions =
    actionable.length === 0
      ? 'Rien à faire ce mois-ci.'
      : `${actionable.length} action${actionable.length > 1 ? 's' : ''} ce mois-ci${wrappers.length > 0 ? ` (${wrappers.join(', ')})` : ''}.`
  return `[DÉCISION · ${month}] ${actions} Aucune stratégie promue par le test préenregistré : le cœur suit la politique. Détail dans Finance-OS (épisode ${input.episodeId.slice(0, 8)}).${input.chainHead ? ` Empreinte du journal : ${input.chainHead.slice(0, 12)}.` : ''}`
}
