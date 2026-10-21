/**
 * Gaussian hidden Markov model with diagonal covariances.
 *
 * - Model: a hidden Markov chain s_t ∈ {1..K} with initial law π and
 *   transition matrix A switches the law of the observation
 *   y_t | s_t = k ~ N(μ_k, diag(v_k)) (Hamilton, "A new approach to the
 *   economic analysis of nonstationary time series and the business cycle",
 *   Econometrica 57(2), 1989).
 * - Inference: scaled forward–backward recursions (Rabiner, "A tutorial on
 *   hidden Markov models and selected applications in speech recognition",
 *   Proc. IEEE 77(2), 1989, §V.A). Emission log-densities are shifted by their
 *   per-date maximum before exponentiation, so long sequences never underflow;
 *   log L = Σ_t (ln c_t + m_t).
 * - Fit: Baum–Welch EM (Rabiner §III.C), monitoring the log-likelihood, with
 *   variance floors (a share of each feature's sample variance) and floors on
 *   π and A (1e-10, renormalised) so that a reused model never assigns zero
 *   probability to a new path. One quantile-based start plus seeded random
 *   restarts; the best final log-likelihood wins (the earliest on ties).
 *
 * The state at a date is inferred by FORWARD FILTERING ONLY:
 * P(s_t | y_1..y_t). Smoothed marginals P(s_t | y_1..y_T) use observations
 * after t and are only used inside the fit (in-sample, all data known at the
 * cutoff), never as the state at a date.
 */
import { createPrng } from '../evaluation/prng'
import { assertNonNegativeInteger, assertPositiveInteger } from './internal'

export type GaussianHmm = {
  readonly states: number
  readonly dimension: number
  /** π_k = P(s_1 = k). */
  readonly initial: readonly number[]
  /** A[i][j] = P(s_t = j | s_{t−1} = i); rows sum to 1. */
  readonly transition: ReadonlyArray<readonly number[]>
  readonly means: ReadonlyArray<readonly number[]>
  /** Diagonal variances per state. */
  readonly variances: ReadonlyArray<readonly number[]>
}

/** Observations y_1..y_T, each of the model's dimension. */
export type HmmObservations = ReadonlyArray<ArrayLike<number>>

export type HmmFitOptions = {
  readonly states: number
  readonly seed: number
  /** Random restarts in addition to the quantile-based start. */
  readonly restarts?: number
  readonly maxIterations?: number
  /** Convergence when the log-likelihood gains less than this per observation. */
  readonly tolerance?: number
  /** Variance floor as a share of each feature's sample variance. */
  readonly varianceFloorRatio?: number
}

export type HmmFit = {
  readonly model: GaussianHmm
  readonly logLikelihood: number
  readonly iterations: number
  readonly converged: boolean
  /** Log-likelihood after each E-step of the winning start (non-decreasing up to the floors). */
  readonly logLikelihoodTrace: readonly number[]
  /** Final log-likelihood of every start, quantile start first. */
  readonly startLogLikelihoods: readonly number[]
}

export type ForwardFilter = {
  /** Row-major T×K: P(s_t = k | y_1..y_t). */
  readonly filtered: Float64Array
  readonly logLikelihood: number
}

export type ForwardBackward = ForwardFilter & {
  /** Row-major T×K: P(s_t = k | y_1..y_T). */
  readonly smoothed: Float64Array
}

const PROBABILITY_FLOOR = 1e-10
const ABSOLUTE_VARIANCE_FLOOR = 1e-12
const LOG_TWO_PI = Math.log(2 * Math.PI)

/** Mutable flat parameters used by the recursions. */
type Params = {
  initial: Float64Array
  transition: Float64Array
  means: Float64Array
  variances: Float64Array
}

const flatten = (observations: HmmObservations, dimension: number): Float64Array => {
  const flat = new Float64Array(observations.length * dimension)
  for (let t = 0; t < observations.length; t += 1) {
    const row = observations[t] as ArrayLike<number>
    if (row.length !== dimension) {
      throw new RangeError(`observation ${t} has ${row.length} values, expected ${dimension}.`)
    }
    for (let d = 0; d < dimension; d += 1) {
      const value = row[d] as number
      if (!Number.isFinite(value)) {
        throw new RangeError(`observation ${t} has a non-finite value (${String(value)}).`)
      }
      flat[t * dimension + d] = value
    }
  }
  return flat
}

