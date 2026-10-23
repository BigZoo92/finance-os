import { describe, expect, it } from 'bun:test'
import { ledgerAlpha } from './alpha-ledger'
import { corpReliabilityDiagram } from './calibration'
import { createPrng } from './prng'
import {
  evaluateForecastPromotion,
  evaluateStrategyPromotion,
  groupSequentialLooks,
  hashPreregistration,
  historicalExpectedShortfall,
  maxDrawdown,
  pocockSpending,
  sealPreregistration,
  type DecisionRound,
  type ForecastEvidence,
  type ForecastRound,
  type GateCheckId,
  type GateEvaluation,
  type Preregistration,
  type StrategyEvidence,
} from './promotion'
import { createEProcess } from './sequential'

const DAY_MS = 86_400_000
const REGISTERED_AT = Date.parse('2026-10-01T00:00:00Z')
const iso = (time: number) => new Date(time).toISOString()

const CONTENT: Omit<Preregistration, 'hash'> = {
  hypothesis: 'A 12-month trend tilt lowers the CRPS of M0 on EU equity ETFs.',
  datasetWatermark: '2026-09-30T00:00:00Z',
  features: ['return_252', 'volatility_63'],
  universe: ['IWDA', 'CSPX', 'EIMI'],
  model: { id: 'trend', version: '1' },
  hyperparameterSearchSpace: { lookback: [63, 126, 252], shrinkage: [0.5, 1] },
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
  registeredAt: '2026-10-01T00:00:00Z',
}
const PREREGISTRATION = sealPreregistration(CONTENT)

/**
 * Daily non-overlapping rounds after registration: score differences of mean
 * `edge(index)` with uniform noise of half-width `noise`, calibrated model
 * probabilities and a constant 50 % benchmark.
 */
const forecastEvidence = ({
  seed,
  rounds,
  edge,
  noise = 0.5,
  horizonDays = 1,
  startDay = 1,
  modelBias = 0,
  registeredHash = PREREGISTRATION.hash,
}: {
  seed: number
  rounds: number
  edge: number | ((index: number) => number)
  noise?: number
  horizonDays?: number
  startDay?: number
  modelBias?: number
  registeredHash?: string
}): ForecastEvidence => {
  const prng = createPrng(seed)
  const meanAt = typeof edge === 'number' ? () => edge : edge
  return {
    registeredHash,
    rounds: Array.from({ length: rounds }, (_, index): ForecastRound => {
      const truth = 0.2 + 0.6 * prng.uniform()
      const issuedAt = REGISTERED_AT + (startDay + index) * DAY_MS
      return {
        issuedAt: iso(issuedAt),
        resolvedAt: iso(issuedAt + horizonDays * DAY_MS),
        scoreDifference: meanAt(index) + noise * (2 * prng.uniform() - 1),
        modelProbability: Math.min(1, truth + modelBias),
        benchmarkProbability: 0.5,
        outcome: prng.uniform() < truth ? 1 : 0,
        economicValue: 5 + prng.normal(),
      }
    }),
    leakageDetected: false,
    survivorshipBiasDetected: false,
  }
}

const byId = (evaluation: GateEvaluation, id: GateCheckId) =>
  evaluation.checks.find(item => item.id === id)

const failedIds = (evaluation: GateEvaluation) =>
  evaluation.checks.filter(item => !item.passed).map(item => item.id)

