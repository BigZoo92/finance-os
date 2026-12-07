/**
 * Future live-canary promotion gate (07 §13, level L5): a pure checklist
 * evaluator documenting what would have to be true before any real-money
 * order. In this codebase it ALWAYS returns `blocked`: there is no live
 * adapter, no live environment type and no live configuration, so passing
 * every evidence item only means a separate change could be proposed. That
 * change would add a live adapter, a migration and a new, distinct
 * owner-signed authorization; it is not something this function can enable.
 */

/** There is no live adapter here; this constant is the reason the gate cannot open. */
export const LIVE_ADAPTER_EXISTS = false

export const LIVE_GATE_POLICY = {
  minPaperDays: 90,
  minPaperOrders: 10,
  minSlippageSamples: 10,
  riskGateVerificationMaxAgeDays: 30,
  killSwitchDrillMaxAgeDays: 31,
  killSwitchDrillMaxSeconds: 60,
  restoreTestMaxAgeDays: 92,
  regulatoryReviewMaxAgeDays: 7,
} as const

export type LiveCanaryEvidence = Readonly<{
  /** The strategy passed its pre-registered gate prospectively (evidence level E3). */
  strategyPromotedProspectively: boolean
  paperPeriod: Readonly<{
    startedAt: string | null
    endedAt: string | null
    ordersSubmitted: number
  }>
  unresolvedExecutionIncidents: number
  slippageModel: Readonly<{ calibrated: boolean; sampleSize: number }>
  riskGatesVerifiedAt: string | null
  killSwitchDrill: Readonly<{ lastDrillAt: string | null; secondsToCancel: number | null }>
  backupRecovery: Readonly<{ healthy: boolean; lastRestoreTestAt: string | null }>
  monitoringHealthy: boolean
  regulatoryReviewedAt: string | null
  /**
   * The owner's signed approval. The capital bound is the owner's own choice:
   * there is no default amount, and a missing bound blocks.
   */
  ownerApproval: Readonly<{ signatureVerified: boolean; capitalBoundEur: number | null }> | null
}>

export type LiveGateItemId =
  | 'strategy_promoted_prospectively'
  | 'paper_period_completed'
  | 'no_unresolved_execution_incident'
  | 'slippage_model_calibrated'
  | 'risk_gates_verified'
  | 'kill_switch_drill'
  | 'backup_recovery_healthy'
  | 'monitoring_healthy'
  | 'regulatory_review_current'
  | 'owner_signed_approval'
  | 'live_adapter_exists'

export type LiveGateItem = Readonly<{ id: LiveGateItemId; passed: boolean; detail: string }>

export type LiveGateDecision = Readonly<{
  /** The only value this codebase can produce. */
  decision: 'blocked'
  items: readonly LiveGateItem[]
  blockers: readonly LiveGateItemId[]
  /** Every evidence item passed; the gate is still blocked by `live_adapter_exists`. */
  evidenceComplete: boolean
}>

const DAY_MS = 86_400_000

const ageDays = (at: string | null, now: Date) => {
  if (at === null) return null
  const time = Date.parse(at)
  return Number.isNaN(time) || time > now.getTime() ? null : (now.getTime() - time) / DAY_MS
}

const within = (at: string | null, now: Date, maxDays: number) => {
  const age = ageDays(at, now)
  return age !== null && age <= maxDays
}

export const evaluateLiveCanaryGate = (
  evidence: LiveCanaryEvidence,
  now: Date
): LiveGateDecision => {
  const policy = LIVE_GATE_POLICY
  const { paperPeriod, killSwitchDrill, ownerApproval } = evidence
  const paperStart = paperPeriod.startedAt === null ? Number.NaN : Date.parse(paperPeriod.startedAt)
  const paperEnd = paperPeriod.endedAt === null ? Number.NaN : Date.parse(paperPeriod.endedAt)
  const paperDays = (paperEnd - paperStart) / DAY_MS
  const capital = ownerApproval?.capitalBoundEur ?? null

  const items: LiveGateItem[] = [
    {
      id: 'strategy_promoted_prospectively',
      passed: evidence.strategyPromotedProspectively,
      detail: 'the strategy must pass its pre-registered gate prospectively, not in backtest',
    },
    {
      id: 'paper_period_completed',
      passed:
        paperEnd <= now.getTime() &&
        paperDays >= policy.minPaperDays &&
        paperPeriod.ordersSubmitted >= policy.minPaperOrders,
      detail: `at least ${policy.minPaperDays} days and ${policy.minPaperOrders} paper orders, period closed`,
    },
    {
      id: 'no_unresolved_execution_incident',
      passed: evidence.unresolvedExecutionIncidents === 0,
      detail: `${evidence.unresolvedExecutionIncidents} unresolved execution integrity incident(s)`,
    },
    {
      id: 'slippage_model_calibrated',
      passed:
        evidence.slippageModel.calibrated &&
        evidence.slippageModel.sampleSize >= policy.minSlippageSamples,
      detail: `calibrated on at least ${policy.minSlippageSamples} paper fills`,
    },
    {
      id: 'risk_gates_verified',
      passed: within(evidence.riskGatesVerifiedAt, now, policy.riskGateVerificationMaxAgeDays),
      detail: `pre-trade gates verified within ${policy.riskGateVerificationMaxAgeDays} days`,
    },
    {
      id: 'kill_switch_drill',
      passed:
        within(killSwitchDrill.lastDrillAt, now, policy.killSwitchDrillMaxAgeDays) &&
        killSwitchDrill.secondsToCancel !== null &&
        killSwitchDrill.secondsToCancel <= policy.killSwitchDrillMaxSeconds,
      detail: `timed drill within ${policy.killSwitchDrillMaxAgeDays} days, trip to cancel ≤ ${policy.killSwitchDrillMaxSeconds} s`,
    },
    {
      id: 'backup_recovery_healthy',
      passed:
        evidence.backupRecovery.healthy &&
        within(evidence.backupRecovery.lastRestoreTestAt, now, policy.restoreTestMaxAgeDays),
      detail: `backups healthy and a restore tested within ${policy.restoreTestMaxAgeDays} days`,
    },
    {
      id: 'monitoring_healthy',
      passed: evidence.monitoringHealthy,
      detail: 'monitoring and alerting healthy',
    },
    {
      id: 'regulatory_review_current',
      passed: within(evidence.regulatoryReviewedAt, now, policy.regulatoryReviewMaxAgeDays),
      detail: `venue and regulatory status reviewed within ${policy.regulatoryReviewMaxAgeDays} days`,
    },
    {
      id: 'owner_signed_approval',
      passed:
        ownerApproval !== null &&
        ownerApproval.signatureVerified &&
        capital !== null &&
        Number.isFinite(capital) &&
        capital > 0,
      detail:
        capital === null
          ? 'the owner must sign an approval with a capital bound of their own choosing (no default)'
          : 'owner-signed approval with an owner-chosen capital bound',
    },
    {
      id: 'live_adapter_exists',
      passed: LIVE_ADAPTER_EXISTS,
      detail: 'no live adapter exists in this codebase: live trading is impossible by construction',
    },
  ]
  const blockers = items.filter(item => !item.passed).map(item => item.id)
  return {
    decision: 'blocked',
    items,
    blockers,
    evidenceComplete: blockers.every(id => id === 'live_adapter_exists'),
  }
}