const toParams = (model: GaussianHmm): Params => ({
  initial: Float64Array.from(model.initial),
  transition: Float64Array.from(model.transition.flat()),
  means: Float64Array.from(model.means.flat()),
  variances: Float64Array.from(model.variances.flat()),
})

const rows = (flat: Float64Array, width: number): number[][] => {
  const result: number[][] = []
  for (let start = 0; start < flat.length; start += width) {
    result.push(Array.from(flat.subarray(start, start + width)))
  }
  return result
}

const fromParams = (params: Params, states: number, dimension: number): GaussianHmm => ({
  states,
  dimension,
  initial: Array.from(params.initial),
  transition: rows(params.transition, states),
  means: rows(params.means, dimension),
  variances: rows(params.variances, dimension),
})

const validateModel = (model: GaussianHmm) => {
  assertPositiveInteger(model.states, 'states')
  assertPositiveInteger(model.dimension, 'dimension')
  const { states: K, dimension: D } = model
  const shapeOk =
    model.initial.length === K &&
    model.transition.length === K &&
    model.transition.every(row => row.length === K) &&
    model.means.length === K &&
    model.means.every(row => row.length === D) &&
    model.variances.length === K &&
    model.variances.every(row => row.length === D && row.every(value => value > 0))
  if (!shapeOk) throw new RangeError('HMM parameters do not match its states and dimension.')
}

/**
 * Scaled emission densities: b[t,k] = exp(log N(y_t; μ_k, v_k) − m_t) with
 * m_t = max_k log N(y_t; μ_k, v_k), so max_k b[t,k] = 1.
 */
const emissions = (params: Params, x: Float64Array, T: number, K: number, D: number) => {
  const b = new Float64Array(T * K)
  const shift = new Float64Array(T)
  const logNormaliser = new Float64Array(K)
  for (let k = 0; k < K; k += 1) {
    let sum = 0
    for (let d = 0; d < D; d += 1)
      sum += LOG_TWO_PI + Math.log(params.variances[k * D + d] as number)
    logNormaliser[k] = -0.5 * sum
  }
  for (let t = 0; t < T; t += 1) {
    let max = Number.NEGATIVE_INFINITY
    for (let k = 0; k < K; k += 1) {
      let quadratic = 0
      for (let d = 0; d < D; d += 1) {
        const deviation = (x[t * D + d] as number) - (params.means[k * D + d] as number)
        quadratic += (deviation * deviation) / (params.variances[k * D + d] as number)
      }
      const logDensity = (logNormaliser[k] as number) - 0.5 * quadratic
      b[t * K + k] = logDensity
      if (logDensity > max) max = logDensity
    }
    shift[t] = max
    for (let k = 0; k < K; k += 1) b[t * K + k] = Math.exp((b[t * K + k] as number) - max)
  }
  return { b, shift }
}

/** Scaled forward recursion: α̂_t = P(s_t | y_1..y_t), scale c_t = P(y_t | y_1..y_{t−1}) / e^{m_t}. */
const forward = (params: Params, b: Float64Array, shift: Float64Array, T: number, K: number) => {
  const alpha = new Float64Array(T * K)
  const scale = new Float64Array(T)
  let logLikelihood = 0
  for (let t = 0; t < T; t += 1) {
    let total = 0
    for (let j = 0; j < K; j += 1) {
      let predicted = 0
      if (t === 0) predicted = params.initial[j] as number
      else {
        for (let i = 0; i < K; i += 1) {
          predicted += (alpha[(t - 1) * K + i] as number) * (params.transition[i * K + j] as number)
        }
      }
      const value = predicted * (b[t * K + j] as number)
      alpha[t * K + j] = value
      total += value
    }
    if (!(total > 0 && Number.isFinite(total))) {
      throw new RangeError(`HMM forward recursion degenerated at observation ${t}.`)
    }
    for (let j = 0; j < K; j += 1) alpha[t * K + j] = (alpha[t * K + j] as number) / total
    scale[t] = total
    logLikelihood += Math.log(total) + (shift[t] as number)
  }
  return { alpha, scale, logLikelihood }
}

