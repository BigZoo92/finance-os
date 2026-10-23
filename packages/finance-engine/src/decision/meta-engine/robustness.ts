import { normalQuantile } from '../../evaluation/normal'
import { createPrng } from '../../evaluation/prng'
import { deriveSeed } from '../../forecast/market/models/reference'

/**
 * Economic uncertainty of a decision (docs/finance-os-intelligence/alphafabric/
 * qualification/03-decision-robustness.md). The Monte Carlo standard error of
 * ΔCE only measures the simulation's own noise and vanishes as 1/√N; the
 * uncertainty that should stop an action does not:
 *
 * - parameters: the expected excess return of each asset class and the
 *   volatility level are estimates. A draw shifts the annual log excess return
 *   of every instrument of class c by sd_c · z_c (one factor per class, so an
 *   index held in two wrappers moves as one) and scales the dispersion of the
 *   log return around its median by κ = exp(s_v · z_v), one volatility level
 *   for every risky instrument;
 * - draws come in antithetic pairs and are moment-matched (their sample
 *   covariance is exactly the identity), so a quantity linear in the
 *   parameters gets its exact spread from a few dozen draws;
 * - every draw is scored on the same scenarios (common random numbers), so the
 *   spread of ΔCE across draws is the spread of the parameters, not noise.
 *
 * The predictive certainty equivalent pools every draw: for CRRA utility the
 * expected utility of the mixture is the mean of the draws' expected
 * utilities, so CE_pred = W0 · U⁻¹(mean_k U(CE_k / W0)).
 */

export type ParameterDraw = {
  /** Shift of the annual log excess return, per instrument. */
  readonly shift: Float64Array
  /** Multiplier of the log-return dispersion around the median. */
  readonly scale: number
}

/** Even number of draws (antithetic pairs), at least 2. */
export const evenDrawCount = (requested: number) =>
  Math.max(2, 2 * Math.ceil((Number.isFinite(requested) ? requested : 2) / 2))

/** Lower-triangular Cholesky factor of a dense symmetric matrix, or null if not positive definite. */
const cholesky = (matrix: Float64Array, size: number) => {
  const lower = new Float64Array(size * size)
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      let sum = matrix[row * size + column] as number
      for (let k = 0; k < column; k += 1)
        sum -= (lower[row * size + k] as number) * (lower[column * size + k] as number)
      if (row === column) {
        if (!(sum > 1e-12)) return null
        lower[row * size + column] = Math.sqrt(sum)
      } else lower[row * size + column] = sum / (lower[column * size + column] as number)
    }
  }
  return lower
}

/**
 * K standard normal vectors of dimension d with sample mean 0 (antithetic) and,
 * when K/2 ≥ d, sample covariance exactly I (whitened by the inverse Cholesky
 * factor of their own covariance).
 */
const matchedShocks = (dimension: number, draws: number, seed: number) => {
  const prng = createPrng(seed)
  const shocks: Float64Array[] = []
  for (let pair = 0; pair < draws / 2; pair += 1) {
    const shock = Float64Array.from({ length: dimension }, () => prng.normal())
    shocks.push(
      shock,
      shock.map(value => -value)
    )
  }
  const covariance = new Float64Array(dimension * dimension)
  for (const shock of shocks)
    for (let i = 0; i < dimension; i += 1)
      for (let j = 0; j < dimension; j += 1)
        covariance[i * dimension + j] =
          (covariance[i * dimension + j] as number) +
          ((shock[i] as number) * (shock[j] as number)) / shocks.length
  const lower = cholesky(covariance, dimension)
  if (!lower) return shocks
  // Forward substitution: L·y = shock.
  return shocks.map(shock => {
    const whitened = new Float64Array(dimension)
    for (let i = 0; i < dimension; i += 1) {
      let value = shock[i] as number
      for (let k = 0; k < i; k += 1)
        value -= (lower[i * dimension + k] as number) * (whitened[k] as number)
      whitened[i] = value / (lower[i * dimension + i] as number)
    }
    return whitened
  })
}

export const drawParameters = (input: {
  /** Factor (asset class) of each instrument; −1 for an instrument whose return is known. */
  readonly factorOf: Int32Array
  /** Standard deviation of each factor's annual log excess return. */
  readonly factorSds: ArrayLike<number>
  readonly draws: number
  readonly volatilityLogSd: number
  readonly seed: number
}): ParameterDraw[] => {
  const factors = input.factorSds.length
  const shocks = matchedShocks(
    factors + 1,
    evenDrawCount(input.draws),
    deriveSeed(input.seed, 'meta-engine', 'parameters')
  )
  return shocks.map(shock => ({
    shift: Float64Array.from(input.factorOf, factor =>
      factor < 0 ? 0 : (input.factorSds[factor] as number) * (shock[factor] as number)
    ),
    scale: Math.exp(input.volatilityLogSd * (shock[factors] as number)),
  }))
}

/**
 * Applies a parameter draw to single-horizon scenario returns (`[s][i]`):
 * r' = exp(m_i + δ_i·years + κ·(ln(1 + r) − m_i)) − 1, m_i the median log
 * return. Monotone in r, so it is the same copula draw under other parameters.
 */
export const applyParameterDraw = (input: {
  readonly base: Float64Array
  readonly out: Float64Array
  readonly instrumentCount: number
  /** ln(1 + median return) per instrument. */
  readonly medians: Float64Array
  /** 1 for an instrument whose return is known (euro fund): left untouched. */
  readonly fixed: Uint8Array
  readonly years: number
  readonly draw: ParameterDraw
}) => {
  const { base, out, instrumentCount: n, medians, fixed, years, draw } = input
  for (let index = 0; index < base.length; index += 1) {
    const i = index % n
    const value = base[index] as number
    if (fixed[i] === 1) {
      out[index] = value
      continue
    }
    const median = medians[i] as number
    out[index] = Math.expm1(
      median +
        (draw.shift[i] as number) * years +
        draw.scale * (Math.log1p(Math.max(-1 + 1e-12, value)) - median)
    )
  }
  return out
}

/**
 * Lower `probability` quantile of a quantity across parameter draws, normal
 * approximation from the draws' mean and standard deviation: with
 * moment-matched draws it is exact for a quantity linear in the parameters and
 * far steadier than an order statistic of a few dozen draws.
 */
export const drawQuantile = (values: readonly number[], probability: number) => {
  if (values.length === 0) return Number.NaN
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length)
  return mean + normalQuantile(probability) * Math.sqrt(variance)
}

/** CE of the mixture of draws (CRRA with relative risk aversion γ). */
export const predictiveCertaintyEquivalent = (
  certaintyEquivalents: readonly number[],
  initialWealth: number,
  gamma: number
) => {
  if (certaintyEquivalents.length === 0) return Number.NaN
  const power = 1 - gamma
  let sum = 0
  for (const ce of certaintyEquivalents) {
    const x = Math.max(1e-12, ce / initialWealth)
    sum += power === 0 ? Math.log(x) : Math.expm1(power * Math.log(x)) / power
  }
  const mean = sum / certaintyEquivalents.length
  return power === 0
    ? initialWealth * Math.exp(mean)
    : initialWealth * Math.exp(Math.log1p(power * mean) / power)
}
