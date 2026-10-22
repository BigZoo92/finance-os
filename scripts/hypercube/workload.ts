/**
 * Seeded random scenario-cube workloads shared by the equivalence harness and
 * the benchmark. Scenarios come from the production Gaussian-copula generator.
 */
import type {
  CubeAccount,
  CubeCandidate,
  CubePosition,
  ScenarioCubeInput,
} from '../../packages/finance-engine/src/decision/meta/scenario-cube'
import {
  generateScenarios,
  type MarginalQuantiles,
} from '../../packages/finance-engine/src/decision/meta/scenario-generator'
import { normalQuantile } from '../../packages/finance-engine/src/evaluation/normal'
import { createPrng, type Prng } from '../../packages/finance-engine/src/evaluation/prng'
import { RETURN_QUANTILE_LEVELS } from '../../packages/finance-engine/src/forecast/market/types'

export type WorkloadShape = {
  readonly instruments: number
  readonly horizonsYears: readonly number[]
  readonly scenarios: number
  readonly accounts: number
  readonly candidates: number
  /** Mean positions per candidate (actual count varies ±50 %). */
  readonly positionsPerCandidate: number
  readonly gamma: number
  readonly withGoal: boolean
  /** Adds a candidate whose immediate cost exceeds its wealth (exercises the clamp). */
  readonly withRuin: boolean
  readonly baselineIndex: number
  /** Use an indefinite correlation matrix (exercises the PSD repair). */
  readonly indefiniteCorrelation: boolean
}

const TAX_RATES = [0.172, 0.3, 0, 0.247, 0.128]

/** Lognormal-ish marginal over `years`, optionally skewed (crypto-like). */
const marginal = (prng: Prng, years: number, skewed: boolean): MarginalQuantiles => {
  const drift = (0.01 + 0.06 * prng.uniform()) * years
  const vol = (0.03 + 0.35 * prng.uniform()) * Math.sqrt(years)
  return {
    levels: [...RETURN_QUANTILE_LEVELS],
    quantiles: RETURN_QUANTILE_LEVELS.map(p => {
      const z = normalQuantile(p)
      const shock = skewed ? z + 0.25 * (z * z - 1) : z
      return Math.max(-1, Math.exp(drift + vol * shock) - 1)
    }),
  }
}

/** One-factor correlation (always PSD) or a deliberately indefinite one. */
const correlationMatrix = (prng: Prng, size: number, indefinite: boolean) => {
  const loadings = Array.from({ length: size }, () => 0.9 * prng.uniform())
  // ρ01 = ρ02 = 0.95 with ρ12 = −0.95 cannot be a correlation matrix.
  const conflict = (row: number, column: number) => {
    if (!indefinite || size < 3 || row > 2 || column > 2 || row === column) return null
    return row + column === 3 ? -0.95 : 0.95
  }
  return loadings.map((left, row) =>
    loadings.map((right, column) => (row === column ? 1 : (conflict(row, column) ?? left * right)))
  )
}

export const buildWorkload = (
  seed: number,
  shape: WorkloadShape
): ScenarioCubeInput & { appliedJitter: number } => {
  const prng = createPrng(seed)
  const { instruments, horizonsYears, accounts: accountCount } = shape
  const marginals = Array.from({ length: instruments }, (_, i) => {
    const skewed = i % 5 === 4
    return horizonsYears.map(years => marginal(prng, years, skewed))
  })
  const scenarios = generateScenarios({
    marginals,
    correlation: correlationMatrix(prng, instruments, shape.indefiniteCorrelation),
    scenarioCount: shape.scenarios,
    seed: (seed * 2_654_435_761) >>> 0,
  })
  const accounts: CubeAccount[] = Array.from({ length: accountCount }, (_, a) => ({
    liquidationTaxRate: TAX_RATES[a % TAX_RATES.length] ?? 0,
    cashYield: horizonsYears.map(years => (a === 2 ? 0 : 1.025 ** years - 1)),
    lossOffset: prng.uniform() < 0.6,
  }))
  const positions = (count: number): CubePosition[] =>
    Array.from({ length: count }, () => {
      const valueEur = Math.round(200 + 20_000 * prng.uniform() ** 2)
      return {
        account: prng.integer(accountCount),
        instrument: prng.integer(instruments),
        valueEur,
        costBasisEur: Math.round(valueEur * (0.5 + prng.uniform())),
      }
    })
  const candidates: CubeCandidate[] = Array.from({ length: shape.candidates }, (_, c) => {
    const count = Math.max(0, Math.round(shape.positionsPerCandidate * (0.5 + prng.uniform())))
    return {
      label: c === 0 ? 'DO_NOTHING' : `CANDIDATE_${String(c)}`,
      positions: positions(count),
      cashEur: Array.from({ length: accountCount }, () => Math.round(5_000 * prng.uniform())),
      immediateCostEur: c === 0 ? 0 : Math.round(100 * prng.uniform() * 100) / 100,
    }
  })
  const [doNothing] = candidates
  if (doNothing === undefined) throw new RangeError('a workload needs at least one candidate.')
  const initialWealthEur =
    doNothing.positions.reduce((sum, position) => sum + position.valueEur, 0) +
    Array.from(doNothing.cashEur).reduce((sum, cash) => sum + cash, 0)
  const last = candidates.at(-1)
  if (shape.withRuin && candidates.length > 1 && last !== undefined) {
    candidates[candidates.length - 1] = {
      ...last,
      label: 'RUIN',
      immediateCostEur: 10 * initialWealthEur + 1_000_000,
    }
  }
  return {
    instrumentCount: instruments,
    horizons: horizonsYears.map(years => ({ years })),
    scenarioCount: shape.scenarios,
    returns: scenarios.returns,
    accounts,
    candidates,
    utility: {
      relativeRiskAversion: shape.gamma,
      initialWealthEur: Math.max(1, initialWealthEur),
      ...(shape.withGoal
        ? { goalThresholdEur: horizonsYears.map(years => initialWealthEur * 1.03 ** years) }
        : {}),
    },
    baselineIndex: Math.min(shape.baselineIndex, shape.candidates - 1),
    appliedJitter: scenarios.appliedJitter,
  }
}
