/**
 * Differentiable advisor graph — EXPERIMENTAL (alphafabric AF-06/AF-09 lane 3).
 *
 * Revealed-preference estimator: learns the owner's continuous utility
 * parameters from the choices they made among candidate sets, and nothing
 * else. The model is a multinomial logit over certainty-equivalent ratios,
 *   P(choose j | set) = softmax_j(β · CE_j(θ) / W0),
 * fitted by maximum a posteriori: log-likelihood + L2 (Gaussian) prior toward
 * the declared profile, by projected gradient ascent with analytic gradients,
 * preconditioned by the BHHH metric (outer product of the per-choice analytic
 * scores + prior precision), Armijo backtracking, inside hard bounds. Below
 * `minChoices` revealed choices the declared profile is returned unchanged.
 *
 * Learnable by construction: ONLY `UtilityParameters` — relative risk
 * aversion γ and loss aversion λ of a kinked CRRA utility. Tax rules,
 * regulatory rules, accounting invariants, hard limits, kill switches and
 * eligibility are not inputs of this function, so no gradient can reach them;
 * any extra key smuggled into a parameter object is rejected at runtime.
 * β (choice sharpness) is a declared constant, not learned.
 *
 * Kinked CRRA on the wealth ratio x = W/W0 (floored at 1e-9), reference 1:
 *   u_γ(x) = (x^(1−γ) − 1)/(1 − γ)   (ln x at γ = 1),   U(x) = u_γ(x) if x ≥ 1, λ·u_γ(x) otherwise,
 *   CE = U⁻¹(mean U(x)).
 * With λ = 1 it is the CRRA certainty equivalent of the scenario cube.
 */

export type UtilityParameters = {
  /** γ ≥ 0; 1 is log utility. */
  readonly relativeRiskAversion: number
  /** λ ≥ 1: weight of losses below the reference wealth. */
  readonly lossAversion: number
}

export const LEARNABLE_UTILITY_PARAMETERS = ['relativeRiskAversion', 'lossAversion'] as const
type ParameterName = (typeof LEARNABLE_UTILITY_PARAMETERS)[number]

export type UtilityBounds = { readonly [K in ParameterName]: readonly [number, number] }

export const DEFAULT_UTILITY_BOUNDS: UtilityBounds = {
  relativeRiskAversion: [0.5, 15],
  lossAversion: [1, 5],
}
/** Hard outer limits no bound may exceed. */
const OUTER_BOUNDS: UtilityBounds = { relativeRiskAversion: [0, 50], lossAversion: [1, 10] }
export const DEFAULT_MIN_CHOICES = 30
const RATIO_FLOOR = 1e-9

/** One revealed choice: wealth ratios W/W0 per scenario for each option, and the option picked. */
export type RevealedChoice = {
  readonly options: ReadonlyArray<ArrayLike<number>>
  readonly chosen: number
}

export type PreferenceLearningInput = {
  /** The owner's declared profile: prior mean and starting point. */
  readonly declared: UtilityParameters
  /** Prior standard deviation per parameter (smaller = stronger pull to the declared profile). */
  readonly priorScale: UtilityParameters
  readonly choices: readonly RevealedChoice[]
  /** β: logit scale on CE ratios (choice noise); declared, never learned. */
  readonly choiceSharpness: number
  /** Below this many choices the declared profile is returned unchanged (default 30). */
  readonly minChoices?: number
  /** Which parameters may move (default: both). */
  readonly learn?: { readonly [K in ParameterName]?: boolean }
  readonly bounds?: UtilityBounds
  readonly maxIterations?: number
}

export type PreferenceLearningResult = {
  readonly status: 'ESTIMATED' | 'INSUFFICIENT_CHOICES'
  readonly parameters: UtilityParameters
  readonly declared: UtilityParameters
  readonly choiceCount: number
  readonly minChoices: number
  readonly iterations: number
  readonly converged: boolean
  readonly logLikelihood: number
  readonly logPosterior: number
  /** Norm of the projected, prior-scaled gradient step at the solution. */
  readonly projectedGradientNorm: number
  /** Laplace (inverse BHHH metric) posterior standard deviation per parameter; 0 when frozen. */
  readonly approximateStdErr: UtilityParameters
  readonly atBound: { readonly [K in ParameterName]: boolean }
}

