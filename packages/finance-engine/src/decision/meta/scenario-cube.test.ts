import { describe, expect, it } from 'bun:test'
import { normalQuantile } from '../../evaluation/normal'
import { RETURN_QUANTILE_LEVELS } from '../../forecast/market/types'
import {
  cubeRow,
  evaluateScenarioCube,
  WEALTH_FLOOR_FRACTION,
  type CubeAccount,
  type CubeCandidate,
  type ScenarioCubeInput,
  type ScenarioCubeResult,
} from './scenario-cube'
import { generateScenarios } from './scenario-generator'

const lognormal = (mu: number, sigma: number) => ({
  levels: [...RETURN_QUANTILE_LEVELS],
  quantiles: RETURN_QUANTILE_LEVELS.map(p => Math.exp(mu + sigma * normalQuantile(p)) - 1),
})

const cashAccount = (horizons: number, rate = 0.3, lossOffset = true): CubeAccount => ({
  liquidationTaxRate: rate,
  cashYield: Array.from({ length: horizons }, () => 0.02),
  lossOffset,
})

/** Two risky instruments, two accounts, two horizons, generated with a copula. */
const riskyInput = (
  overrides: Partial<ScenarioCubeInput> = {},
  seed = 11,
  scenarioCount = 4000
): ScenarioCubeInput => {
  const scenarios = generateScenarios({
    marginals: [
      [lognormal(0.03, 0.15), lognormal(0.06, 0.22)],
      [lognormal(0.01, 0.05), lognormal(0.02, 0.07)],
    ],
    correlation: [
      [1, 0.3],
      [0.3, 1],
    ],
    scenarioCount,
    seed,
  })
  const candidates: CubeCandidate[] = [
    { label: 'DO_NOTHING', positions: [], cashEur: [10_000, 0], immediateCostEur: 0 },
    {
      label: 'BUY_EQUITY',
      positions: [
        { account: 0, instrument: 0, valueEur: 6_000, costBasisEur: 6_000 },
        { account: 1, instrument: 1, valueEur: 3_000, costBasisEur: 2_500 },
      ],
      cashEur: [990, 0],
      immediateCostEur: 10,
    },
    {
      label: 'ALL_IN',
      positions: [{ account: 0, instrument: 0, valueEur: 9_990, costBasisEur: 9_990 }],
      cashEur: [0, 0],
      immediateCostEur: 10,
    },
  ]
  return {
    instrumentCount: 2,
    horizons: [{ years: 1 }, { years: 3 }],
    scenarioCount,
    returns: scenarios.returns,
    accounts: [cashAccount(2), cashAccount(2, 0.172, false)],
    candidates,
    utility: { relativeRiskAversion: 3, initialWealthEur: 10_000 },
    baselineIndex: 0,
    ...overrides,
  }
}

const METRICS = [
  'meanWealthEur',
  'stdevWealthEur',
  'certaintyEquivalentEur',
  'ceStdErrEur',
  'ceAnnualizedReturn',
  'cvar95Eur',
  'probBelowInitial',
  'deltaCeEur',
  'deltaCeStdErrEur',
] as const

const expectBitIdenticalRows = (
  left: ScenarioCubeResult,
  leftIndex: number,
  right: ScenarioCubeResult,
  rightIndex: number
) => {
  for (let h = 0; h < left.horizonCount; h += 1) {
    for (const metric of METRICS) {
      const a = left[metric][leftIndex * left.horizonCount + h] as number
      const b = right[metric][rightIndex * right.horizonCount + h] as number
      expect(Object.is(a, b)).toBe(true)
    }
  }
}

