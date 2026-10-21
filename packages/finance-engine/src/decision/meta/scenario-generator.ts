import { normalCdf } from '../../evaluation/normal'
import { createPrng } from '../../evaluation/prng'
import { quantileAt } from '../../forecast/market/distribution'
import type { ReturnDistribution } from '../../forecast/market/types'

/**
 * Joint scenario generator for the scenario cube (alphafabric/01_DESIGN.md
 * AF-06): per-instrument marginal return distributions per horizon are joined
 * by a Gaussian copula.
 *
 * For each scenario s (in order): ε ~ N(0, I) drawn from the seeded PRNG
 * (instrument order), z = L·ε with L the Cholesky factor of the correlation
 * matrix, u_i = Φ(z_i), and r[s][h][i] = Q_{i,h}(u_i). The same copula draw u
 * feeds every horizon, so a scenario is one coherent state of the world: an
 * instrument's rank across scenarios is identical at every horizon.
 *
 * PSD repair: a correlation matrix that is not positive definite is replaced
 * by (C + δI) / (1 + δ), with δ = 1e-10 · 10^k for the smallest k that makes
 * the Cholesky factorisation succeed (unit diagonal preserved). The applied δ
 * is reported so the caller can surface an inconsistent correlation input.
 */

export type MarginalQuantiles = Pick<ReturnDistribution, 'levels' | 'quantiles'>

export type ScenarioGeneratorInput = {
  /** marginals[i][h]: distribution of instrument i's simple return over horizon h. */
  readonly marginals: ReadonlyArray<ReadonlyArray<MarginalQuantiles>>
  /** N × N correlation matrix of the Gaussian copula (symmetric, unit diagonal). */
  readonly correlation: ReadonlyArray<ArrayLike<number>>
  readonly scenarioCount: number
  /** Integer seed in [0, 2^32 − 1] for `createPrng`. */
  readonly seed: number
}

export type GeneratedScenarios = {
  readonly instrumentCount: number
  readonly horizonCount: number
  readonly scenarioCount: number
  /** Contiguous `[s][h][i]`, ready for `ScenarioCubeInput.returns`. */
  readonly returns: Float64Array
  /** δ added to the diagonal to repair the correlation matrix (0 when it was positive definite). */
  readonly appliedJitter: number
  readonly seed: number
}

const SYMMETRY_TOLERANCE = 1e-12
const FIRST_JITTER = 1e-10
const PIVOT_FLOOR = 1e-12

/** Lower-triangular Cholesky factor (row-major N × N), or null when not positive definite. */
const cholesky = (matrix: Float64Array, size: number): Float64Array | null => {
  const lower = new Float64Array(size * size)
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      let sum = matrix[row * size + column] as number
      for (let k = 0; k < column; k += 1) {
        sum -= (lower[row * size + k] as number) * (lower[column * size + k] as number)
      }
      if (row === column) {
        if (!(sum > PIVOT_FLOOR)) return null
        lower[row * size + column] = Math.sqrt(sum)
      } else {
        lower[row * size + column] = sum / (lower[column * size + column] as number)
      }
    }
  }
  return lower
}

/** Cholesky factor of the correlation matrix, repaired with the smallest diagonal jitter that works. */
export const correlationCholesky = (
  correlation: ReadonlyArray<ArrayLike<number>>
): { readonly lower: Float64Array; readonly appliedJitter: number } => {
  const size = correlation.length
  if (size === 0) throw new RangeError('the correlation matrix is empty.')
  const matrix = new Float64Array(size * size)
  for (let row = 0; row < size; row += 1) {
    const values = correlation[row] as ArrayLike<number>
    if (values.length !== size) throw new RangeError('the correlation matrix must be square.')
    for (let column = 0; column < size; column += 1) {
      const value = values[column] as number
      if (!(value >= -1 && value <= 1)) throw new RangeError('correlations must lie in [−1, 1].')
      matrix[row * size + column] = value
    }
  }
  for (let row = 0; row < size; row += 1) {
    if (Math.abs((matrix[row * size + row] as number) - 1) > SYMMETRY_TOLERANCE) {
      throw new RangeError('the correlation matrix must have a unit diagonal.')
    }
    for (let column = 0; column < row; column += 1) {
      if (
        Math.abs(
          (matrix[row * size + column] as number) - (matrix[column * size + row] as number)
        ) > SYMMETRY_TOLERANCE
      ) {
        throw new RangeError('the correlation matrix must be symmetric.')
      }
    }
  }
  const direct = cholesky(matrix, size)
  if (direct !== null) return { lower: direct, appliedJitter: 0 }
  // Gershgorin: the smallest eigenvalue is ≥ 1 − (N − 1), so δ > N − 1 always succeeds.
  for (let jitter = FIRST_JITTER; jitter <= 10 * size; jitter *= 10) {
    const repaired = new Float64Array(size * size)
    for (let row = 0; row < size; row += 1) {
      for (let column = 0; column < size; column += 1) {
        const value = matrix[row * size + column] as number
        repaired[row * size + column] = row === column ? 1 : value / (1 + jitter)
      }
    }
    const lower = cholesky(repaired, size)
    if (lower !== null) return { lower, appliedJitter: jitter }
  }
  throw new RangeError('the correlation matrix could not be repaired.')
}

/** Draws `scenarioCount` joint scenarios; deterministic for a given seed. */
export const generateScenarios = (input: ScenarioGeneratorInput): GeneratedScenarios => {
  const { marginals, scenarioCount, seed } = input
  const instrumentCount = marginals.length
  if (instrumentCount === 0) throw new RangeError('at least one instrument is required.')
  const horizonCount = (marginals[0] as ReadonlyArray<MarginalQuantiles>).length
  if (horizonCount === 0) throw new RangeError('at least one horizon is required.')
  for (const perHorizon of marginals) {
    if (perHorizon.length !== horizonCount)
      throw new RangeError('every instrument needs one marginal per horizon.')
  }
  if (!(Number.isSafeInteger(scenarioCount) && scenarioCount >= 1)) {
    throw new RangeError('scenarioCount must be a positive integer.')
  }
  if (input.correlation.length !== instrumentCount) {
    throw new RangeError('the correlation matrix must be N × N.')
  }
  const { lower, appliedJitter } = correlationCholesky(input.correlation)
  const prng = createPrng(seed)
  const returns = new Float64Array(scenarioCount * horizonCount * instrumentCount)
  const shocks = new Float64Array(instrumentCount)
  const uniforms = new Float64Array(instrumentCount)
  for (let s = 0; s < scenarioCount; s += 1) {
    for (let i = 0; i < instrumentCount; i += 1) shocks[i] = prng.normal()
    for (let i = 0; i < instrumentCount; i += 1) {
      let z = 0
      for (let k = 0; k <= i; k += 1)
        z += (lower[i * instrumentCount + k] as number) * (shocks[k] as number)
      uniforms[i] = normalCdf(z)
    }
    for (let h = 0; h < horizonCount; h += 1) {
      const base = (s * horizonCount + h) * instrumentCount
      for (let i = 0; i < instrumentCount; i += 1) {
        const marginal = (marginals[i] as ReadonlyArray<MarginalQuantiles>)[h] as MarginalQuantiles
        returns[base + i] = quantileAt(marginal, uniforms[i] as number)
      }
    }
  }
  return { instrumentCount, horizonCount, scenarioCount, returns, appliedJitter, seed }
}