/** Scaled backward recursion consistent with `forward`: γ_t = α̂_t ⊙ β̂_t sums to 1. */
const backward = (params: Params, b: Float64Array, scale: Float64Array, T: number, K: number) => {
  const beta = new Float64Array(T * K)
  for (let k = 0; k < K; k += 1) beta[(T - 1) * K + k] = 1
  for (let t = T - 2; t >= 0; t -= 1) {
    const next = scale[t + 1] as number
    for (let i = 0; i < K; i += 1) {
      let sum = 0
      for (let j = 0; j < K; j += 1) {
        sum +=
          (params.transition[i * K + j] as number) *
          (b[(t + 1) * K + j] as number) *
          (beta[(t + 1) * K + j] as number)
      }
      beta[t * K + i] = sum / next
    }
  }
  return beta
}

const prepare = (model: GaussianHmm, observations: HmmObservations) => {
  validateModel(model)
  if (observations.length === 0) throw new RangeError('observations must not be empty.')
  const x = flatten(observations, model.dimension)
  const params = toParams(model)
  const { b, shift } = emissions(params, x, observations.length, model.states, model.dimension)
  return { params, b, shift, T: observations.length, K: model.states }
}

/** P(s_t | y_1..y_t) for every t: uses no observation after t. */
export const forwardFilter = (model: GaussianHmm, observations: HmmObservations): ForwardFilter => {
  const { params, b, shift, T, K } = prepare(model, observations)
  const { alpha, logLikelihood } = forward(params, b, shift, T, K)
  return { filtered: alpha, logLikelihood }
}

/** Filtered and smoothed marginals; smoothing uses the whole sequence (diagnostics and EM only). */
export const forwardBackward = (
  model: GaussianHmm,
  observations: HmmObservations
): ForwardBackward => {
  const { params, b, shift, T, K } = prepare(model, observations)
  const { alpha, scale, logLikelihood } = forward(params, b, shift, T, K)
  const beta = backward(params, b, scale, T, K)
  const smoothed = new Float64Array(T * K)
  for (let t = 0; t < T; t += 1) {
    let total = 0
    for (let k = 0; k < K; k += 1) {
      const value = (alpha[t * K + k] as number) * (beta[t * K + k] as number)
      smoothed[t * K + k] = value
      total += value
    }
    for (let k = 0; k < K; k += 1) smoothed[t * K + k] = (smoothed[t * K + k] as number) / total
  }
  return { filtered: alpha, smoothed, logLikelihood }
}

/** Normalises `values[offset..offset+width)` after flooring each entry. */
const floorAndNormalise = (values: Float64Array, offset: number, width: number) => {
  let total = 0
  for (let k = 0; k < width; k += 1) {
    const value = Math.max(values[offset + k] as number, PROBABILITY_FLOOR)
    values[offset + k] = value
    total += value
  }
  for (let k = 0; k < width; k += 1) values[offset + k] = (values[offset + k] as number) / total
}

type EmResult = {
  params: Params
  logLikelihood: number
  iterations: number
  converged: boolean
  trace: number[]
}

