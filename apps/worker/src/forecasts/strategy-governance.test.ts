import { describe, expect, it } from 'bun:test'
import {
  sealPreregistration,
  type Preregistration,
  type StrategyEvidence,
} from '@finance-os/finance-engine/evaluation'
import { noStrategyEvidence, runStrategyGovernance } from './strategy-governance'

const REGISTERED_AT = '2026-10-01T00:00:00.000Z'

const CONTENT: Omit<Preregistration, 'hash'> = {
  hypothesis: 'A trend tilt adds value net of fees and taxes on EU equity ETFs.',
  datasetWatermark: '2026-09-30T00:00:00Z',
  features: ['return_252'],
  universe: ['IWDA'],
  model: { id: 'trend-strategy', version: '1' },
  hyperparameterSearchSpace: {},
  benchmark: 'M0',
  costModel: 'ibkr-tiered-2026',
  taxModel: 'fr-2026',
  metric: { name: 'crps', differenceBound: 1 },
  minimumEffect: 0.02,
  horizonPeriods: 1,
  stoppingRule: { maxDurationDays: 3 * 365, maxResolutions: 2000 },
  promotionRule: {
    alpha: 0.05,
    minEffectiveResolutions: 100,
    maxCalibrationDegradation: 0.01,
    minEconomicEffect: 0,
    stabilitySubperiods: 3,
  },
  registeredAt: REGISTERED_AT,
}

const strategy = sealPreregistration({
  ...CONTENT,
  strategyRule: {
    minDeflatedSharpe: 0.95,
    maxBacktestOverfitting: 0.2,
    cscvSplits: 8,
    maxDrawdownExcess: 0.05,
    maxExpectedShortfallExcess: 0.005,
  },
})
const forecast = sealPreregistration({ ...CONTENT, model: { id: 'trend', version: '1' } })

const row = (preregistration: Preregistration, kind: 'forecast' | 'strategy') => ({
  id: 1,
  modelId: preregistration.model.id,
  modelVersion: preregistration.model.version,
  kind,
  preregistration: preregistration as unknown as Record<string, unknown>,
  hash: preregistration.hash,
  registeredAt: new Date(REGISTERED_AT),
  recordedAt: new Date(REGISTERED_AT),
})

const fakeAlpha = (rows: ReturnType<typeof row>[]) => {
  const verdicts: Array<Record<string, unknown>> = []
  return {
    verdicts,
    alpha: {
      listRegistrations: async () => rows,
      recordVerdict: async (input: Record<string, unknown>) => {
        verdicts.push(input)
      },
    },
  }
}

/** Strongly favourable figures, but every round predates the registration: a backtest. */
const backtestEvidence = (hash: string): StrategyEvidence => {
  const day = (offset: number) =>
    new Date(Date.parse(REGISTERED_AT) + offset * 86_400_000).toISOString()
  return {
    forecast: {
      registeredHash: hash,
      rounds: Array.from({ length: 200 }, (_, index) => ({
        issuedAt: day(-300 + index),
        resolvedAt: day(-299 + index),
        scoreDifference: 0.4,
        modelProbability: 0.6,
        benchmarkProbability: 0.5,
        outcome: 1,
        economicValue: 5,
      })),
      leakageDetected: false,
      survivorshipBiasDetected: false,
    },
    decisions: Array.from({ length: 200 }, (_, index) => ({
      issuedAt: day(-300 + index),
      resolvedAt: day(-299 + index),
      grossValue: 20,
      netOfFeesValue: 18,
      netOfTaxesValue: 15,
    })),
    strategyReturns: [0.01, 0.02, 0.01],
    benchmarkReturns: [0, 0.01, 0],
    totalTrials: 1,
    trialSharpeVariance: 0,
    trialPerformance: [],
  }
}

describe('runStrategyGovernance', () => {
  it('states that no strategy is registered and evaluates nothing', async () => {
    const { alpha, verdicts } = fakeAlpha([row(forecast, 'forecast')])
    let asked = 0
    const result = await runStrategyGovernance(
      { alpha },
      {
        now: new Date('2026-12-01T00:00:00Z'),
        evidenceFor: () => {
          asked += 1
          return null
        },
      }
    )
    expect(result).toEqual({ registered: 0, evaluated: [], awaitingEvidence: 0 })
    expect(asked).toBe(0)
    expect(verdicts).toEqual([])
  })

  it('leaves a registered strategy without a verdict while it has no prospective evidence', async () => {
    const { alpha, verdicts } = fakeAlpha([row(forecast, 'forecast'), row(strategy, 'strategy')])
    const result = await runStrategyGovernance(
      { alpha },
      { now: new Date('2026-12-01T00:00:00Z'), evidenceFor: noStrategyEvidence }
    )
    expect(result).toEqual({ registered: 1, evaluated: [], awaitingEvidence: 1 })
    expect(verdicts).toEqual([])
  })

  it('judges a strategy with the strategy gate only, and never promotes on backtest rounds', async () => {
    const { alpha, verdicts } = fakeAlpha([row(strategy, 'strategy')])
    const result = await runStrategyGovernance(
      { alpha },
      {
        now: new Date('2026-12-01T00:00:00Z'),
        evidenceFor: registration => backtestEvidence(registration.hash),
      }
    )
    expect(result.registered).toBe(1)
    expect(result.evaluated).toHaveLength(1)
    expect(result.evaluated[0]?.verdict).not.toBe('PROMOTE')
    const recorded = verdicts[0] as { checks: Array<{ id: string; passed: boolean }> }
    expect(verdicts[0]).toMatchObject({
      registrationHash: strategy.hash,
      evidenceKind: 'prospective',
    })
    const failed = recorded.checks.filter(item => !item.passed).map(item => item.id)
    expect(failed).toContain('prospective_evidence')
    // Net-of-cost checks come from the strategy gate, never from a forecast gate.
    const ids = recorded.checks.map(item => item.id)
    expect(ids).toEqual(expect.arrayContaining(['net_of_fees', 'net_of_taxes', 'cost_stress']))
  })

  it('ignores a strategy registration replaced by an amendment', async () => {
    const amended = sealPreregistration({
      ...CONTENT,
      strategyRule: strategy.strategyRule,
      amends: strategy.hash,
    } as Omit<Preregistration, 'hash'>)
    const { alpha } = fakeAlpha([row(strategy, 'strategy'), row(amended, 'strategy')])
    const result = await runStrategyGovernance(
      { alpha },
      { now: new Date('2026-12-01T00:00:00Z'), evidenceFor: noStrategyEvidence }
    )
    expect(result).toEqual({ registered: 1, evaluated: [], awaitingEvidence: 1 })
  })
})
