/**
 * Scenario cube evaluator (alphafabric/01_DESIGN.md AF-06, AF-09): scores every
 * candidate of a CandidateSet on one shared cube of joint scenarios
 * (candidates × scenarios × horizons), after deferred liquidation tax and the
 * immediate cost of the action. This TypeScript implementation is the
 * reference used by decisions; `crates/hypercube` is an experimental Rust port
 * that must reproduce it (|Δ| ≤ 1e-9 relative) and never replaces it.
 *
 * Wealth of candidate c in scenario s at horizon h (per account a):
 *   terminal_p = valueEur_p · (1 + r[s][h][instrument_p])
 *   gain_a     = Σ_p (terminal_p − costBasis_p)⁺            if !lossOffset_a
 *              = max(0, Σ_p (terminal_p − costBasis_p))     if  lossOffset_a
 *   account_a  = Σ_p terminal_p + cash_a·(1 + cashYield_a[h]) − rate_a·gain_a
 *   W          = Σ_a account_a − immediateCostEur
 *
 * Determinism contract (identical in the Rust crate):
 * - inner sums over positions run left to right in input order, accounts in
 *   index order, starting from +0;
 * - every reduction over scenarios runs in scenario index order with
 *   Kahan–Babuška–Neumaier compensated summation (`sum + compensation` at the
 *   end); the CVaR tail is summed in ascending order the same way;
 * - each candidate is reduced on its own, so results never depend on the
 *   order or number of the other candidates (only ΔCE reads the baseline).
 *
 * Utility: CRRA with relative risk aversion γ on x = max(W, 1e-9·W0)/W0 (log
 * when γ = 1). The certainty equivalent CE = W0·U⁻¹(mean U(x)) is computed in
 * an exact, overflow-free reformulation with p = 1 − γ, l = ln x and
 * l* = max l (p > 0) or min l (p < 0):
 *   CE = W0·exp(l* + log1p(mean expm1(p·(l − l*))) / p),   CE = W0·exp(mean l) at p = 0.
 * Wealth below the floor (ruin under γ ≥ 1, undefined power otherwise) is
 * clamped for the utility only and counted in `clampedCount`; mean, stdev,
 * CVaR and probabilities use the raw wealth.
 *
 * Monte Carlo standard errors use the delta method on the influence values
 * ψ_s = dCE/d(mean) · (v_s − v̄); ΔCE's error is paired with the baseline's ψ.
 */

export const SCENARIO_CUBE_VERSION = 'scenario-cube/1'
/** Utility floor as a fraction of the initial wealth. */
export const WEALTH_FLOOR_FRACTION = 1e-9
/** CVaR95 averages the worst ⌊S / 20⌋ outcomes (at least one). */
export const CVAR_TAIL_DIVISOR = 20
/** Largest relative risk aversion accepted (far beyond any household profile). */
export const MAX_RELATIVE_RISK_AVERSION = 50

export type CubeHorizon = {
  /** Horizon length in years, used for the annualised certainty-equivalent return. */
  readonly years: number
  readonly label?: string
}

export type CubeAccount = {
  /** Tax rate on positive unrealised gains if liquidated at the horizon, in [0, 1]. */
  readonly liquidationTaxRate: number
  /** Simple return of the account's cash over each horizon (length H). */
  readonly cashYield: ArrayLike<number>
  /** Whether losses offset gains across the account's positions. */
  readonly lossOffset: boolean
}

export type CubePosition = {
  readonly account: number
  readonly instrument: number
  readonly valueEur: number
  readonly costBasisEur: number
}

export type CubeCandidate = {
  readonly label: string
  /** Positions after the candidate's action. */
  readonly positions: readonly CubePosition[]
  /** Cash per account after the action (length A). */
  readonly cashEur: ArrayLike<number>
  /** Fees and taxes paid now by the action. */
  readonly immediateCostEur: number
}