const runEm = (
  start: Params,
  x: Float64Array,
  T: number,
  K: number,
  D: number,
  floors: Float64Array,
  maxIterations: number,
  tolerance: number
): EmResult => {
  const params: Params = {
    initial: start.initial.slice(),
    transition: start.transition.slice(),
    means: start.means.slice(),
    variances: start.variances.slice(),
  }
  const trace: number[] = []
  let previous = Number.NEGATIVE_INFINITY
  const xiSums = new Float64Array(K * K)
  const weights = new Float64Array(K)
  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    // E-step.
    const { b, shift } = emissions(params, x, T, K, D)
    const { alpha, scale, logLikelihood } = forward(params, b, shift, T, K)
    trace.push(logLikelihood)
    if (logLikelihood - previous < tolerance * T) {
      return { params, logLikelihood, iterations: iteration, converged: true, trace }
    }
    previous = logLikelihood
    const beta = backward(params, b, scale, T, K)
    const gamma = new Float64Array(T * K)
    for (let t = 0; t < T; t += 1) {
      for (let k = 0; k < K; k += 1) {
        gamma[t * K + k] = (alpha[t * K + k] as number) * (beta[t * K + k] as number)
      }
    }
    xiSums.fill(0)
    for (let t = 0; t < T - 1; t += 1) {
      const next = scale[t + 1] as number
      for (let i = 0; i < K; i += 1) {
        const a = (alpha[t * K + i] as number) / next
        for (let j = 0; j < K; j += 1) {
          xiSums[i * K + j] =
            (xiSums[i * K + j] as number) +
            a *
              (params.transition[i * K + j] as number) *
              (b[(t + 1) * K + j] as number) *
              (beta[(t + 1) * K + j] as number)
        }
      }
    }
    // M-step.
    for (let k = 0; k < K; k += 1) params.initial[k] = gamma[k] as number
    floorAndNormalise(params.initial, 0, K)
    for (let i = 0; i < K; i += 1) {
      for (let j = 0; j < K; j += 1) params.transition[i * K + j] = xiSums[i * K + j] as number
      floorAndNormalise(params.transition, i * K, K)
    }
    weights.fill(0)
    for (let t = 0; t < T; t += 1) {
      for (let k = 0; k < K; k += 1)
        weights[k] = (weights[k] as number) + (gamma[t * K + k] as number)
    }
    for (let k = 0; k < K; k += 1) {
      const weight = weights[k] as number
      // A state that no observation supports keeps its previous emission law.
      if (!(weight > 1e-8)) continue
      for (let d = 0; d < D; d += 1) {
        let sum = 0
        for (let t = 0; t < T; t += 1)
          sum += (gamma[t * K + k] as number) * (x[t * D + d] as number)
        const mean = sum / weight
        let squares = 0
        for (let t = 0; t < T; t += 1) {
          const deviation = (x[t * D + d] as number) - mean
          squares += (gamma[t * K + k] as number) * deviation * deviation
        }
        params.means[k * D + d] = mean
        params.variances[k * D + d] = Math.max(squares / weight, floors[d] as number)
      }
    }
  }
  const { b, shift } = emissions(params, x, T, K, D)
  const { logLikelihood } = forward(params, b, shift, T, K)
  trace.push(logLikelihood)
  return { params, logLikelihood, iterations: maxIterations, converged: false, trace }
}

/** Uniform transitions with a dominant diagonal. */
const persistentTransition = (K: number, stay: number) => {
  const transition = new Float64Array(K * K).fill(K > 1 ? (1 - stay) / (K - 1) : 1)
  if (K > 1) for (let k = 0; k < K; k += 1) transition[k * K + k] = stay
  return transition
}

/**
 * Fits a K-state diagonal Gaussian HMM by Baum–Welch EM with restarts.
 * Deterministic for a given seed. States are returned in the fitted order;
 * use `sortHmmStates` to label them.
 */