describe('hashPreregistration', () => {
  it('hashes the canonical content, independent of key order and of the hash field', () => {
    const reordered = Object.fromEntries(Object.entries(CONTENT).reverse()) as typeof CONTENT
    expect(hashPreregistration(reordered)).toBe(PREREGISTRATION.hash)
    expect(hashPreregistration(PREREGISTRATION)).toBe(PREREGISTRATION.hash)
    expect(PREREGISTRATION.hash).toMatch(/^[0-9a-f]{64}$/)
    const relaxed = { ...CONTENT, promotionRule: { ...CONTENT.promotionRule, alpha: 0.1 } }
    expect(hashPreregistration(relaxed)).not.toBe(PREREGISTRATION.hash)
  })

  it('refuses an invalid pre-registration when sealing', () => {
    expect(() =>
      sealPreregistration({ ...CONTENT, promotionRule: { ...CONTENT.promotionRule, alpha: 1 } })
    ).toThrow(RangeError)
    expect(() => sealPreregistration({ ...CONTENT, registeredAt: '2026-10-01' })).toThrow(
      RangeError
    )
    expect(() =>
      sealPreregistration({ ...CONTENT, datasetWatermark: '2026-10-02T00:00:00Z' })
    ).toThrow(RangeError)
    expect(() => sealPreregistration({ ...CONTENT, horizonPeriods: 0 })).toThrow(RangeError)
    expect(() =>
      sealPreregistration({ ...CONTENT, hyperparameterSearchSpace: { lookback: [] } })
    ).toThrow(RangeError)
    expect(() =>
      sealPreregistration({
        ...CONTENT,
        strategyRule: {
          minDeflatedSharpe: 0.95,
          maxBacktestOverfitting: 0.2,
          cscvSplits: 7,
          maxDrawdownExcess: 0.05,
          maxExpectedShortfallExcess: 0.005,
        },
      })
    ).toThrow(RangeError)
  })
})