type Vector = [number, number]

/** Rejects any key that is not a continuous utility parameter (enforcement by construction). */
const assertUtilityOnly = (value: object, name: string, requireAll: boolean) => {
  for (const key of Object.keys(value)) {
    if (!(LEARNABLE_UTILITY_PARAMETERS as readonly string[]).includes(key)) {
      throw new RangeError(
        `${name}: '${key}' is not learnable — only continuous utility parameters (${LEARNABLE_UTILITY_PARAMETERS.join(', ')}) are.`
      )
    }
  }
  if (requireAll) {
    for (const key of LEARNABLE_UTILITY_PARAMETERS) {
      if (!(key in value)) throw new RangeError(`${name}: missing '${key}'.`)
    }
  }
}

/** expm1(t)/t, exact series near 0. */
const expm1OverT = (t: number) =>
  Math.abs(t) < 1e-5 ? 1 + t / 2 + (t * t) / 6 + (t * t * t) / 24 : Math.expm1(t) / t

/** (t·eᵗ − expm1(t))/t² = d/dt[expm1(t)/t], series near 0. */
const expm1OverTDerivative = (t: number) =>
  Math.abs(t) < 1e-2
    ? 0.5 +
      t / 3 +
      (t * t) / 8 +
      (t * t * t) / 30 +
      (t * t * t * t) / 144 +
      (t * t * t * t * t) / 840
    : (t * Math.exp(t) - Math.expm1(t)) / (t * t)

/** log1p(s)/s, series near 0. */
const log1pOverS = (s: number) =>
  Math.abs(s) < 1e-5 ? 1 - s / 2 + (s * s) / 3 - (s * s * s) / 4 : Math.log1p(s) / s

export type CertaintyEquivalentGradient = {
  /** CE as a ratio of W0. */
  readonly ce: number
  readonly dGamma: number
  readonly dLambda: number
}

/** Kinked-CRRA certainty-equivalent ratio of a scenario sample, with its analytic gradient. */
export const kinkedCrraCertaintyEquivalent = (
  ratios: ArrayLike<number>,
  parameters: UtilityParameters
): CertaintyEquivalentGradient => {
  const count = ratios.length
  if (count === 0) throw new RangeError('an option needs at least one scenario.')
  const gamma = parameters.relativeRiskAversion
  const lambda = parameters.lossAversion
  const q = 1 - gamma
  let mean = 0
  let meanGamma = 0
  let meanLambda = 0
  for (let index = 0; index < count; index += 1) {
    const raw = ratios[index] as number
    if (!Number.isFinite(raw)) throw new RangeError('wealth ratios must be finite.')
    const log = Math.log(raw < RATIO_FLOOR ? RATIO_FLOOR : raw)
    const t = q * log
    // u = L·g(t); ∂u/∂γ = −∂u/∂q = −L²·g'(t).
    const utility = log * expm1OverT(t)
    const utilityGamma = -log * log * expm1OverTDerivative(t)
    if (log < 0) {
      mean += lambda * utility
      meanGamma += lambda * utilityGamma
      meanLambda += utility
    } else {
      mean += utility
      meanGamma += utilityGamma
    }
  }
  mean /= count
  meanGamma /= count
  meanLambda /= count
  // Invert the branch that contains the mean utility: losses are scaled by λ.
  const kappa = mean >= 0 ? 1 : lambda
  const target = mean / kappa
  const targetGamma = meanGamma / kappa
  // d(M/κ)/dλ: M depends on λ through the loss scenarios; κ = λ adds −M/λ² on the loss branch.
  const targetLambda = mean >= 0 ? meanLambda : meanLambda / lambda - mean / (lambda * lambda)
  // ln c = log1p(q·y)/q = y·log1pOverS(q·y); 1 + q·y > 0 on the utility's range.
  const logCe = target * log1pOverS(Math.max(q * target, -1 + 1e-15))
  const ce = Math.exp(logCe)
  const marginal = Math.exp(-gamma * logCe)
  const directGamma = -logCe * logCe * expm1OverTDerivative(q * logCe)
  return {
    ce,
    dGamma: (targetGamma - directGamma) / marginal,
    dLambda: targetLambda / marginal,
  }
}

