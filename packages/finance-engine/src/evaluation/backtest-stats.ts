/**
 * Backtest and track-record statistics (ledger EV-01 to EV-03, EV-13; study 06
 * §2, §8, §16): Probabilistic and Deflated Sharpe Ratios, Minimum Track Record
 * Length, and the power arithmetic behind "how long until we can tell?".
 *
 * Sharpe ratios here are per period (not annualised): mean excess return over
 * its standard deviation at the sampling frequency of the returns. Annualise
 * only for display; an annual SR of S on monthly data is S/√12 per period.
 */
import {
  assertFinite,
  assertNonNegative,
  assertOpenUnitInterval,
  assertPositiveInteger,
  assertProbability,
} from './internal'
import { normalCdf, normalQuantile } from './normal'

const EULER_MASCHERONI = 0.577_215_664_901_532_9

export type SharpeStatistics = {
  /** Per-period Sharpe ratio: mean / sample standard deviation (n − 1). */
  readonly sharpe: number
  /** γ̂3 = m3 / m2^(3/2) (moment estimator). */
  readonly skewness: number
  /** γ̂4 = m4 / m2² (moment estimator, not excess: 3 for normal returns). */
  readonly kurtosis: number
  readonly observations: number
}

/**
 * Per-period Sharpe ratio, skewness and kurtosis of a series of excess
 * returns, with the conventions of Bailey & López de Prado's published code
 * (sample standard deviation for the SR, moment estimators for γ3 and γ4).
 * Returns null for fewer than two returns or a (numerically) constant series,
 * where the Sharpe ratio is undefined.
 */
export const sharpeRatioStatistics = (returns: readonly number[]): SharpeStatistics | null => {
  const count = returns.length
  if (count < 2) {
    return null
  }
  let total = 0
  let scale = 0
  for (const value of returns) {
    assertFinite(value, 'return')
    total += value
    scale = Math.max(scale, Math.abs(value))
  }
  const average = total / count
  let m2 = 0
  let m3 = 0
  let m4 = 0
  for (const value of returns) {
    const deviation = value - average
    const squared = deviation * deviation
    m2 += squared
    m3 += squared * deviation
    m4 += squared * squared
  }
  m2 /= count
  m3 /= count
  m4 /= count
  // Rounding leaves ~1e-17 deviations in a constant series; treat them as zero.
  if (!(Math.sqrt(m2) > 1e-12 * scale)) {
    return null
  }
  const sampleStandardDeviation = Math.sqrt((m2 * count) / (count - 1))
  return {
    sharpe: average / sampleStandardDeviation,
    skewness: m3 / m2 ** 1.5,
    kurtosis: m4 / (m2 * m2),
    observations: count,
  }
}

/** 1 − γ3·SR + (γ4 − 1)/4·SR², the non-normality factor of Var(SR̂) (Mertens 2002). */
const sharpeVarianceFactor = (sharpe: number, skewness: number, kurtosis: number) =>
  1 - skewness * sharpe + ((kurtosis - 1) / 4) * sharpe * sharpe

const assertMoments = (sharpe: number, skewness: number, kurtosis: number) => {
  assertFinite(sharpe, 'sharpe')
  assertFinite(skewness, 'skewness')
  assertFinite(kurtosis, 'kurtosis')
}

/**
 * Probabilistic Sharpe Ratio (Bailey & López de Prado, "The Sharpe Ratio
 * Efficient Frontier", J. Risk 15(2), 2012): the probability that the true
 * Sharpe ratio exceeds the benchmark SR*, given the estimate SR̂ from n
 * observations with skewness γ3 and kurtosis γ4:
 *
 *   PSR(SR*) = Φ( (SR̂ − SR*)·√(n − 1) / √(1 − γ3·SR̂ + (γ4 − 1)/4·SR̂²) )
 *
 * (asymptotic variance of SR̂ under i.i.d. non-normal returns: Lo, FAJ 58(4),
 * 2002; Mertens 2002). Returns null when the non-normality factor is not
 * positive (moments inconsistent with the Sharpe ratio). `observations` is
 * normally an integer; any value > 1 is accepted.
 */