describe('evaluateForecastPromotion', () => {
  it('promotes a real prospective edge once every check passes', () => {
    const evaluation = evaluateForecastPromotion(
      PREREGISTRATION,
      forecastEvidence({ seed: 1601, rounds: 400, edge: 0.3 })
    )
    expect(failedIds(evaluation)).toEqual([])
    expect(evaluation.verdict).toBe('PROMOTE')
    expect(byId(evaluation, 'e_process')?.threshold).toBe(20)
    expect(evaluateForecastPromotion.length).toBe(2)
  })

  it('continues while the evidence is insufficient', () => {
    const noEdge = evaluateForecastPromotion(
      PREREGISTRATION,
      forecastEvidence({ seed: 1602, rounds: 400, edge: 0 })
    )
    expect(noEdge.verdict).toBe('CONTINUE')
    expect(byId(noEdge, 'e_process')?.passed).toBe(false)
    expect(byId(noEdge, 'diebold_mariano')?.passed).toBe(false)

    const tooEarly = evaluateForecastPromotion(
      PREREGISTRATION,
      forecastEvidence({ seed: 1603, rounds: 40, edge: 0.3 })
    )
    expect(tooEarly.verdict).toBe('CONTINUE')
    expect(failedIds(tooEarly)).toContain('effective_resolutions')

    const empty = evaluateForecastPromotion(PREREGISTRATION, {
      registeredHash: PREREGISTRATION.hash,
      rounds: [],
      leakageDetected: false,
      survivorshipBiasDetected: false,
    })
    expect(empty.verdict).toBe('CONTINUE')
  })

  it('puts the minimum effect in H0: a real edge below δ is not promoted', () => {
    // E[d] = 0.012 > 0 but < δ = 0.02, with little noise and many rounds.
    const evidence = forecastEvidence({ seed: 1604, rounds: 1000, edge: 0.012, noise: 0.15 })
    const household = createEProcess({ bound: 1 })
    for (const round of evidence.rounds) {
      household.update(round.scoreDifference)
    }
    // An e-process for H0: E[d] ≤ 0, as in household-flows, detects the edge...
    expect(household.rejectsAt(0.05)).toBe(true)
    // ...but the registered effect is not there, so the gate does not promote.
    const evaluation = evaluateForecastPromotion(PREREGISTRATION, evidence)
    expect(byId(evaluation, 'e_process')?.passed).toBe(false)
    expect(byId(evaluation, 'mean_score_improvement')?.passed).toBe(false)
    expect(evaluation.verdict).toBe('CONTINUE')
  })

  it('rejects a tampered pre-registration, look-ahead evidence and flagged data', () => {
    const evidence = forecastEvidence({ seed: 1605, rounds: 400, edge: 0.3 })
    const tampered = {
      ...PREREGISTRATION,
      promotionRule: { ...PREREGISTRATION.promotionRule, minEffectiveResolutions: 10 },
    }
    const tamperedEvaluation = evaluateForecastPromotion(tampered, evidence)
    expect(tamperedEvaluation.verdict).toBe('REJECT')
    expect(failedIds(tamperedEvaluation)).toEqual(['preregistration_integrity'])
    // Re-sealing the relaxed rule gives a self-consistent object, but not the registry's hash.
    const resealed = sealPreregistration({
      ...CONTENT,
      promotionRule: { ...CONTENT.promotionRule, minEffectiveResolutions: 10 },
    })
    const resealedEvaluation = evaluateForecastPromotion(resealed, evidence)
    expect(resealedEvaluation.verdict).toBe('REJECT')
    expect(failedIds(resealedEvaluation)).toEqual(['preregistration_integrity'])

    const backdated = forecastEvidence({ seed: 1605, rounds: 400, edge: 0.3, startDay: -30 })
    const backdatedEvaluation = evaluateForecastPromotion(PREREGISTRATION, backdated)
    expect(backdatedEvaluation.verdict).toBe('REJECT')
    expect(byId(backdatedEvaluation, 'prospective_evidence')?.value).toBe(31)

    expect(
      evaluateForecastPromotion(PREREGISTRATION, { ...evidence, leakageDetected: true }).verdict
    ).toBe('REJECT')
    expect(
      evaluateForecastPromotion(PREREGISTRATION, { ...evidence, survivorshipBiasDetected: true })
        .verdict
    ).toBe('REJECT')
  })

  it('rejects a model that is significantly worse than the benchmark', () => {
    const evaluation = evaluateForecastPromotion(
      PREREGISTRATION,
      forecastEvidence({ seed: 1606, rounds: 300, edge: -0.3 })
    )
    expect(evaluation.verdict).toBe('REJECT')
    expect(byId(evaluation, 'not_significantly_worse')?.passed).toBe(false)
  })

  it('rejects once the stopping budget is used up without promotion', () => {
    // Exactly at the registered budget of resolutions: no further round may be collected.
    const longClock = sealPreregistration({
      ...CONTENT,
      stoppingRule: { maxDurationDays: 10 * 365, maxResolutions: 2000 },
    })
    const atLimit = evaluateForecastPromotion(
      longClock,
      forecastEvidence({ seed: 1607, rounds: 2000, edge: 0, registeredHash: longClock.hash })
    )
    expect(byId(atLimit, 'stopping_rule')?.passed).toBe(true)
    expect(byId(atLimit, 'stopping_rule')?.value).toBe(1)
    expect(atLimit.verdict).toBe('REJECT')
    const beyond = evaluateForecastPromotion(
      PREREGISTRATION,
      forecastEvidence({ seed: 1607, rounds: 2001, edge: 0 })
    )
    expect(byId(beyond, 'stopping_rule')?.passed).toBe(false)
    expect(beyond.verdict).toBe('REJECT')
    const shortClock = sealPreregistration({
      ...CONTENT,
      stoppingRule: { maxDurationDays: 30, maxResolutions: 2000 },
    })
    expect(
      evaluateForecastPromotion(
        shortClock,
        forecastEvidence({ seed: 1607, rounds: 40, edge: 0, registeredHash: shortClock.hash })
      ).verdict
    ).toBe('REJECT')
  })

  it('counts overlapping horizons as the independent windows they are', () => {
    const monthly = sealPreregistration({ ...CONTENT, horizonPeriods: 21 })
    // 400 daily forecasts of 21-day outcomes, issued on days 1 … 400: windows start on
    // days 1, 22, …, 400, so 20 independent windows.
    const evaluation = evaluateForecastPromotion(
      monthly,
      forecastEvidence({
        seed: 1608,
        rounds: 400,
        edge: 0.3,
        horizonDays: 21,
        registeredHash: monthly.hash,
      })
    )
    expect(byId(evaluation, 'effective_resolutions')?.value).toBe(20)
    expect(byId(evaluation, 'effective_resolutions')?.passed).toBe(false)
    expect(evaluation.verdict).toBe('CONTINUE')
  })

  it('requires calibration, an economic effect and a stable sign', () => {
    const miscalibrated = evaluateForecastPromotion(
      PREREGISTRATION,
      forecastEvidence({ seed: 1609, rounds: 400, edge: 0.3, modelBias: 0.3 })
    )
    expect(failedIds(miscalibrated)).toEqual(['calibration_not_degraded'])

    const strict = sealPreregistration({
      ...CONTENT,
      promotionRule: { ...CONTENT.promotionRule, minEconomicEffect: 6 },
    })
    expect(
      failedIds(
        evaluateForecastPromotion(
          strict,
          forecastEvidence({ seed: 1610, rounds: 400, edge: 0.3, registeredHash: strict.hash })
        )
      )
    ).toEqual(['economic_effect'])

    // A strong edge in the first two thirds that vanishes in the last third.
    const fading = evaluateForecastPromotion(
      PREREGISTRATION,
      forecastEvidence({ seed: 1611, rounds: 600, edge: index => (index < 400 ? 0.4 : -0.05) })
    )
    expect(byId(fading, 'mean_score_improvement')?.passed).toBe(true)
    expect(byId(fading, 'sign_stability')?.passed).toBe(false)
    expect(fading.verdict).toBe('CONTINUE')
  })

  it('does not penalise a calibrated model for being sharper than a constant benchmark', () => {
    // With 150 distinct calibrated probabilities, PAV fits noise: the raw MCB gap to the
    // constant 50 % benchmark exceeds the 0.01 tolerance although both are calibrated.
    const evidence = forecastEvidence({ seed: 1613, rounds: 150, edge: 0.3 })
    const outcomes = evidence.rounds.map(round => round.outcome)
    const rawGap =
      corpReliabilityDiagram({
        forecasts: evidence.rounds.map(round => round.modelProbability),
        outcomes,
      }).decomposition.miscalibration -
      corpReliabilityDiagram({
        forecasts: evidence.rounds.map(round => round.benchmarkProbability),
        outcomes,
      }).decomposition.miscalibration
    expect(rawGap).toBeGreaterThan(0.01)
    const evaluation = evaluateForecastPromotion(PREREGISTRATION, evidence)
    expect(byId(evaluation, 'calibration_not_degraded')?.passed).toBe(true)
    // Same inputs, same verdict: the consistency resampling is seeded by the hash.
    expect(evaluateForecastPromotion(PREREGISTRATION, evidence)).toEqual(evaluation)
  })

  it('rejects evidence that breaks the registered contract', () => {
    const evidence = forecastEvidence({ seed: 1612, rounds: 10, edge: 0 })
    const [first, ...rest] = evidence.rounds
    const outOfBound = { ...evidence, rounds: [{ ...first, scoreDifference: 1.5 }, ...rest] }
    expect(() =>
      evaluateForecastPromotion(PREREGISTRATION, outOfBound as ForecastEvidence)
    ).toThrow(RangeError)
    const badTime = { ...evidence, rounds: [{ ...first, issuedAt: '2026-11-01 10:00' }] }
    expect(() => evaluateForecastPromotion(PREREGISTRATION, badTime as ForecastEvidence)).toThrow(
      RangeError
    )
  })
})