export type CubeUtility = {
  /** γ in [0, 50]; 1 is log utility. */
  readonly relativeRiskAversion: number
  /** W0: the DO_NOTHING candidate's current wealth. */
  readonly initialWealthEur: number
  /** Optional goal per horizon (length H). */
  readonly goalThresholdEur?: ArrayLike<number>
}

export type ScenarioCubeInput = {
  readonly instrumentCount: number
  readonly horizons: readonly CubeHorizon[]
  readonly scenarioCount: number
  /** Simple total return in EUR, contiguous `[s][h][i]`: index (s·H + h)·N + i. */
  readonly returns: Float64Array
  readonly accounts: readonly CubeAccount[]
  readonly candidates: readonly CubeCandidate[]
  readonly utility: CubeUtility
  /** Candidate the ΔCE figures are measured against (usually DO_NOTHING). */
  readonly baselineIndex: number
}

/** Every metric array has length C·H, indexed c·H + h. */
export type ScenarioCubeResult = {
  readonly version: string
  readonly scenarioCount: number
  readonly horizonCount: number
  readonly candidateCount: number
  /** Number of worst outcomes averaged by the CVaR. */
  readonly tailCount: number
  readonly baselineIndex: number
  readonly labels: readonly string[]
  readonly meanWealthEur: Float64Array
  /** Sample standard deviation (S − 1 denominator; 0 when S = 1). */
  readonly stdevWealthEur: Float64Array
  readonly certaintyEquivalentEur: Float64Array
  readonly ceStdErrEur: Float64Array
  /** (CE / W0)^(1 / years) − 1. */
  readonly ceAnnualizedReturn: Float64Array
  /** Mean of the worst `tailCount` values of W − W0 (negative for a loss). */
  readonly cvar95Eur: Float64Array
  readonly probBelowInitial: Float64Array
  /** P(W < goal); null when no goal was given. */
  readonly probBelowGoal: Float64Array | null
  readonly deltaCeEur: Float64Array
  readonly deltaCeStdErrEur: Float64Array
  /** Scenarios whose wealth was clamped to the utility floor. */
  readonly clampedCount: Uint32Array
  readonly totalClampedCount: number
}

export type ScenarioCubeRow = {
  readonly label: string
  readonly horizon: number
  readonly meanWealthEur: number
  readonly stdevWealthEur: number
  readonly certaintyEquivalentEur: number
  readonly ceStdErrEur: number
  readonly ceAnnualizedReturn: number
  readonly cvar95Eur: number
  readonly probBelowInitial: number
  readonly probBelowGoal: number | null
  readonly deltaCeEur: number
  readonly deltaCeStdErrEur: number
  readonly clampedCount: number
}

/** Reads the metrics of candidate `candidate` at horizon `horizon`. */
export const cubeRow = (
  result: ScenarioCubeResult,
  candidate: number,
  horizon: number
): ScenarioCubeRow => {
  if (
    !(
      candidate >= 0 &&
      candidate < result.candidateCount &&
      horizon >= 0 &&
      horizon < result.horizonCount
    )
  ) {
    throw new RangeError(`no cube row (${String(candidate)}, ${String(horizon)}).`)
  }
  const index = candidate * result.horizonCount + horizon
  return {
    label: result.labels[candidate] as string,
    horizon,
    meanWealthEur: result.meanWealthEur[index] as number,
    stdevWealthEur: result.stdevWealthEur[index] as number,
    certaintyEquivalentEur: result.certaintyEquivalentEur[index] as number,
    ceStdErrEur: result.ceStdErrEur[index] as number,
    ceAnnualizedReturn: result.ceAnnualizedReturn[index] as number,
    cvar95Eur: result.cvar95Eur[index] as number,
    probBelowInitial: result.probBelowInitial[index] as number,
    probBelowGoal: result.probBelowGoal === null ? null : (result.probBelowGoal[index] as number),
    deltaCeEur: result.deltaCeEur[index] as number,
    deltaCeStdErrEur: result.deltaCeStdErrEur[index] as number,
    clampedCount: result.clampedCount[index] as number,
  }
}

