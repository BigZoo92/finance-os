/**
 * Special functions behind the small-sample tests of the evaluation library:
 * Student-t (Diebold–Mariano with the Harvey–Leybourne–Newbold correction,
 * HAC t-statistics) and chi-square (Berkowitz likelihood-ratio tests) tails.
 *
 * - `logGamma`: Lanczos approximation (Lanczos, "A precision approximation of
 *   the gamma function", SIAM J. Numer. Anal. Ser. B 1, 1964) with the g = 7,
 *   n = 9 coefficients of P. Godfrey (2001); relative error ≈ 1e-15 for x > 0.
 * - `regularizedIncompleteBeta`: continued fraction of I_x(a, b) evaluated by
 *   the modified Lentz method (Lentz, Appl. Opt. 15(3), 1976; Thompson &
 *   Barnett, J. Comput. Phys. 64(2), 1986), as in Press, Teukolsky, Vetterling
 *   & Flannery, "Numerical Recipes", 3rd ed., 2007, §6.4.
 * - Regularized incomplete gamma P(a, x) / Q(a, x): series for x < a + 1,
 *   Legendre continued fraction otherwise (ibid. §6.2), so each tail is
 *   computed directly instead of as 1 − (the other).
 *
 * Arguments are validated (`RangeError`); the functions are pure.
 */
import { assertPositive } from './internal'

const LANCZOS_G = 7
const LANCZOS_COEFFICIENTS = [
  0.999_999_999_999_809_9, 676.520_368_121_885_1, -1259.139_216_722_402_8, 771.323_428_777_653_1,
  -176.615_029_162_140_6, 12.507_343_278_686_905, -0.138_571_095_265_720_12,
  9.984_369_578_019_572e-6, 1.505_632_735_149_311_6e-7,
]
const HALF_LOG_TWO_PI = 0.5 * Math.log(2 * Math.PI)

/** Continued fractions stop when a step changes the value by less than this. */
const EPSILON = 1e-16
/** Guard of the Lentz method against division by zero. */
const TINY = 1e-300
/** Iterations scale like √max(a, b); 100 000 covers degrees of freedom far beyond 1e8. */
const MAX_ITERATIONS = 100_000

/** ln Γ(x) for x > 0. */
export const logGamma = (x: number): number => {
  assertPositive(x, 'x')
  if (x < 0.5) {
    // Reflection Γ(x)Γ(1 − x) = π / sin(πx) keeps the series in its accurate range.
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x)
  }
  const shifted = x - 1
  let series = LANCZOS_COEFFICIENTS[0] ?? 1
  for (let index = 1; index < LANCZOS_COEFFICIENTS.length; index += 1) {
    series += (LANCZOS_COEFFICIENTS[index] ?? 0) / (shifted + index)
  }
  const t = shifted + LANCZOS_G + 0.5
  return HALF_LOG_TWO_PI + (shifted + 0.5) * Math.log(t) - t + Math.log(series)
}

const notConverged = (name: string): never => {
  // Unreachable for validated finite arguments; kept so a numerical defect is loud.
  throw new RangeError(`${name} did not converge.`)
}

/** Continued fraction of I_x(a, b) (Numerical Recipes §6.4, `betacf`), for x < (a + 1)/(a + b + 2). */
const betaContinuedFraction = (a: number, b: number, x: number): number => {
  const sum = a + b
  const aPlusOne = a + 1
  const aMinusOne = a - 1
  let c = 1
  let d = 1 - (sum * x) / aPlusOne
  if (Math.abs(d) < TINY) {
    d = TINY
  }
  d = 1 / d
  let fraction = d
  for (let m = 1; m <= MAX_ITERATIONS; m += 1) {
    const twoM = 2 * m
    // Even step: d_{2m} = m(b − m)x / ((a + 2m − 1)(a + 2m)).
    let numerator = (m * (b - m) * x) / ((aMinusOne + twoM) * (a + twoM))
    d = 1 + numerator * d
    d = Math.abs(d) < TINY ? TINY : d
    c = 1 + numerator / c
    c = Math.abs(c) < TINY ? TINY : c
    d = 1 / d
    fraction *= d * c
    // Odd step: d_{2m+1} = −(a + m)(a + b + m)x / ((a + 2m)(a + 2m + 1)).
    numerator = (-(a + m) * (sum + m) * x) / ((a + twoM) * (aPlusOne + twoM))
    d = 1 + numerator * d
    d = Math.abs(d) < TINY ? TINY : d
    c = 1 + numerator / c
    c = Math.abs(c) < TINY ? TINY : c
    d = 1 / d
    const step = d * c
    fraction *= step
    if (Math.abs(step - 1) < EPSILON) {
      return fraction
    }
  }
  return notConverged('The incomplete beta continued fraction')
}

/**
 * Regularized incomplete beta function
 *
 *   I_x(a, b) = (1/B(a, b)) ∫₀ˣ t^(a−1) (1 − t)^(b−1) dt,   0 ≤ x ≤ 1,  a, b > 0,
 *
 * through its continued fraction, applied to I_x(a, b) when
 * x < (a + 1)/(a + b + 2) and to 1 − I_{1−x}(b, a) otherwise, where it
 * converges fast (Numerical Recipes §6.4).
 */