const vectorOf = (parameters: UtilityParameters): Vector => [
  parameters.relativeRiskAversion,
  parameters.lossAversion,
]
const parametersOf = (vector: Vector): UtilityParameters => ({
  relativeRiskAversion: vector[0],
  lossAversion: vector[1],
})

type Problem = {
  readonly choices: readonly RevealedChoice[]
  readonly sharpness: number
  readonly prior: Vector
  readonly priorScale: Vector
  readonly learn: readonly [boolean, boolean]
  readonly lower: Vector
  readonly upper: Vector
}

/**
 * Log-likelihood, log-posterior (up to a constant), gradient and the BHHH
 * metric at θ: Σ_n s_n s_nᵀ over the per-choice scores plus the prior
 * precision (Berndt, Hall, Hall & Hausman 1974), a positive-definite
 * approximation of the negative Hessian built from analytic gradients only.
 */
const objective = (problem: Problem, theta: Vector) => {
  const parameters = parametersOf(theta)
  let logLikelihood = 0
  const gradient: Vector = [0, 0]
  // Symmetric 2 × 2 metric [[m00, m01], [m01, m11]].
  const metric = [0, 0, 0]
  for (const choice of problem.choices) {
    const evaluated = choice.options.map(option =>
      kinkedCrraCertaintyEquivalent(option, parameters)
    )
    const utilities = evaluated.map(option => problem.sharpness * option.ce)
    const maximum = Math.max(...utilities)
    let partition = 0
    for (const value of utilities) partition += Math.exp(value - maximum)
    const logPartition = maximum + Math.log(partition)
    logLikelihood += (utilities[choice.chosen] as number) - logPartition
    let expectedGamma = 0
    let expectedLambda = 0
    evaluated.forEach((option, index) => {
      const probability = Math.exp((utilities[index] as number) - logPartition)
      expectedGamma += probability * option.dGamma
      expectedLambda += probability * option.dLambda
    })
    const chosen = evaluated[choice.chosen] as CertaintyEquivalentGradient
    const scoreGamma = problem.sharpness * (chosen.dGamma - expectedGamma)
    const scoreLambda = problem.sharpness * (chosen.dLambda - expectedLambda)
    gradient[0] += scoreGamma
    gradient[1] += scoreLambda
    metric[0] = (metric[0] as number) + scoreGamma * scoreGamma
    metric[1] = (metric[1] as number) + scoreGamma * scoreLambda
    metric[2] = (metric[2] as number) + scoreLambda * scoreLambda
  }
  let logPosterior = logLikelihood
  for (let k = 0; k < 2; k += 1) {
    const diagonal = k === 0 ? 0 : 2
    if (!problem.learn[k]) {
      // A frozen parameter neither moves nor couples: unit diagonal, no cross term.
      gradient[k] = 0
      metric[diagonal] = 1
      metric[1] = 0
      continue
    }
    const scale = problem.priorScale[k] as number
    const deviation = (theta[k] as number) - (problem.prior[k] as number)
    logPosterior -= (0.5 * deviation * deviation) / (scale * scale)
    gradient[k] = (gradient[k] as number) - deviation / (scale * scale)
    metric[diagonal] = (metric[diagonal] as number) + 1 / (scale * scale)
  }
  return { logLikelihood, logPosterior, gradient, metric: metric as [number, number, number] }
}