const isCount = (value: number, minimum: number) => Number.isSafeInteger(value) && value >= minimum
const isIndex = (value: number, size: number) =>
  Number.isInteger(value) && value >= 0 && value < size

const fail = (message: string): never => {
  throw new RangeError(message)
}

const validate = (input: ScenarioCubeInput) => {
  const { instrumentCount: n, scenarioCount: s, horizons, accounts, candidates, utility } = input
  if (!isCount(n, 1)) fail('instrumentCount must be a positive integer.')
  if (!isCount(s, 1)) fail('scenarioCount must be a positive integer.')
  if (horizons.length === 0) fail('at least one horizon is required.')
  const h = horizons.length
  for (const horizon of horizons) {
    if (!(Number.isFinite(horizon.years) && horizon.years > 0))
      fail('horizon years must be finite and positive.')
  }
  if (input.returns.length !== s * h * n) {
    fail(
      `returns must hold S·H·N = ${String(s * h * n)} values (received ${String(input.returns.length)}).`
    )
  }
  for (const value of input.returns) {
    if (!(value >= -1 && value < Number.POSITIVE_INFINITY)) fail('returns must be finite and ≥ −1.')
  }
  if (accounts.length === 0) fail('at least one account is required.')
  for (const account of accounts) {
    const rate = account.liquidationTaxRate
    if (!(rate >= 0 && rate <= 1)) fail('liquidationTaxRate must lie in [0, 1].')
    if (account.cashYield.length !== h) fail('cashYield needs one value per horizon.')
    for (let index = 0; index < h; index += 1) {
      const value = account.cashYield[index] as number
      if (!(value > -1 && value < Number.POSITIVE_INFINITY))
        fail('cashYield must be finite and > −1.')
    }
  }
  if (candidates.length === 0) fail('at least one candidate is required.')
  for (const candidate of candidates) {
    if (candidate.cashEur.length !== accounts.length)
      fail(`${candidate.label}: cashEur needs one value per account.`)
    for (let index = 0; index < accounts.length; index += 1) {
      const cash = candidate.cashEur[index] as number
      if (!(cash >= 0 && cash < Number.POSITIVE_INFINITY))
        fail(`${candidate.label}: cash must be finite and ≥ 0.`)
    }
    const cost = candidate.immediateCostEur
    if (!(cost >= 0 && cost < Number.POSITIVE_INFINITY))
      fail(`${candidate.label}: immediateCostEur must be finite and ≥ 0.`)
    for (const position of candidate.positions) {
      if (!isIndex(position.account, accounts.length))
        fail(`${candidate.label}: position account out of range.`)
      if (!isIndex(position.instrument, n))
        fail(`${candidate.label}: position instrument out of range.`)
      if (!(position.valueEur >= 0 && position.valueEur < Number.POSITIVE_INFINITY)) {
        fail(`${candidate.label}: position value must be finite and ≥ 0.`)
      }
      if (!(position.costBasisEur >= 0 && position.costBasisEur < Number.POSITIVE_INFINITY)) {
        fail(`${candidate.label}: position cost basis must be finite and ≥ 0.`)
      }
    }
  }
  const gamma = utility.relativeRiskAversion
  if (!(gamma >= 0 && gamma <= MAX_RELATIVE_RISK_AVERSION)) {
    fail(`relativeRiskAversion must lie in [0, ${String(MAX_RELATIVE_RISK_AVERSION)}].`)
  }
  const w0 = utility.initialWealthEur
  if (!(w0 > 0 && w0 < Number.POSITIVE_INFINITY))
    fail('initialWealthEur must be finite and positive.')
  if (utility.goalThresholdEur !== undefined) {
    if (utility.goalThresholdEur.length !== h) fail('goalThresholdEur needs one value per horizon.')
    for (let index = 0; index < h; index += 1) {
      if (!Number.isFinite(utility.goalThresholdEur[index]))
        fail('goalThresholdEur must be finite.')
    }
  }
  if (!isIndex(input.baselineIndex, candidates.length)) fail('baselineIndex out of range.')
}