export const fitGaussianHmm = (observations: HmmObservations, options: HmmFitOptions): HmmFit => {
  const {
    states: K,
    seed,
    restarts = 4,
    maxIterations = 200,
    tolerance = 1e-6,
    varianceFloorRatio = 1e-3,
  } = options
  assertPositiveInteger(K, 'states')
  assertNonNegativeInteger(restarts, 'restarts')
  assertPositiveInteger(maxIterations, 'maxIterations')
  const T = observations.length
  if (T < 2 * K) throw new RangeError(`at least ${2 * K} observations are needed (received ${T}).`)
  const D = observations[0]?.length ?? 0
  assertPositiveInteger(D, 'dimension')
  const x = flatten(observations, D)

  // Sample moments and variance floors per feature.
  const globalMean = new Float64Array(D)
  const globalVariance = new Float64Array(D)
  const floors = new Float64Array(D)
  for (let d = 0; d < D; d += 1) {
    let sum = 0
    for (let t = 0; t < T; t += 1) sum += x[t * D + d] as number
    const mean = sum / T
    let squares = 0
    for (let t = 0; t < T; t += 1) squares += ((x[t * D + d] as number) - mean) ** 2
    globalMean[d] = mean
    globalVariance[d] = Math.max(squares / T, ABSOLUTE_VARIANCE_FLOOR)
    floors[d] = Math.max(
      varianceFloorRatio * (globalVariance[d] as number),
      ABSOLUTE_VARIANCE_FLOOR
    )
  }

  const starts: Params[] = []
  // Quantile start: observations sorted by the first feature, split into K equal groups.
  const order = Array.from({ length: T }, (_, t) => t).sort(
    (a, b) => (x[a * D] as number) - (x[b * D] as number) || a - b
  )
  const quantile: Params = {
    initial: new Float64Array(K).fill(1 / K),
    transition: persistentTransition(K, 0.95),
    means: new Float64Array(K * D),
    variances: new Float64Array(K * D),
  }
  for (let k = 0; k < K; k += 1) {
    const from = Math.floor((k * T) / K)
    const to = Math.floor(((k + 1) * T) / K)
    for (let d = 0; d < D; d += 1) {
      let sum = 0
      for (let r = from; r < to; r += 1) sum += x[(order[r] as number) * D + d] as number
      const mean = sum / (to - from)
      let squares = 0
      for (let r = from; r < to; r += 1)
        squares += ((x[(order[r] as number) * D + d] as number) - mean) ** 2
      quantile.means[k * D + d] = mean
      quantile.variances[k * D + d] = Math.max(squares / (to - from), floors[d] as number)
    }
  }
  starts.push(quantile)
  // Random starts: K distinct observations as means, the sample variance, random persistent rows.
  const prng = createPrng(seed)
  for (let restart = 0; restart < restarts; restart += 1) {
    const picked = new Set<number>()
    while (picked.size < K) picked.add(prng.integer(T))
    const means = new Float64Array(K * D)
    const variances = new Float64Array(K * D)
    let k = 0
    for (const t of picked) {
      for (let d = 0; d < D; d += 1) {
        means[k * D + d] = x[t * D + d] as number
        variances[k * D + d] = globalVariance[d] as number
      }
      k += 1
    }
    const transition = persistentTransition(K, 0.8 + 0.19 * prng.uniform())
    starts.push({ initial: new Float64Array(K).fill(1 / K), transition, means, variances })
  }

  let best: EmResult | null = null
  const startLogLikelihoods: number[] = []
  for (const start of starts) {
    const result = runEm(start, x, T, K, D, floors, maxIterations, tolerance)
    startLogLikelihoods.push(result.logLikelihood)
    if (!best || result.logLikelihood > best.logLikelihood) best = result
  }
  const winner = best as EmResult
  return {
    model: fromParams(winner.params, K, D),
    logLikelihood: winner.logLikelihood,
    iterations: winner.iterations,
    converged: winner.converged,
    logLikelihoodTrace: winner.trace,
    startLogLikelihoods,
  }
}

/**
 * Relabels the states in ascending order of the mean of feature `dimensionIndex`
 * (ties by previous index). Returns the model and `permutation[new] = old`.
 */
export const sortHmmStates = (
  model: GaussianHmm,
  dimensionIndex: number
): { readonly model: GaussianHmm; readonly permutation: readonly number[] } => {
  validateModel(model)
  if (
    !(
      Number.isSafeInteger(dimensionIndex) &&
      dimensionIndex >= 0 &&
      dimensionIndex < model.dimension
    )
  ) {
    throw new RangeError(`dimensionIndex must lie in [0, ${model.dimension - 1}].`)
  }
  const permutation = Array.from({ length: model.states }, (_, k) => k).sort(
    (a, b) =>
      ((model.means[a] as readonly number[])[dimensionIndex] as number) -
        ((model.means[b] as readonly number[])[dimensionIndex] as number) || a - b
  )
  const pick = <T>(values: readonly T[]) => permutation.map(old => values[old] as T)
  return {
    model: {
      states: model.states,
      dimension: model.dimension,
      initial: pick(model.initial),
      transition: permutation.map(oldRow =>
        permutation.map(
          oldColumn => (model.transition[oldRow] as readonly number[])[oldColumn] as number
        )
      ),
      means: pick(model.means).map(row => [...row]),
      variances: pick(model.variances).map(row => [...row]),
    },
    permutation,
  }
}