export const probabilisticSharpeRatio = ({
  sharpe,
  observations,
  benchmarkSharpe = 0,
  skewness = 0,
  kurtosis = 3,
}: {
  readonly sharpe: number
  readonly observations: number
  readonly benchmarkSharpe?: number
  readonly skewness?: number
  readonly kurtosis?: number
}): number | null => {
  assertMoments(sharpe, skewness, kurtosis)
  assertFinite(benchmarkSharpe, 'benchmarkSharpe')
  if (!(Number.isFinite(observations) && observations > 1)) {
    throw new RangeError(`observations must be > 1 (received ${String(observations)}).`)
  }
  const factor = sharpeVarianceFactor(sharpe, skewness, kurtosis)
  if (!(factor > 0)) {
    return null
  }
  return normalCdf(((sharpe - benchmarkSharpe) * Math.sqrt(observations - 1)) / Math.sqrt(factor))
}

/**
 * Expected maximum Sharpe ratio among N independent trials whose estimated
 * Sharpe ratios have variance V and true value 0 (Bailey & López de Prado,
 * "The Deflated Sharpe Ratio", J. Portfolio Management 40(5), 2014; Bailey,
 * Borwein, López de Prado & Zhu, Notices AMS 61(5), 2014):
 *
 *   SR*₀ = √V · ( (1 − γ)·Φ⁻¹(1 − 1/N) + γ·Φ⁻¹(1 − 1/(N·e)) ),   γ ≈ 0.5772 (Euler–Mascheroni)
 *
 * With V = 1 this approximates E[max of N standard normals]: 1.5746 / 2.5306 /
 * 3.2551 for N = 10 / 100 / 1000 (ledger EV-02 rounds them to 1.58 / 2.53 /
 * 3.26). N = 1 returns 0 (no selection).
 * `sharpeVariance` must be in the same per-period units as the Sharpe ratio.
 */
export const expectedMaxSharpe = ({
  trials,
  sharpeVariance,
}: {
  readonly trials: number
  readonly sharpeVariance: number
}): number => {
  assertPositiveInteger(trials, 'trials')
  assertNonNegative(sharpeVariance, 'sharpeVariance')
  if (trials === 1) {
    return 0
  }
  return (
    Math.sqrt(sharpeVariance) *
    ((1 - EULER_MASCHERONI) * normalQuantile(1 - 1 / trials) +
      EULER_MASCHERONI * normalQuantile(1 - 1 / (trials * Math.E)))
  )
}

/**
 * Deflated Sharpe Ratio (Bailey & López de Prado 2014): the PSR of the
 * selected strategy against the expected maximum Sharpe ratio of the N trials
 * that were run to find it, DSR = PSR(SR*₀). N comes from the trial registry
 * (study 06 §2); the study requires DSR ≥ 0.95 before any edge claim.
 *
 * Published example (ibid., numerical example): N = 100, V = ½ annualised
 * (½/250 daily), T = 1250 daily returns, γ3 = −3, γ4 = 10, annualised SR 2.5
 * (2.5/√250 daily) give SR*₀ ≈ 0.1132 and DSR ≈ 0.9004.
 */
export const deflatedSharpeRatio = ({
  sharpe,
  observations,
  trials,
  sharpeVariance,
  skewness = 0,
  kurtosis = 3,
}: {
  readonly sharpe: number
  readonly observations: number
  readonly trials: number
  readonly sharpeVariance: number
  readonly skewness?: number
  readonly kurtosis?: number
}): number | null =>
  probabilisticSharpeRatio({
    sharpe,
    observations,
    skewness,
    kurtosis,
    benchmarkSharpe: expectedMaxSharpe({ trials, sharpeVariance }),
  })

/**
 * Minimum Track Record Length (Bailey & López de Prado 2012): the number of
 * observations needed for PSR(SR*) to reach 1 − α given the observed SR̂:
 *
 *   MinTRL = 1 + (1 − γ3·SR̂ + (γ4 − 1)/4·SR̂²) · ( Φ⁻¹(1 − α) / (SR̂ − SR*) )²
 *
 * in periods of the returns' frequency (monthly SR 1/√12, normal returns,
 * α = 5 % ⇒ 34.8 months; ledger EV-03). +Infinity when SR̂ ≤ SR* (no track
 * record suffices); null when the non-normality factor is not positive. While
 * the track record is shorter, the edge status is "not demonstrated".
 */