/** Positions grouped by account (stable, so per-account order = input order). */
type PreparedCandidate = {
  readonly instrument: Int32Array
  readonly value: Float64Array
  readonly cost: Float64Array
  /** Positions of account a are [start[a], start[a + 1]). */
  readonly start: Int32Array
  /** cash_a · (1 + cashYield_a[h]) at index a·H + h. */
  readonly cashTerminal: Float64Array
  readonly immediateCost: number
}

const prepareCandidate = (
  candidate: CubeCandidate,
  accounts: readonly CubeAccount[],
  horizonCount: number
): PreparedCandidate => {
  const accountCount = accounts.length
  const count = candidate.positions.length
  const start = new Int32Array(accountCount + 1)
  for (const position of candidate.positions)
    start[position.account + 1] = (start[position.account + 1] as number) + 1
  for (let a = 0; a < accountCount; a += 1)
    start[a + 1] = (start[a + 1] as number) + (start[a] as number)
  const cursor = start.slice(0, accountCount)
  const instrument = new Int32Array(count)
  const value = new Float64Array(count)
  const cost = new Float64Array(count)
  for (const position of candidate.positions) {
    const slot = cursor[position.account] as number
    cursor[position.account] = slot + 1
    instrument[slot] = position.instrument
    value[slot] = position.valueEur
    cost[slot] = position.costBasisEur
  }
  const cashTerminal = new Float64Array(accountCount * horizonCount)
  for (let a = 0; a < accountCount; a += 1) {
    const account = accounts[a] as CubeAccount
    const cash = candidate.cashEur[a] as number
    for (let h = 0; h < horizonCount; h += 1) {
      cashTerminal[a * horizonCount + h] = cash * (1 + (account.cashYield[h] as number))
    }
  }
  return { instrument, value, cost, start, cashTerminal, immediateCost: candidate.immediateCostEur }
}

type Context = {
  readonly n: number
  readonly h: number
  readonly s: number
  readonly a: number
  readonly returns: Float64Array
  readonly taxRate: Float64Array
  readonly lossOffset: Uint8Array
  readonly years: Float64Array
  readonly w0: number
  readonly floor: number
  /** p = 1 − γ. */
  readonly power: number
  readonly goal: Float64Array | null
  readonly tailCount: number
}

type Scratch = {
  /** W at index h·S + s. */
  readonly wealth: Float64Array
  /** l_s (p = 0) or expm1(p·(l_s − l*)) for the current horizon. */
  readonly centered: Float64Array
  /** Max-heap holding the worst W − W0 values. */
  readonly heap: Float64Array
}

type CandidateMetrics = {
  meanWealth: number
  stdevWealth: number
  ce: number
  ceStdErr: number
  annualized: number
  cvar: number
  probBelowInitial: number
  probBelowGoal: number
  deltaCe: number
  deltaCeStdErr: number
  clamped: number
}

/** Fills scratch.wealth with W for every (s, h); loop order s → h for locality. */
const fillWealth = (context: Context, candidate: PreparedCandidate, wealth: Float64Array) => {
  const {
    n,
    h: horizonCount,
    s: scenarioCount,
    a: accountCount,
    returns,
    taxRate,
    lossOffset,
  } = context
  const { instrument, value, cost, start, cashTerminal, immediateCost } = candidate
  for (let s = 0; s < scenarioCount; s += 1) {
    for (let h = 0; h < horizonCount; h += 1) {
      const base = (s * horizonCount + h) * n
      let total = 0
      for (let a = 0; a < accountCount; a += 1) {
        const end = start[a + 1] as number
        let terminal = 0
        let taxable = 0
        if (lossOffset[a] === 1) {
          let gain = 0
          for (let p = start[a] as number; p < end; p += 1) {
            const position =
              (value[p] as number) * (1 + (returns[base + (instrument[p] as number)] as number))
            terminal += position
            gain += position - (cost[p] as number)
          }
          taxable = gain > 0 ? gain : 0
        } else {
          for (let p = start[a] as number; p < end; p += 1) {
            const position =
              (value[p] as number) * (1 + (returns[base + (instrument[p] as number)] as number))
            terminal += position
            const gain = position - (cost[p] as number)
            if (gain > 0) taxable += gain
          }
        }
        total +=
          terminal +
          (cashTerminal[a * horizonCount + h] as number) -
          (taxRate[a] as number) * taxable
      }
      wealth[h * scenarioCount + s] = total - immediateCost
    }
  }
}