/** Solves the 2 × 2 symmetric positive-definite system metric · d = gradient. */
const metricSolve = (
  metric: readonly [number, number, number],
  gradient: Vector
): Vector | null => {
  const [a, b, c] = metric
  const determinant = a * c - b * b
  if (!(determinant > 0 && a > 0)) return null
  return [
    (c * gradient[0] - b * gradient[1]) / determinant,
    (a * gradient[1] - b * gradient[0]) / determinant,
  ]
}

const project = (problem: Problem, theta: Vector): Vector => [
  problem.learn[0]
    ? Math.min(problem.upper[0], Math.max(problem.lower[0], theta[0]))
    : problem.prior[0],
  problem.learn[1]
    ? Math.min(problem.upper[1], Math.max(problem.lower[1], theta[1]))
    : problem.prior[1],
]

const validateInput = (input: PreferenceLearningInput) => {
  assertUtilityOnly(input.declared, 'declared', true)
  assertUtilityOnly(input.priorScale, 'priorScale', true)
  if (input.learn !== undefined) assertUtilityOnly(input.learn, 'learn', false)
  const bounds = input.bounds ?? DEFAULT_UTILITY_BOUNDS
  assertUtilityOnly(bounds, 'bounds', true)
  for (const key of LEARNABLE_UTILITY_PARAMETERS) {
    const [low, high] = bounds[key]
    const [outerLow, outerHigh] = OUTER_BOUNDS[key]
    if (!(low >= outerLow && high <= outerHigh && low < high)) {
      throw new RangeError(
        `bounds.${key} must satisfy ${String(outerLow)} ≤ low < high ≤ ${String(outerHigh)}.`
      )
    }
    const declared = input.declared[key]
    if (!(declared >= low && declared <= high))
      throw new RangeError(`declared.${key} lies outside its bounds.`)
    const scale = input.priorScale[key]
    if (!(scale > 0 && scale < Number.POSITIVE_INFINITY))
      throw new RangeError(`priorScale.${key} must be positive.`)
  }
  if (!(input.choiceSharpness > 0 && input.choiceSharpness < Number.POSITIVE_INFINITY)) {
    throw new RangeError('choiceSharpness must be positive and finite.')
  }
  for (const choice of input.choices) {
    if (choice.options.length < 2) throw new RangeError('a choice needs at least two options.')
    if (
      !(
        Number.isInteger(choice.chosen) &&
        choice.chosen >= 0 &&
        choice.chosen < choice.options.length
      )
    ) {
      throw new RangeError('chosen must index one of the options.')
    }
  }
  return bounds
}

const problemOf = (input: PreferenceLearningInput, bounds: UtilityBounds): Problem => ({
  choices: input.choices,
  sharpness: input.choiceSharpness,
  prior: vectorOf(input.declared),
  priorScale: vectorOf(input.priorScale),
  learn: [input.learn?.relativeRiskAversion ?? true, input.learn?.lossAversion ?? true],
  lower: [bounds.relativeRiskAversion[0], bounds.lossAversion[0]],
  upper: [bounds.relativeRiskAversion[1], bounds.lossAversion[1]],
})

/** Laplace approximation: posterior standard deviations from the inverse BHHH metric (0 when frozen). */
const laplaceStdErr = (
  problem: Problem,
  metric: readonly [number, number, number]
): UtilityParameters => {
  const [a, b, c] = metric
  const determinant = a * c - b * b
  const valid = determinant > 0
  return {
    relativeRiskAversion: problem.learn[0] && valid ? Math.sqrt(c / determinant) : 0,
    lossAversion: problem.learn[1] && valid ? Math.sqrt(a / determinant) : 0,
  }
}

/** Log-posterior and its analytic gradient at `parameters` (exposed for gradient checks and audit). */
export const preferenceLogPosterior = (
  input: PreferenceLearningInput,
  parameters: UtilityParameters
) => {
  const bounds = validateInput(input)
  assertUtilityOnly(parameters, 'parameters', true)
  const { logLikelihood, logPosterior, gradient } = objective(
    problemOf(input, bounds),
    vectorOf(parameters)
  )
  return { logLikelihood, logPosterior, gradient: parametersOf(gradient) }
}