export const regularizedIncompleteBeta = (x: number, a: number, b: number): number => {
  if (!(x >= 0 && x <= 1)) {
    throw new RangeError(`x must lie in [0, 1] (received ${String(x)}).`)
  }
  assertPositive(a, 'a')
  assertPositive(b, 'b')
  if (x === 0 || x === 1) {
    return x
  }
  const logFront =
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x)
  if (x < (a + 1) / (a + b + 2)) {
    return (Math.exp(logFront) * betaContinuedFraction(a, b, x)) / a
  }
  return 1 - (Math.exp(logFront) * betaContinuedFraction(b, a, 1 - x)) / b
}

const assertDegreesOfFreedom = (degreesOfFreedom: number) => {
  assertPositive(degreesOfFreedom, 'degreesOfFreedom')
}

/**
 * Student-t cumulative distribution function F_ν(t) for ν > 0 degrees of
 * freedom (ν need not be an integer), through
 *
 *   P(|T| ≥ |t|) = I_{ν/(ν + t²)}(ν/2, ½)        (Abramowitz & Stegun 26.7.1, 26.5.27)
 *
 * evaluated as I_{t²/(ν + t²)}(½, ν/2) = P(|T| < |t|) when t² < ν, so both
 * arguments are formed without cancellation. Upper tails follow by symmetry,
 * P(T > t) = F_ν(−t), with full relative precision.
 */
export const studentTCdf = (t: number, degreesOfFreedom: number): number => {
  assertDegreesOfFreedom(degreesOfFreedom)
  if (Number.isNaN(t)) {
    throw new RangeError('t must not be NaN.')
  }
  if (t === Number.POSITIVE_INFINITY) {
    return 1
  }
  if (t === Number.NEGATIVE_INFINITY) {
    return 0
  }
  const squared = t * t
  const denominator = degreesOfFreedom + squared
  if (squared < degreesOfFreedom) {
    const central = regularizedIncompleteBeta(squared / denominator, 0.5, degreesOfFreedom / 2)
    return t >= 0 ? 0.5 + central / 2 : 0.5 - central / 2
  }
  const tails = regularizedIncompleteBeta(degreesOfFreedom / denominator, degreesOfFreedom / 2, 0.5)
  return t >= 0 ? 1 - tails / 2 : tails / 2
}

/** Series of P(a, x) for x < a + 1 (Numerical Recipes §6.2, `gser`). */
const lowerGammaSeries = (a: number, x: number, logFront: number): number => {
  let denominator = a
  let term = 1 / a
  let sum = term
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
    denominator += 1
    term *= x / denominator
    sum += term
    if (Math.abs(term) < Math.abs(sum) * EPSILON) {
      return sum * Math.exp(logFront)
    }
  }
  return notConverged('The incomplete gamma series')
}

/** Legendre continued fraction of Q(a, x) for x ≥ a + 1 (Numerical Recipes §6.2, `gcf`). */
const upperGammaContinuedFraction = (a: number, x: number, logFront: number): number => {
  let b = x + 1 - a
  let c = 1 / TINY
  let d = 1 / b
  let fraction = d
  for (let index = 1; index <= MAX_ITERATIONS; index += 1) {
    const numerator = -index * (index - a)
    b += 2
    d = numerator * d + b
    d = Math.abs(d) < TINY ? TINY : d
    c = b + numerator / c
    c = Math.abs(c) < TINY ? TINY : c
    d = 1 / d
    const step = d * c
    fraction *= step
    if (Math.abs(step - 1) < EPSILON) {
      return Math.exp(logFront) * fraction
    }
  }
  return notConverged('The incomplete gamma continued fraction')
}

/** [P(a, x), Q(a, x)], the regularized lower and upper incomplete gamma functions, a > 0, x ≥ 0. */
const regularizedGamma = (a: number, x: number): readonly [number, number] => {
  if (x === 0) {
    return [0, 1]
  }
  if (x === Number.POSITIVE_INFINITY) {
    return [1, 0]
  }
  const logFront = -x + a * Math.log(x) - logGamma(a)
  if (x < a + 1) {
    const lower = lowerGammaSeries(a, x, logFront)
    return [lower, 1 - lower]
  }
  const upper = upperGammaContinuedFraction(a, x, logFront)
  return [1 - upper, upper]
}

const assertChiSquareArguments = (x: number, degreesOfFreedom: number) => {
  assertDegreesOfFreedom(degreesOfFreedom)
  if (!(x >= 0)) {
    throw new RangeError(`x must be >= 0 (received ${String(x)}).`)
  }
}

/** Chi-square CDF with k > 0 degrees of freedom: P(χ²_k ≤ x) = P(k/2, x/2). */
export const chiSquareCdf = (x: number, degreesOfFreedom: number): number => {
  assertChiSquareArguments(x, degreesOfFreedom)
  return regularizedGamma(degreesOfFreedom / 2, x / 2)[0]
}

/**
 * Chi-square upper tail P(χ²_k > x) = Q(k/2, x/2), computed directly so
 * small p-values keep their relative precision.
 */
export const chiSquareSurvival = (x: number, degreesOfFreedom: number): number => {
  assertChiSquareArguments(x, degreesOfFreedom)
  return regularizedGamma(degreesOfFreedom / 2, x / 2)[1]
}