describe('risk measures', () => {
  it('computes the maximum drawdown of the compounded wealth path', () => {
    // 1 → 1.1 → 0.88 → 0.968 → 1.1616: worst drawdown 1 − 0.88/1.1 = 20 %.
    expect(maxDrawdown([0.1, -0.2, 0.1, 0.2])).toBeCloseTo(0.2, 14)
    expect(maxDrawdown([0.01, 0.02])).toBe(0)
    expect(maxDrawdown([])).toBe(0)
    expect(() => maxDrawdown([-1.5])).toThrow(RangeError)
  })

  it('computes the historical expected shortfall as a positive loss', () => {
    const returns = Array.from({ length: 40 }, (_, index) => (index - 20) / 100)
    // ⌈0.05·40⌉ = 2 worst returns: −0.20 and −0.19.
    expect(historicalExpectedShortfall(returns)).toBeCloseTo(0.195, 14)
    expect(historicalExpectedShortfall([0.01, -0.03, 0.02])).toBeCloseTo(0.03, 14)
    expect(() => historicalExpectedShortfall([])).toThrow(RangeError)
  })
})

describe('evaluateStrategyPromotion', () => {
  const strategyPreregistration = sealPreregistration({
    ...CONTENT,
    promotionRule: { ...CONTENT.promotionRule, minEconomicEffect: 1 },
    strategyRule: {
      minDeflatedSharpe: 0.95,
      maxBacktestOverfitting: 0.2,
      cscvSplits: 8,
      maxDrawdownExcess: 0.05,
      maxExpectedShortfallExcess: 0.005,
    },
  })
  const registeredHash = strategyPreregistration.hash

  /**
   * 300 daily decisions, 500 daily excess returns of the strategy and its
   * benchmark, and a 480 × 6 matrix of daily trial returns in the same units,
   * where configuration 2 carries a genuine edge when `dominant`.
   */
  const strategyEvidence = ({
    seed,
    taxDrag = 6,
    fees = 3,
    edge = 0.003,
    dominant = true,
    totalTrials = 6,
    trialSharpeVariance = 0.001,
  }: {
    seed: number
    taxDrag?: number
    fees?: number
    edge?: number
    dominant?: boolean
    totalTrials?: number
    trialSharpeVariance?: number
  }): StrategyEvidence => {
    const prng = createPrng(seed)
    const decisions = Array.from({ length: 300 }, (_, index): DecisionRound => {
      const issuedAt = REGISTERED_AT + (index + 1) * DAY_MS
      const grossValue = 10 + 20 * prng.normal()
      return {
        issuedAt: iso(issuedAt),
        resolvedAt: iso(issuedAt + DAY_MS),
        grossValue,
        netOfFeesValue: grossValue - fees,
        netOfTaxesValue: grossValue - taxDrag,
      }
    })
    const benchmarkReturns = Array.from({ length: 500 }, () => 0.0003 + 0.01 * prng.normal())
    const strategyReturns = benchmarkReturns.map(value => value + edge + 0.002 * prng.normal())
    const trialPerformance = Array.from({ length: 480 }, () =>
      Array.from(
        { length: 6 },
        (_, column) => (dominant && column === 2 ? 0.003 : 0) + 0.01 * prng.normal()
      )
    )
    return {
      forecast: forecastEvidence({ seed: seed + 1, rounds: 400, edge: 0.3, registeredHash }),
      decisions,
      strategyReturns,
      benchmarkReturns,
      totalTrials,
      trialSharpeVariance,
      trialPerformance,
    }
  }

  it('promotes when forecast, decision, net, risk, DSR and PBO checks all pass', () => {
    const evaluation = evaluateStrategyPromotion(
      strategyPreregistration,
      strategyEvidence({ seed: 1701 })
    )
    expect(failedIds(evaluation)).toEqual([])
    expect(evaluation.verdict).toBe('PROMOTE')
  })

  it('needs value after taxes, not only before', () => {
    const evaluation = evaluateStrategyPromotion(
      strategyPreregistration,
      strategyEvidence({ seed: 1702, taxDrag: 12 })
    )
    expect(failedIds(evaluation)).toEqual(['net_of_taxes', 'cost_stress'])
    expect(evaluation.verdict).toBe('CONTINUE')
  })

  it('does not promote an edge that doubled fees and slippage would erase', () => {
    // Positive after the registered costs and taxes (≈ +3 per decision) …
    const thin = strategyEvidence({ seed: 1702, fees: 5, taxDrag: 7 })
    const evaluation = evaluateStrategyPromotion(strategyPreregistration, thin)
    expect(byId(evaluation, 'net_of_fees')?.passed).toBe(true)
    expect(byId(evaluation, 'net_of_taxes')?.passed).toBe(true)
    // … but negative with fees and slippage at 2× the registered model (≈ 3 − 5).
    const stress = byId(evaluation, 'cost_stress')
    expect(stress?.passed).toBe(false)
    expect(stress?.value as number).toBeLessThan(0)
    expect(failedIds(evaluation)).toEqual(['cost_stress'])
    expect(evaluation.verdict).not.toBe('PROMOTE')
    // A wider margin survives the stress: the check is not a blanket veto.
    const robust = evaluateStrategyPromotion(
      strategyPreregistration,
      strategyEvidence({ seed: 1702, fees: 1, taxDrag: 3 })
    )
    expect(byId(robust, 'cost_stress')?.passed).toBe(true)
  })

  it('applies a registered cost stress multiplier and refuses one below 1', () => {
    const { hash: _hash, ...content } = strategyPreregistration
    const harsh = sealPreregistration({
      ...content,
      strategyRule: { ...content.strategyRule, costStressMultiplier: 4 },
    })
    const evidence = strategyEvidence({ seed: 1702, fees: 1, taxDrag: 3 })
    const evaluation = evaluateStrategyPromotion(harsh, {
      ...evidence,
      forecast: { ...evidence.forecast, registeredHash: harsh.hash },
    })
    // 7 − 3 × 1 = 4 per decision on average: still positive at 4×.
    expect(byId(evaluation, 'cost_stress')?.detail).toContain('4×')
    expect(() =>
      sealPreregistration({
        ...content,
        strategyRule: { ...content.strategyRule, costStressMultiplier: 0.5 },
      })
    ).toThrow(RangeError)
  })

  it('deflates the Sharpe ratio with every trial ever run', () => {
    const honest = evaluateStrategyPromotion(
      strategyPreregistration,
      strategyEvidence({ seed: 1703 })
    )
    const allTrials = evaluateStrategyPromotion(
      strategyPreregistration,
      strategyEvidence({ seed: 1703, totalTrials: 1_000_000 })
    )
    expect(byId(honest, 'deflated_sharpe')?.passed).toBe(true)
    expect(byId(allTrials, 'deflated_sharpe')?.passed).toBe(false)
    expect(allTrials.verdict).toBe('CONTINUE')
    // The registry cannot under-report: the 3 × 2 grid is a floor on N...
    const underReported = evaluateStrategyPromotion(
      strategyPreregistration,
      strategyEvidence({ seed: 1703, totalTrials: 1 })
    )
    expect(byId(underReported, 'deflated_sharpe')?.detail).toContain('N = 6 trials')
    // ...and a zero cross-trial variance cannot switch deflation off: the trial matrix
    // shows how dispersed the trials' Sharpe ratios are.
    const zeroVariance = evaluateStrategyPromotion(
      strategyPreregistration,
      strategyEvidence({ seed: 1703, totalTrials: 1_000_000, trialSharpeVariance: 0 })
    )
    expect(byId(zeroVariance, 'deflated_sharpe')?.passed).toBe(false)
  })

  it('refuses a selection that is overfit and a strategy riskier than its benchmark', () => {
    const noise = evaluateStrategyPromotion(
      strategyPreregistration,
      strategyEvidence({ seed: 1704, dominant: false })
    )
    expect(byId(noise, 'backtest_overfitting')?.passed).toBe(false)

    const evidence = strategyEvidence({ seed: 1705 })
    // Three times the benchmark's exposure: deeper drawdowns and fatter losses.
    const levered = evaluateStrategyPromotion(strategyPreregistration, {
      ...evidence,
      strategyReturns: evidence.benchmarkReturns.map(value => 3 * value),
    })
    expect(byId(levered, 'max_drawdown')?.passed).toBe(false)
    expect(byId(levered, 'expected_shortfall')?.passed).toBe(false)
  })

  it('reports an unreadable trial matrix instead of throwing', () => {
    const evidence = strategyEvidence({ seed: 1709 })
    // A cash-carry configuration: constant non-zero returns, an infinite Sharpe ratio.
    const withCarry = evidence.trialPerformance.map(row => [...row.slice(0, 5), 0.0001])
    const evaluation = evaluateStrategyPromotion(strategyPreregistration, {
      ...evidence,
      trialPerformance: withCarry,
    })
    const overfitting = byId(evaluation, 'backtest_overfitting')
    expect(overfitting?.passed).toBe(false)
    expect(overfitting?.value).toBeNull()
    expect(overfitting?.detail).toContain('PBO cannot be measured')
    expect(evaluation.verdict).toBe('CONTINUE')
  })

  it('needs forecast value and inherits its fatal failures', () => {
    const evidence = strategyEvidence({ seed: 1706 })
    const withoutForecastEdge = evaluateStrategyPromotion(strategyPreregistration, {
      ...evidence,
      forecast: forecastEvidence({ seed: 1707, rounds: 400, edge: 0, registeredHash }),
    })
    expect(byId(withoutForecastEdge, 'forecast_value')?.passed).toBe(false)
    expect(withoutForecastEdge.verdict).toBe('CONTINUE')
    // Forecasts significantly worse than the benchmark end the strategy experiment.
    const harmful = evaluateStrategyPromotion(strategyPreregistration, {
      ...evidence,
      forecast: forecastEvidence({ seed: 1707, rounds: 300, edge: -0.3, registeredHash }),
    })
    expect(byId(harmful, 'not_significantly_worse')?.passed).toBe(false)
    expect(harmful.verdict).toBe('REJECT')
    const leaking = evaluateStrategyPromotion(strategyPreregistration, {
      ...evidence,
      forecast: { ...evidence.forecast, leakageDetected: true },
    })
    expect(leaking.verdict).toBe('REJECT')
  })

  it('requires a pre-registered strategy rule and aligned returns', () => {
    const evidence = strategyEvidence({ seed: 1708 })
    expect(() =>
      evaluateStrategyPromotion(
        PREREGISTRATION as Parameters<typeof evaluateStrategyPromotion>[0],
        evidence
      )
    ).toThrow(RangeError)
    expect(() =>
      evaluateStrategyPromotion(strategyPreregistration, {
        ...evidence,
        benchmarkReturns: evidence.benchmarkReturns.slice(1),
      })
    ).toThrow(RangeError)
  })
})