describe('scenario cube', () => {
  it('matches a hand-computed two-scenario example (tax, loss offset, cash, cost)', () => {
    const input: ScenarioCubeInput = {
      instrumentCount: 2,
      horizons: [{ years: 1 }],
      scenarioCount: 2,
      returns: Float64Array.from([0.1, -0.2, -0.1, 0.3]),
      accounts: [
        { liquidationTaxRate: 0.3, cashYield: [0.02], lossOffset: false },
        { liquidationTaxRate: 0.3, cashYield: [0], lossOffset: true },
      ],
      candidates: [
        {
          label: 'MIXED',
          positions: [
            { account: 0, instrument: 0, valueEur: 1000, costBasisEur: 900 },
            { account: 0, instrument: 1, valueEur: 1000, costBasisEur: 1000 },
            { account: 1, instrument: 0, valueEur: 500, costBasisEur: 400 },
            { account: 1, instrument: 1, valueEur: 500, costBasisEur: 600 },
          ],
          cashEur: [100, 0],
          immediateCostEur: 10,
        },
      ],
      utility: { relativeRiskAversion: 1, initialWealthEur: 3000, goalThresholdEur: [3300] },
      baselineIndex: 0,
    }
    // s0: account 0 taxes only the +200 gain (no offset): 1900 + 102 − 60; account 1 nets
    //     +150 − 200 < 0, no tax: 950. W = 2892 − 10 = 2882.
    // s1: account 0: 2200 + 102 − 0.3·300; account 1: 1100 − 0.3·100. W = 3282 − 10 = 3272.
    const row = cubeRow(evaluateScenarioCube(input), 0, 0)
    expect(row.meanWealthEur).toBeCloseTo(3077, 9)
    expect(row.stdevWealthEur).toBeCloseTo(195 * Math.SQRT2, 9)
    expect(row.certaintyEquivalentEur).toBeCloseTo(Math.sqrt(2882 * 3272), 8)
    expect(row.cvar95Eur).toBeCloseTo(-118, 9)
    expect(row.probBelowInitial).toBe(0.5)
    expect(row.probBelowGoal).toBe(1)
    expect(row.deltaCeEur).toBe(0)
    expect(row.clampedCount).toBe(0)
  })

  it('taxes per position without loss offset and nets gains with it', () => {
    const make = (lossOffset: boolean): ScenarioCubeInput => ({
      instrumentCount: 2,
      horizons: [{ years: 1 }],
      scenarioCount: 1,
      returns: Float64Array.from([0.5, -0.5]),
      accounts: [{ liquidationTaxRate: 0.25, cashYield: [0], lossOffset }],
      candidates: [
        {
          label: 'TWO_LINES',
          positions: [
            { account: 0, instrument: 0, valueEur: 100, costBasisEur: 100 },
            { account: 0, instrument: 1, valueEur: 100, costBasisEur: 100 },
          ],
          cashEur: [0],
          immediateCostEur: 0,
        },
      ],
      utility: { relativeRiskAversion: 2, initialWealthEur: 200 },
      baselineIndex: 0,
    })
    // Terminal 150 + 50 = 200; gains +50 and −50.
    expect(cubeRow(evaluateScenarioCube(make(false)), 0, 0).meanWealthEur).toBeCloseTo(
      200 - 0.25 * 50,
      12
    )
    expect(cubeRow(evaluateScenarioCube(make(true)), 0, 0).meanWealthEur).toBeCloseTo(200, 12)
  })

  it('never taxes a net loss and never refunds one', () => {
    const input: ScenarioCubeInput = {
      instrumentCount: 1,
      horizons: [{ years: 1 }],
      scenarioCount: 1,
      returns: Float64Array.from([-0.4]),
      accounts: [{ liquidationTaxRate: 0.3, cashYield: [0], lossOffset: true }],
      candidates: [
        {
          label: 'LOSS',
          positions: [{ account: 0, instrument: 0, valueEur: 100, costBasisEur: 100 }],
          cashEur: [0],
          immediateCostEur: 0,
        },
      ],
      utility: { relativeRiskAversion: 1, initialWealthEur: 100 },
      baselineIndex: 0,
    }
    expect(cubeRow(evaluateScenarioCube(input), 0, 0).meanWealthEur).toBeCloseTo(60, 12)
  })

  it('gives CE ≤ mean and a negative CVaR for risky candidates, CE = mean when riskless', () => {
    const result = evaluateScenarioCube(riskyInput())
    for (let h = 0; h < 2; h += 1) {
      const cash = cubeRow(result, 0, h)
      expect(cash.stdevWealthEur).toBe(0)
      expect(cash.certaintyEquivalentEur).toBeCloseTo(cash.meanWealthEur, 6)
      expect(cash.ceStdErrEur).toBe(0)
      for (const candidate of [1, 2]) {
        const row = cubeRow(result, candidate, h)
        expect(row.certaintyEquivalentEur).toBeLessThan(row.meanWealthEur)
        expect(row.cvar95Eur).toBeLessThan(0)
        expect(row.probBelowInitial).toBeGreaterThan(0)
        expect(row.ceStdErrEur).toBeGreaterThan(0)
        expect(row.deltaCeEur).toBeCloseTo(
          row.certaintyEquivalentEur - cash.certaintyEquivalentEur,
          9
        )
      }
    }
    expect(result.probBelowGoal).toBeNull()
  })

  it('lowers the certainty equivalent as risk aversion grows; γ = 0 is the mean', () => {
    const ce = (gamma: number) =>
      cubeRow(
        evaluateScenarioCube(
          riskyInput({ utility: { relativeRiskAversion: gamma, initialWealthEur: 10_000 } })
        ),
        2,
        1
      )
    const neutral = ce(0)
    expect(neutral.certaintyEquivalentEur).toBeCloseTo(neutral.meanWealthEur, 6)
    let previous = neutral.certaintyEquivalentEur
    for (const gamma of [0.5, 1, 2, 5, 10]) {
      const next = ce(gamma).certaintyEquivalentEur
      expect(next).toBeLessThan(previous)
      previous = next
    }
  })

  it('converges to log utility as γ → 1 (no cancellation in the power branch)', () => {
    const input = riskyInput()
    const ceAt = (gamma: number) =>
      cubeRow(
        evaluateScenarioCube({
          ...input,
          utility: { relativeRiskAversion: gamma, initialWealthEur: 10_000 },
        }),
        2,
        1
      ).certaintyEquivalentEur
    const log = ceAt(1)
    // dCE/dγ ≈ −CE·Var(ln x)/2 with Var(ln x) ≈ 0.15 here, so |ΔCE|/CE stays below 0.1·|1 − γ|.
    for (const gamma of [1 - 1e-12, 1 + 1e-12, 1 - 1e-9, 1 + 1e-9, 1 - 1e-6, 1 + 1e-6]) {
      expect(Math.abs(ceAt(gamma) - log) / log).toBeLessThan(Math.abs(1 - gamma) * 0.1 + 1e-14)
    }
    expect(ceAt(1 + 1e-6)).toBeLessThan(log)
    expect(ceAt(1 - 1e-6)).toBeGreaterThan(log)
  })

  it('reproduces naive CRRA formulas computed from the wealth sample', () => {
    // One instrument, one scenario per given return: wealth is known exactly.
    const sample = [0.31, -0.12, 0.05, 0.4, -0.27, 0.18, 0.02, -0.05]
    const input = (gamma: number): ScenarioCubeInput => ({
      instrumentCount: 1,
      horizons: [{ years: 1 }],
      scenarioCount: sample.length,
      returns: Float64Array.from(sample),
      accounts: [{ liquidationTaxRate: 0, cashYield: [0], lossOffset: true }],
      candidates: [
        {
          label: 'X',
          positions: [{ account: 0, instrument: 0, valueEur: 1000, costBasisEur: 1000 }],
          cashEur: [0],
          immediateCostEur: 0,
        },
      ],
      utility: { relativeRiskAversion: gamma, initialWealthEur: 1000 },
      baselineIndex: 0,
    })
    const ratios = sample.map(r => 1 + r)
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
    const naiveLog = 1000 * Math.exp(mean(ratios.map(Math.log)))
    const naiveHarmonic = 1000 / mean(ratios.map(x => 1 / x))
    const naivePower = (gamma: number) =>
      1000 * mean(ratios.map(x => x ** (1 - gamma))) ** (1 / (1 - gamma))
    expect(cubeRow(evaluateScenarioCube(input(1)), 0, 0).certaintyEquivalentEur).toBeCloseTo(
      naiveLog,
      9
    )
    expect(cubeRow(evaluateScenarioCube(input(2)), 0, 0).certaintyEquivalentEur).toBeCloseTo(
      naiveHarmonic,
      9
    )
    expect(cubeRow(evaluateScenarioCube(input(0.5)), 0, 0).certaintyEquivalentEur).toBeCloseTo(
      naivePower(0.5),
      9
    )
    expect(cubeRow(evaluateScenarioCube(input(7)), 0, 0).certaintyEquivalentEur).toBeCloseTo(
      naivePower(7),
      9
    )
    // tailCount = max(1, ⌊8/20⌋) = 1: the worst outcome.
    expect(cubeRow(evaluateScenarioCube(input(1)), 0, 0).cvar95Eur).toBeCloseTo(-270, 9)
  })

  it('clamps ruinous wealth to the floor, flags it, and stays finite', () => {
    const base = riskyInput()
    const ruined: CubeCandidate = {
      label: 'RUIN',
      positions: [],
      cashEur: [100, 0],
      immediateCostEur: 5_000,
    }
    const result = evaluateScenarioCube({ ...base, candidates: [...base.candidates, ruined] })
    for (let h = 0; h < 2; h += 1) {
      const row = cubeRow(result, 3, h)
      expect(row.clampedCount).toBe(base.scenarioCount)
      expect(row.certaintyEquivalentEur).toBeCloseTo(WEALTH_FLOOR_FRACTION * 10_000, 12)
      expect(row.meanWealthEur).toBeLessThan(0)
      expect(Number.isFinite(row.deltaCeEur)).toBe(true)
    }
    expect(result.totalClampedCount).toBe(2 * base.scenarioCount)
  })

  it('is deterministic and independent of candidate order', () => {
    const input = riskyInput()
    const first = evaluateScenarioCube(input)
    const second = evaluateScenarioCube(input)
    for (const metric of METRICS) {
      expect(Buffer.from(first[metric].buffer).equals(Buffer.from(second[metric].buffer))).toBe(
        true
      )
    }
    const permuted = evaluateScenarioCube({
      ...input,
      candidates: [
        input.candidates[2],
        input.candidates[0],
        input.candidates[1],
      ] as CubeCandidate[],
      baselineIndex: 1,
    })
    expectBitIdenticalRows(first, 0, permuted, 1)
    expectBitIdenticalRows(first, 1, permuted, 2)
    expectBitIdenticalRows(first, 2, permuted, 0)
  })

  it('reports zero ΔCE and zero paired error for a copy of the baseline', () => {
    const base = riskyInput({ baselineIndex: 1 })
    const copy = { ...(base.candidates[1] as CubeCandidate), label: 'COPY' }
    const result = evaluateScenarioCube({ ...base, candidates: [...base.candidates, copy] })
    for (let h = 0; h < 2; h += 1) {
      expect(cubeRow(result, 1, h).deltaCeEur).toBe(0)
      expect(cubeRow(result, 1, h).deltaCeStdErrEur).toBe(0)
      expect(cubeRow(result, 3, h).deltaCeEur).toBe(0)
      expect(cubeRow(result, 3, h).deltaCeStdErrEur).toBe(0)
    }
  })

  it('computes goal shortfall probabilities per horizon', () => {
    const result = evaluateScenarioCube(
      riskyInput({
        utility: { relativeRiskAversion: 3, initialWealthEur: 10_000, goalThresholdEur: [1, 1e9] },
      })
    )
    expect(cubeRow(result, 2, 0).probBelowGoal).toBe(0)
    expect(cubeRow(result, 2, 1).probBelowGoal).toBe(1)
  })

  it('reports Monte Carlo standard errors consistent with the spread across seeds', () => {
    const replications = 40
    const ce: number[] = []
    const delta: number[] = []
    let reportedCe = 0
    let reportedDelta = 0
    for (let seed = 100; seed < 100 + replications; seed += 1) {
      const row = cubeRow(evaluateScenarioCube(riskyInput({ baselineIndex: 1 }, seed, 1000)), 2, 1)
      ce.push(row.certaintyEquivalentEur)
      delta.push(row.deltaCeEur)
      reportedCe += row.ceStdErrEur / replications
      reportedDelta += row.deltaCeStdErrEur / replications
    }
    const spread = (values: number[]) => {
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length
      return Math.sqrt(
        values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1)
      )
    }
    // 40 replications: the sample stdev is within ±35 % of the truth with high probability.
    expect(spread(ce) / reportedCe).toBeGreaterThan(0.65)
    expect(spread(ce) / reportedCe).toBeLessThan(1.35)
    expect(spread(delta) / reportedDelta).toBeGreaterThan(0.65)
    expect(spread(delta) / reportedDelta).toBeLessThan(1.35)
    // Pairing on common scenarios: ΔCE is far more precise than either CE.
    expect(reportedDelta).toBeLessThan(reportedCe)
  })

  it('annualises the certainty-equivalent return by horizon length', () => {
    const result = evaluateScenarioCube(riskyInput())
    for (let h = 0; h < 2; h += 1) {
      const row = cubeRow(result, 1, h)
      const years = h === 0 ? 1 : 3
      expect(row.ceAnnualizedReturn).toBeCloseTo(
        (row.certaintyEquivalentEur / 10_000) ** (1 / years) - 1,
        12
      )
    }
  })

  it('rejects malformed inputs', () => {
    const input = riskyInput()
    expect(() => evaluateScenarioCube({ ...input, returns: input.returns.subarray(1) })).toThrow(
      RangeError
    )
    const negative = Float64Array.from(input.returns)
    negative[3] = -1.5
    expect(() => evaluateScenarioCube({ ...input, returns: negative })).toThrow(RangeError)
    expect(() => evaluateScenarioCube({ ...input, baselineIndex: 3 })).toThrow(RangeError)
    expect(() =>
      evaluateScenarioCube({
        ...input,
        utility: { relativeRiskAversion: -1, initialWealthEur: 10_000 },
      })
    ).toThrow(RangeError)
    expect(() =>
      evaluateScenarioCube({ ...input, utility: { relativeRiskAversion: 2, initialWealthEur: 0 } })
    ).toThrow(RangeError)
    expect(() =>
      evaluateScenarioCube({
        ...input,
        candidates: [
          {
            label: 'BAD',
            positions: [{ account: 2, instrument: 0, valueEur: 1, costBasisEur: 1 }],
            cashEur: [0, 0],
            immediateCostEur: 0,
          },
        ],
        baselineIndex: 0,
      })
    ).toThrow(RangeError)
  })
})