/** Ascending-order compensated mean of the `count` worst values kept in the heap. */
const tailMean = (heap: Float64Array, count: number) => {
  const sorted = heap.subarray(0, count).sort()
  let sum = 0
  let compensation = 0
  for (let index = 0; index < count; index += 1) {
    const value = sorted[index] as number
    const next = sum + value
    compensation += Math.abs(sum) >= Math.abs(value) ? sum - next + value : value - next + sum
    sum = next
  }
  return (sum + compensation) / count
}

/** Restores the max-heap property from the root after the root was replaced. */
const siftDown = (heap: Float64Array, size: number) => {
  let index = 0
  const value = heap[0] as number
  for (;;) {
    const left = 2 * index + 1
    if (left >= size) break
    const right = left + 1
    const child = right < size && (heap[right] as number) > (heap[left] as number) ? right : left
    if ((heap[child] as number) <= value) break
    heap[index] = heap[child] as number
    index = child
  }
  heap[index] = value
}

const siftUp = (heap: Float64Array, position: number) => {
  let index = position
  const value = heap[index] as number
  while (index > 0) {
    const parent = (index - 1) >> 1
    if ((heap[parent] as number) >= value) break
    heap[index] = heap[parent] as number
    index = parent
  }
  heap[index] = value
}

/**
 * Reduces one candidate at horizon h. `baselinePsi` (influence values of the
 * baseline at this horizon) yields the paired ΔCE error; `storePsi` receives
 * this candidate's influence values when it is the baseline.
 */