describe('group-sequential promotion', () => {
  it('spends exactly α by the last look, increasingly', () => {
    expect(pocockSpending(0.05, 0)).toBe(0)
    expect(pocockSpending(0.05, 1)).toBeCloseTo(0.05, 15)
    expect(pocockSpending(0.05, 0.25)).toBeGreaterThan(0.05 / 3)
    expect(pocockSpending(0.05, 0.5)).toBeGreaterThan(pocockSpending(0.05, 0.25))
  })

  /** Daily rounds of an h-day horizon: overlapping windows make d_t an MA(h − 1). */
  const overlappingRounds = (seed: number, count: number, mean: number, h: number) => {
    const prng = createPrng(seed)
    const shocks = Array.from({ length: count + h }, () => prng.normal())
    return Array.from({ length: count }, (_, day) => ({
      issuedMs: REGISTERED_AT + day * DAY_MS,
      resolvedMs: REGISTERED_AT + (day + h) * DAY_MS,
      scoreDifference:
        mean + (0.05 / Math.sqrt(h)) * shocks.slice(day, day + h).reduce((a, b) => a + b, 0),
    }))
  }
  const looks = [24, 36, 48, 72, 96]

  it('keeps the chance of any false promotion over all looks at or below α', () => {
    const experiments = 400
    let promoted = 0
    for (let seed = 1; seed <= experiments; seed += 1) {
      // On the boundary of H0: the mean improvement equals the minimum effect.
      const results = groupSequentialLooks({
        rounds: overlappingRounds(seed, 96 * 7, 0.01, 7),
        looks,
        alpha: 0.05,
        minimumEffect: 0.01,
        horizonPeriods: 7,
      })
      expect(results).toHaveLength(looks.length)
      if (results.some(look => look.crossed)) promoted += 1
    }
    // α = 0.05 with 400 experiments: the Monte Carlo standard error is about 0.011.
    expect(promoted / experiments).toBeLessThan(0.075)
  })

  it('has power where the bounded e-process has none', () => {
    let promoted = 0
    let firstLookSum = 0
    for (let seed = 1; seed <= 100; seed += 1) {
      const results = groupSequentialLooks({
        rounds: overlappingRounds(1_000 + seed, 96 * 7, 0.033, 7),
        looks,
        alpha: 0.05 / 6,
        minimumEffect: 0.01,
        horizonPeriods: 7,
      })
      const first = results.findIndex(look => look.crossed)
      if (first >= 0) {
        promoted += 1
        firstLookSum += valueAtLook(first)
      }
    }
    expect(promoted / 100).toBeGreaterThan(0.9)
    // On average well before the last look.
    expect(firstLookSum / promoted).toBeLessThan(72)
  })
  const valueAtLook = (index: number) => looks[index] as number

  it('promotes through a crossed look when the e-process is still short of 1/α', () => {
    const design = sealPreregistration({
      ...CONTENT,
      promotionRule: { ...CONTENT.promotionRule, groupSequential: { looks: [100, 200, 300, 400] } },
    })
    const evidence = forecastEvidence({
      seed: 22,
      rounds: 120,
      edge: 0.1,
      registeredHash: design.hash,
    })
    const evaluation = evaluateForecastPromotion(design, evidence)
    expect(byId(evaluation, 'e_process')?.passed).toBe(false)
    expect(byId(evaluation, 'group_sequential')?.passed).toBe(true)
    expect(evaluation.verdict).toBe('PROMOTE')
    // The same evidence under a pre-registration sealed without the design: the e-process alone.
    const legacy = evaluateForecastPromotion(PREREGISTRATION, {
      ...evidence,
      registeredHash: PREREGISTRATION.hash,
    })
    expect(byId(legacy, 'group_sequential')).toBeUndefined()
    expect(legacy.verdict).toBe('CONTINUE')
  })

  it('refuses a look schedule that is not strictly increasing', () => {
    for (const bad of [[], [10, 10], [1, 5], [20, 10]]) {
      expect(() =>
        sealPreregistration({
          ...CONTENT,
          promotionRule: { ...CONTENT.promotionRule, groupSequential: { looks: bad } },
        })
      ).toThrow(RangeError)
    }
  })
})