/** MAP estimate of the owner's utility parameters from revealed choices. */
export const estimateUtilityParameters = (
  input: PreferenceLearningInput
): PreferenceLearningResult => {
  const bounds = validateInput(input)
  const problem = problemOf(input, bounds)
  const minChoices = input.minChoices ?? DEFAULT_MIN_CHOICES
  const declared = parametersOf(problem.prior)
  const scaled = (gradient: Vector): Vector => [
    problem.priorScale[0] ** 2 * gradient[0],
    problem.priorScale[1] ** 2 * gradient[1],
  ]
  const atBound = (theta: Vector) => ({
    relativeRiskAversion:
      problem.learn[0] && (theta[0] === problem.lower[0] || theta[0] === problem.upper[0]),
    lossAversion:
      problem.learn[1] && (theta[1] === problem.lower[1] || theta[1] === problem.upper[1]),
  })
  const stepNorm = (theta: Vector, gradient: Vector) => {
    const direction = scaled(gradient)
    const next = project(problem, [theta[0] + direction[0], theta[1] + direction[1]])
    return Math.hypot(next[0] - theta[0], next[1] - theta[1])
  }

  if (input.choices.length < minChoices) {
    const start = objective(problem, problem.prior)
    return {
      status: 'INSUFFICIENT_CHOICES',
      parameters: declared,
      declared,
      choiceCount: input.choices.length,
      minChoices,
      iterations: 0,
      converged: true,
      logLikelihood: start.logLikelihood,
      logPosterior: start.logPosterior,
      projectedGradientNorm: stepNorm(problem.prior, start.gradient),
      approximateStdErr: laplaceStdErr(problem, start.metric),
      atBound: atBound(problem.prior),
    }
  }

  const maxIterations = input.maxIterations ?? 200
  let theta = project(problem, problem.prior)
  let current = objective(problem, theta)
  let step = 1
  let iterations = 0
  let converged = false
  const trial = (direction: Vector, length: number) => {
    const candidate = project(problem, [
      theta[0] + length * direction[0],
      theta[1] + length * direction[1],
    ])
    const move: Vector = [candidate[0] - theta[0], candidate[1] - theta[1]]
    return {
      candidate,
      moveNorm: Math.hypot(move[0], move[1]),
      ascent: current.gradient[0] * move[0] + current.gradient[1] * move[1],
    }
  }
  while (iterations < maxIterations && !converged) {
    iterations += 1
    // Ascent along the BHHH metric; if a bound turns it into a non-ascent move, use the prior-scaled gradient.
    let attempt = trial(
      metricSolve(current.metric, current.gradient) ?? scaled(current.gradient),
      step
    )
    if (!(attempt.ascent > 0)) attempt = trial(scaled(current.gradient), step)
    if (attempt.moveNorm < 1e-12 || !(attempt.ascent > 0)) {
      converged = true
      break
    }
    const next = objective(problem, attempt.candidate)
    if (next.logPosterior >= current.logPosterior + 1e-4 * attempt.ascent) {
      const gain = next.logPosterior - current.logPosterior
      const fullStep = step >= 0.5
      theta = attempt.candidate
      current = next
      step = Math.min(step * 2, 1)
      converged =
        fullStep && (attempt.moveNorm < 1e-9 || gain < 1e-12 * (1 + Math.abs(current.logPosterior)))
    } else {
      step /= 2
      if (step < 1e-14) converged = true
    }
  }
  return {
    status: 'ESTIMATED',
    parameters: parametersOf(theta),
    declared,
    choiceCount: input.choices.length,
    minChoices,
    iterations,
    converged,
    logLikelihood: current.logLikelihood,
    logPosterior: current.logPosterior,
    projectedGradientNorm: stepNorm(theta, current.gradient),
    approximateStdErr: laplaceStdErr(problem, current.metric),
    atBound: atBound(theta),
  }
}