const reduceHorizon = (
  context: Context,
  scratch: Scratch,
  h: number,
  out: CandidateMetrics,
  baselinePsi: Float64Array | null,
  storePsi: Float64Array | null
) => {
  const { s: count, w0, floor, power, goal, tailCount } = context
  const offset = h * count
  const { wealth, centered, heap } = scratch
  const goalValue = goal === null ? Number.NaN : (goal[h] as number)

  // Pass 1: mean wealth, probabilities, clamping, log ratios, worst tail.
  let sum = 0
  let compensation = 0
  let logSum = 0
  let logCompensation = 0
  let logMin = Number.POSITIVE_INFINITY
  let logMax = Number.NEGATIVE_INFINITY
  let belowInitial = 0
  let belowGoal = 0
  let clamped = 0
  let heapSize = 0
  for (let s = 0; s < count; s += 1) {
    const w = wealth[offset + s] as number
    let next = sum + w
    compensation += Math.abs(sum) >= Math.abs(w) ? sum - next + w : w - next + sum
    sum = next
    if (w < w0) belowInitial += 1
    if (w < goalValue) belowGoal += 1
    let clampedWealth = w
    if (w < floor) {
      clampedWealth = floor
      clamped += 1
    }
    const l = Math.log(clampedWealth / w0)
    centered[s] = l
    next = logSum + l
    logCompensation += Math.abs(logSum) >= Math.abs(l) ? logSum - next + l : l - next + logSum
    logSum = next
    if (l < logMin) logMin = l
    if (l > logMax) logMax = l
    const loss = w - w0
    if (heapSize < tailCount) {
      heap[heapSize] = loss
      siftUp(heap, heapSize)
      heapSize += 1
    } else if (loss < (heap[0] as number)) {
      heap[0] = loss
      siftDown(heap, heapSize)
    }
  }
  const mean = (sum + compensation) / count

  // Pass 2: dispersion.
  sum = 0
  compensation = 0
  for (let s = 0; s < count; s += 1) {
    const deviation = (wealth[offset + s] as number) - mean
    const square = deviation * deviation
    const next = sum + square
    compensation += Math.abs(sum) >= Math.abs(square) ? sum - next + square : square - next + sum
    sum = next
  }
  const stdev = count > 1 ? Math.sqrt((sum + compensation) / (count - 1)) : 0

  // Pass 3: certainty equivalent (centered values v_s, their mean v̄, dCE/dv̄).
  let ce: number
  let center: number
  let factor: number
  if (power === 0) {
    center = (logSum + logCompensation) / count
    ce = w0 * Math.exp(center)
    factor = ce
  } else {
    const anchor = power > 0 ? logMax : logMin
    sum = 0
    compensation = 0
    for (let s = 0; s < count; s += 1) {
      const z = Math.expm1(power * ((centered[s] as number) - anchor))
      centered[s] = z
      const next = sum + z
      compensation += Math.abs(sum) >= Math.abs(z) ? sum - next + z : z - next + sum
      sum = next
    }
    center = (sum + compensation) / count
    ce = w0 * Math.exp(anchor + Math.log1p(center) / power)
    factor = ce / (power * (1 + center))
  }

  // Pass 4: delta-method standard errors.
  let psiSquares = 0
  let psiCompensation = 0
  let pairedSquares = 0
  let pairedCompensation = 0
  for (let s = 0; s < count; s += 1) {
    const psi = factor * ((centered[s] as number) - center)
    if (storePsi !== null) storePsi[offset + s] = psi
    const square = psi * psi
    let next = psiSquares + square
    psiCompensation +=
      Math.abs(psiSquares) >= Math.abs(square)
        ? psiSquares - next + square
        : square - next + psiSquares
    psiSquares = next
    if (baselinePsi !== null) {
      const difference = psi - (baselinePsi[offset + s] as number)
      const paired = difference * difference
      next = pairedSquares + paired
      pairedCompensation +=
        Math.abs(pairedSquares) >= Math.abs(paired)
          ? pairedSquares - next + paired
          : paired - next + pairedSquares
      pairedSquares = next
    }
  }

  out.meanWealth = mean
  out.stdevWealth = stdev
  out.ce = ce
  out.ceStdErr = count > 1 ? Math.sqrt((psiSquares + psiCompensation) / (count - 1) / count) : 0
  out.annualized = Math.expm1(Math.log(ce / w0) / (context.years[h] as number))
  out.cvar = tailMean(heap, tailCount)
  out.probBelowInitial = belowInitial / count
  out.probBelowGoal = belowGoal / count
  out.deltaCeStdErr =
    baselinePsi !== null && count > 1
      ? Math.sqrt((pairedSquares + pairedCompensation) / (count - 1) / count)
      : 0
  out.clamped = clamped
}

/**
 * Scores every candidate on the shared scenario cube. Pure and deterministic:
 * the same input always yields bit-identical output.
 */
