import { describe, expect, it } from 'bun:test'
import { evaluateLiveCanaryGate, LIVE_ADAPTER_EXISTS, type LiveCanaryEvidence } from './live-gate'

const now = new Date('2026-10-21T09:00:00.000Z')

const complete: LiveCanaryEvidence = {
  strategyPromotedProspectively: true,
  paperPeriod: {
    startedAt: '2026-06-01T00:00:00.000Z',
    endedAt: '2026-10-01T00:00:00.000Z',
    ordersSubmitted: 24,
  },
  unresolvedExecutionIncidents: 0,
  slippageModel: { calibrated: true, sampleSize: 24 },
  riskGatesVerifiedAt: '2026-10-15T00:00:00.000Z',
  killSwitchDrill: { lastDrillAt: '2026-10-10T00:00:00.000Z', secondsToCancel: 12 },
  backupRecovery: { healthy: true, lastRestoreTestAt: '2026-09-15T00:00:00.000Z' },
  monitoringHealthy: true,
  regulatoryReviewedAt: '2026-10-20T00:00:00.000Z',
  ownerApproval: { signatureVerified: true, capitalBoundEur: 250 },
}

describe('live canary gate', () => {
  it('stays blocked even with complete evidence, because no live adapter exists', () => {
    expect(LIVE_ADAPTER_EXISTS).toBe(false)
    const decision = evaluateLiveCanaryGate(complete, now)
    expect(decision.decision).toBe('blocked')
    expect(decision.blockers).toEqual(['live_adapter_exists'])
    expect(decision.evidenceComplete).toBe(true)
  })

  it('never assumes a capital bound: a missing one blocks', () => {
    const decision = evaluateLiveCanaryGate(
      { ...complete, ownerApproval: { signatureVerified: true, capitalBoundEur: null } },
      now
    )
    expect(decision.blockers).toContain('owner_signed_approval')
    expect(decision.evidenceComplete).toBe(false)
    expect(evaluateLiveCanaryGate({ ...complete, ownerApproval: null }, now).blockers).toContain(
      'owner_signed_approval'
    )
  })

  it('lists every missing piece of evidence', () => {
    const decision = evaluateLiveCanaryGate(
      {
        strategyPromotedProspectively: false,
        paperPeriod: { startedAt: '2026-10-01T00:00:00.000Z', endedAt: null, ordersSubmitted: 2 },
        unresolvedExecutionIncidents: 1,
        slippageModel: { calibrated: false, sampleSize: 0 },
        riskGatesVerifiedAt: null,
        killSwitchDrill: { lastDrillAt: '2026-08-01T00:00:00.000Z', secondsToCancel: 90 },
        backupRecovery: { healthy: false, lastRestoreTestAt: null },
        monitoringHealthy: false,
        regulatoryReviewedAt: '2026-09-01T00:00:00.000Z',
        ownerApproval: { signatureVerified: false, capitalBoundEur: 1_000 },
      },
      now
    )
    expect(decision.decision).toBe('blocked')
    expect(decision.blockers).toEqual([
      'strategy_promoted_prospectively',
      'paper_period_completed',
      'no_unresolved_execution_incident',
      'slippage_model_calibrated',
      'risk_gates_verified',
      'kill_switch_drill',
      'backup_recovery_healthy',
      'monitoring_healthy',
      'regulatory_review_current',
      'owner_signed_approval',
      'live_adapter_exists',
    ])
  })
})