export const minimumTrackRecordLength = ({
  sharpe,
  benchmarkSharpe = 0,
  skewness = 0,
  kurtosis = 3,
  alpha = 0.05,
}: {
  readonly sharpe: number
  readonly benchmarkSharpe?: number
  readonly skewness?: number
  readonly kurtosis?: number
  readonly alpha?: number
}): number | null => {
  assertMoments(sharpe, skewness, kurtosis)
  assertFinite(benchmarkSharpe, 'benchmarkSharpe')
  assertOpenUnitInterval(alpha, 'alpha')
  const factor = sharpeVarianceFactor(sharpe, skewness, kurtosis)
  if (!(factor > 0)) {
    return null
  }
  if (sharpe <= benchmarkSharpe) {
    return Number.POSITIVE_INFINITY
  }
  return 1 + factor * (normalQuantile(1 - alpha) / (sharpe - benchmarkSharpe)) ** 2
}

/**
 * Kullback–Leibler divergence KL(Bern(p) ‖ Bern(q)) in nats:
 * p·ln(p/q) + (1 − p)·ln((1 − p)/(1 − q)), with 0·ln 0 = 0.
 */
export const bernoulliKlDivergence = (p: number, q: number): number => {
  assertProbability(p, 'p')
  assertOpenUnitInterval(q, 'q')
  const occurred = p === 0 ? 0 : p * Math.log(p / q)
  const missed = p === 1 ? 0 : (1 - p) * Math.log((1 - p) / (1 - q))
  return occurred + missed
}

const assertHitRates = (p0: number, p1: number) => {
  assertOpenUnitInterval(p0, 'p0')
  assertOpenUnitInterval(p1, 'p1')
  if (!(p1 > p0)) {
    throw new RangeError('p1 must exceed p0.')
  }
}

/**
 * Number of independent binary forecasts a fixed-n one-sided test needs to
 * detect a hit rate p1 against the null p0 at level α with the given power
 * (normal approximation to the binomial; Chow, Shao & Wang, "Sample Size
 * Calculations in Clinical Research", 2008, one-sample proportion test):
 *
 *   n = ( (z_{1−α}·√(p0(1 − p0)) + z_{power}·√(p1(1 − p1))) / (p1 − p0) )²,  rounded up.
 *
 * p0 = 0.50, p1 = 0.55, α = 5 %, power 80 % ⇒ 617 (616.2 before rounding; the
 * study quotes 616, ledger EV-13). Count resolved forecasts, not decisions.
 */
export const requiredBinaryForecasts = ({
  p0,
  p1,
  alpha = 0.05,
  power = 0.8,
}: {
  readonly p0: number
  readonly p1: number
  readonly alpha?: number
  readonly power?: number
}): number => {
  assertHitRates(p0, p1)
  assertOpenUnitInterval(alpha, 'alpha')
  assertOpenUnitInterval(power, 'power')
  const numerator =
    normalQuantile(1 - alpha) * Math.sqrt(p0 * (1 - p0)) +
    normalQuantile(power) * Math.sqrt(p1 * (1 - p1))
  return Math.ceil((numerator / (p1 - p0)) ** 2)
}

/**
 * Expected number of rounds for an e-process with the optimal fixed bet to
 * reach 1/α when hits occur with probability p1 instead of the null p0:
 *
 *   E[τ] ≈ ln(1/α) / KL(p1 ‖ p0)
 *
 * The Kelly-optimal bet on d_t = hit_t − p0 is λ* = (p1 − p0)/(p0(1 − p0)),
 * whose wealth is the likelihood ratio of Bern(p1) to Bern(p0); its log grows
 * by KL(p1 ‖ p0) per round, and Wald's identity gives the expectation (Wald,
 * "Sequential Analysis", 1947; Kelly, Bell Syst. Tech. J. 35(4), 1956). The
 * overshoot above 1/α is ignored, so actual runs take slightly longer
 * (about +2 % for 0.55 vs 0.50). 0.55 vs 0.50 at α = 5 % ⇒ ≈ 598 rounds.
 */
export const expectedEProcessRounds = ({
  p0,
  p1,
  alpha = 0.05,
}: {
  readonly p0: number
  readonly p1: number
  readonly alpha?: number
}): number => {
  assertHitRates(p0, p1)
  assertOpenUnitInterval(alpha, 'alpha')
  return -Math.log(alpha) / bernoulliKlDivergence(p1, p0)
}