describe('anytime-valid promotion with a family-wise ledger slot', () => {
  const familyWise = { ledger: 'test', familyAlpha: 0.05, slot: 3, scale: 32 }
  const anytimeValid = { plannedRounds: 200, maxBetFraction: 0.9, priorStandardDeviation: 0.05 }
  const design = sealPreregistration({
    ...CONTENT,
    promotionRule: {
      ...CONTENT.promotionRule,
      alpha: ledgerAlpha(familyWise),
      familyWise,
      anytimeValid,
    },
  })
  /** Rounds whose loss could never exceed 0.05: d ∈ [edge − 0.1, edge + 0.1] with edge ≥ 0.05. */
  const bounded = (seed: number, rounds: number, edge: number, lossBound: number | undefined) => {
    const evidence = forecastEvidence({
      seed,
      rounds,
      edge,
      noise: 0.1,
      registeredHash: design.hash,
    })
    return {
      ...evidence,
      rounds: evidence.rounds.map(round =>
        lossBound === undefined ? round : { ...round, lossBound }
      ),
    }
  }

  it('seals the ledger level and refuses any other α or a second sequential path', () => {
    expect(design.promotionRule.alpha).toBeCloseTo((0.05 * 32) / (34 * 35), 15)
    expect(() =>
      sealPreregistration({
        ...CONTENT,
        promotionRule: { ...CONTENT.promotionRule, alpha: 0.05, familyWise },
      })
    ).toThrow(RangeError)
    expect(() =>
      sealPreregistration({
        ...CONTENT,
        promotionRule: {
          ...CONTENT.promotionRule,
          anytimeValid,
          groupSequential: { looks: [50, 100] },
        },
      })
    ).toThrow(RangeError)
  })

  it('promotes a clear improvement through predictable loss bounds, not through the global bound', () => {
    const tight = evaluateForecastPromotion(design, bounded(31, 150, 0.05, 0.05))
    expect(byId(tight, 'e_process')?.passed).toBe(true)
    expect(byId(tight, 'e_process')?.detail).toContain('predictable loss bounds')
    expect(byId(tight, 'group_sequential')).toBeUndefined()
    expect(tight.verdict).toBe('PROMOTE')
    // Without per-round bounds the registered bound 1 caps every bet: no promotion yet.
    const loose = evaluateForecastPromotion(design, bounded(31, 150, 0.05, undefined))
    expect(byId(loose, 'e_process')?.passed).toBe(false)
    expect(loose.verdict).toBe('CONTINUE')
  })

  it('refuses a round whose score difference breaks its own loss bound', () => {
    expect(() => evaluateForecastPromotion(design, bounded(32, 150, 0.0, 0.01))).toThrow(RangeError)
  })
})