export const evaluateScenarioCube = (input: ScenarioCubeInput): ScenarioCubeResult => {
  validate(input)
  const { candidates, accounts, horizons, utility } = input
  const horizonCount = horizons.length
  const scenarioCount = input.scenarioCount
  const candidateCount = candidates.length
  const tailCount = Math.max(1, Math.floor(scenarioCount / CVAR_TAIL_DIVISOR))
  const goal =
    utility.goalThresholdEur === undefined ? null : Float64Array.from(utility.goalThresholdEur)
  const context: Context = {
    n: input.instrumentCount,
    h: horizonCount,
    s: scenarioCount,
    a: accounts.length,
    returns: input.returns,
    taxRate: Float64Array.from(accounts, account => account.liquidationTaxRate),
    lossOffset: Uint8Array.from(accounts, account => (account.lossOffset ? 1 : 0)),
    years: Float64Array.from(horizons, horizon => horizon.years),
    w0: utility.initialWealthEur,
    floor: WEALTH_FLOOR_FRACTION * utility.initialWealthEur,
    power: 1 - utility.relativeRiskAversion,
    goal,
    tailCount,
  }
  const scratch: Scratch = {
    wealth: new Float64Array(horizonCount * scenarioCount),
    centered: new Float64Array(scenarioCount),
    heap: new Float64Array(tailCount),
  }
  const size = candidateCount * horizonCount
  const result = {
    meanWealthEur: new Float64Array(size),
    stdevWealthEur: new Float64Array(size),
    certaintyEquivalentEur: new Float64Array(size),
    ceStdErrEur: new Float64Array(size),
    ceAnnualizedReturn: new Float64Array(size),
    cvar95Eur: new Float64Array(size),
    probBelowInitial: new Float64Array(size),
    probBelowGoal: goal === null ? null : new Float64Array(size),
    deltaCeEur: new Float64Array(size),
    deltaCeStdErrEur: new Float64Array(size),
    clampedCount: new Uint32Array(size),
  }
  const metrics: CandidateMetrics = {
    meanWealth: 0,
    stdevWealth: 0,
    ce: 0,
    ceStdErr: 0,
    annualized: 0,
    cvar: 0,
    probBelowInitial: 0,
    probBelowGoal: 0,
    deltaCe: 0,
    deltaCeStdErr: 0,
    clamped: 0,
  }
  const baselinePsi = new Float64Array(horizonCount * scenarioCount)
  const baselineCe = new Float64Array(horizonCount)

  const write = (c: number, h: number) => {
    const index = c * horizonCount + h
    result.meanWealthEur[index] = metrics.meanWealth
    result.stdevWealthEur[index] = metrics.stdevWealth
    result.certaintyEquivalentEur[index] = metrics.ce
    result.ceStdErrEur[index] = metrics.ceStdErr
    result.ceAnnualizedReturn[index] = metrics.annualized
    result.cvar95Eur[index] = metrics.cvar
    result.probBelowInitial[index] = metrics.probBelowInitial
    if (result.probBelowGoal !== null) result.probBelowGoal[index] = metrics.probBelowGoal
    result.deltaCeEur[index] = metrics.ce - (baselineCe[h] as number)
    result.deltaCeStdErrEur[index] = metrics.deltaCeStdErr
    result.clampedCount[index] = metrics.clamped
  }

  // The baseline goes first: its influence values pair every other candidate's ΔCE error.
  const baseline = input.baselineIndex
  fillWealth(
    context,
    prepareCandidate(candidates[baseline] as CubeCandidate, accounts, horizonCount),
    scratch.wealth
  )
  for (let h = 0; h < horizonCount; h += 1) {
    reduceHorizon(context, scratch, h, metrics, null, baselinePsi)
    baselineCe[h] = metrics.ce
    write(baseline, h)
  }
  for (let c = 0; c < candidateCount; c += 1) {
    if (c === baseline) continue
    fillWealth(
      context,
      prepareCandidate(candidates[c] as CubeCandidate, accounts, horizonCount),
      scratch.wealth
    )
    for (let h = 0; h < horizonCount; h += 1) {
      reduceHorizon(context, scratch, h, metrics, baselinePsi, null)
      write(c, h)
    }
  }

  let totalClampedCount = 0
  for (const value of result.clampedCount) totalClampedCount += value
  return {
    version: SCENARIO_CUBE_VERSION,
    scenarioCount,
    horizonCount,
    candidateCount,
    tailCount,
    baselineIndex: baseline,
    labels: candidates.map(candidate => candidate.label),
    ...result,
    totalClampedCount,
  }
}
