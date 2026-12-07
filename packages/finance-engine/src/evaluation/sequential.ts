/**
 * Anytime-valid sequential comparison of forecasters, and drift detection
 * (ledger EV-18 to EV-22; study 06 §12–13).
 *
 * A round t is one resolution date. It yields a paired score difference
 *
 *   d_t = S(champion_t, y_t) − S(challenger_t, y_t)
 *
 * for a negatively oriented proper score S (Brier, CRPS, QLIKE …), so d_t > 0
 * when the challenger scored better. Comparing forecasters through e-values on
 * such differences follows Henzi & Ziegel, "Valid sequential inference on
 * probability forecast performance", Biometrika 109(3), 2022, and Choe &
 * Ramdas, "Comparing sequential forecasters", Operations Research, 2024
 * (arXiv:2110.00115). Prefer non-overlapping horizons: with lag-h outcomes,
 * consecutive differences are dependent and a round must wait for its
 * resolution (ledger EV-19).
 */
import {
  assertFinite,
  assertNonEmpty,
  assertNonNegative,
  assertOpenUnitInterval,
  assertPositive,
  assertSameLength,
  valueAt,
} from './internal'

/**
 * Default mixture grid: bets of 2^-1 … 2^-8 times the maximal bet 1/c. For
 * small edges (growth g(λ) ≈ λμ − λ²σ²/2) a ratio-2 grid always holds a bet
 * with at least 8/9 of the Kelly-optimal growth rate inside its range; the
 * uniform mixture costs at most ln 8 ≈ 2.1 nats of evidence against the best
 * bet in hindsight. Bets below 2^-8 only pay off for edges that would need
 * tens of thousands of rounds to detect.
 */
export const DEFAULT_BET_FRACTIONS: readonly number[] = [
  1 / 2,
  1 / 4,
  1 / 8,
  1 / 16,
  1 / 32,
  1 / 64,
  1 / 128,
  1 / 256,
]

export type EProcessOptions = {
  /** c > 0 such that every score difference satisfies |d_t| ≤ c (c = 1 for Brier differences). */
  readonly bound: number
  /** Bets as fractions f_j ∈ (0, 1) of the maximal bet 1/c; one fraction is a fixed-bet e-process. */
  readonly betFractions?: readonly number[]
  /** Non-negative prior weights of the bets (normalised internally); uniform by default. */
  readonly weights?: readonly number[]
}

export type EProcess = {
  /** Consumes the next paired score difference d_t ∈ [−c, c] and returns the updated e-value. */
  readonly update: (difference: number) => number
  /**
   * Current wealth K_t, an e-value at any stopping time (1 before the first
   * round; may overflow to Infinity, see `logValue`).
   */
  readonly value: number
  /** ln K_t, always finite. */
  readonly logValue: number
  /** Running maximum sup_{s ≤ t} K_s. */
  readonly maxValue: number
  /** Number of rounds consumed. */
  readonly rounds: number
  /**
   * True once K_s ≥ 1/α at some round s ≤ t. Sticky by design: Ville's
   * inequality bounds the probability that the running maximum ever reaches
   * 1/α, so a rejection stands even if the wealth later falls back.
   */
  readonly rejectsAt: (alpha: number) => boolean
}

/**
 * Betting e-process against H0: E[d_t | F_{t−1}] ≤ 0 for every t (the
 * challenger is not better), for differences bounded by |d_t| ≤ c.
 *
 * For a fixed bet λ_j = f_j / c with f_j ∈ (0, 1), the wealth
 *
 *   K_t(λ_j) = Π_{s ≤ t} (1 + λ_j d_s)
 *
 * stays positive (1 + λ_j d_s ≥ 1 − f_j > 0) and is a supermartingale under H0,
 * since E[1 + λ_j d_t | F_{t−1}] = 1 + λ_j E[d_t | F_{t−1}] ≤ 1. So is the
 * mixture K_t = Σ_j w_j K_t(λ_j) with Σ_j w_j = 1 ("testing by betting":
 * Shafer, JRSS-A 184(2), 2021; Waudby-Smith & Ramdas, "Estimating means of
 * bounded random variables by betting", JRSS-B 86(1), 2024). Ville's inequality
 * (1939) then gives P_H0(∃t: K_t ≥ 1/α) ≤ α: rejecting the first time K_t ≥ 1/α
 * is valid under continuous monitoring and optional stopping (Ramdas,
 * Grünwald, Vovk & Shafer, Stat. Sci. 38(4), 2023), unlike a fixed-n test
 * peeked at repeatedly (ledger EV-20, EV-22).
 *
 * Under an alternative with i.i.d. differences, ln K_t(λ) grows at the rate
 * g(λ) = E[ln(1 + λd)]. A single Kelly-optimal bet reaches 1/α after about
 * ln(1/α)/g* rounds (Wald's approximation), which for hit/miss outcomes is
 * ln(1/α)/KL(p1‖p0) (see `expectedEProcessRounds`). Since K_t ≥ w_j K_t(λ_j),
 * the mixture needs at most about min_j (ln(1/α) + ln(1/w_j)) / g(λ_j) rounds,
 * and fewer in practice because neighbouring bets add up (for the 55 % canary:
 * 1.4× the single-bet delay, against 1.8× for this bound).
 *
 * To test the opposite direction ("the challenger is worse", the study's
 * rejection rule), run a second e-process on −d_t.
 */
export const createEProcess = ({
  bound,
  betFractions = DEFAULT_BET_FRACTIONS,
  weights,
}: EProcessOptions): EProcess => {
  assertPositive(bound, 'bound')
  assertNonEmpty(betFractions, 'betFractions')
  if (weights !== undefined) {
    assertSameLength(betFractions, weights, 'betFractions and weights')
  }
  let totalWeight = 0
  const components = betFractions.map((fraction, index) => {
    assertOpenUnitInterval(fraction, 'bet fraction')
    const weight = weights === undefined ? 1 : valueAt(weights, index)
    assertNonNegative(weight, 'weight')
    totalWeight += weight
    return { bet: fraction / bound, logWeight: Math.log(weight), logWealth: 0 }
  })
  if (!(totalWeight > 0)) {
    throw new RangeError('At least one mixture weight must be positive.')
  }
  const logTotalWeight = Math.log(totalWeight)

  let logValue = 0
  let maxLogValue = 0
  let rounds = 0

  const update = (difference: number): number => {
    assertFinite(difference, 'difference')
    if (Math.abs(difference) > bound) {
      throw new RangeError(
        `difference must lie in [-${bound}, ${bound}] (received ${String(difference)}).`
      )
    }
    // Log-sum-exp over the components keeps long runs free of overflow.
    let largest = Number.NEGATIVE_INFINITY
    for (const component of components) {
      component.logWealth += Math.log1p(component.bet * difference)
      largest = Math.max(largest, component.logWeight + component.logWealth)
    }
    let scaledTotal = 0
    for (const component of components) {
      scaledTotal += Math.exp(component.logWeight + component.logWealth - largest)
    }
    logValue = largest + Math.log(scaledTotal) - logTotalWeight
    maxLogValue = Math.max(maxLogValue, logValue)
    rounds += 1
    return Math.exp(logValue)
  }

  return {
    update,
    get value() {
      return Math.exp(logValue)
    },
    get logValue() {
      return logValue
    },
    get maxValue() {
      return Math.exp(maxLogValue)
    },
    get rounds() {
      return rounds
    },
    rejectsAt: (alpha: number) => {
      assertOpenUnitInterval(alpha, 'alpha')
      return maxLogValue >= -Math.log(alpha)
    },
  }
}

export type PredictableBettingOptions = {
  /** Level α the process is tuned for (its threshold is 1/α); part of the pre-registration. */
  readonly alpha: number
  /** Planned number of rounds n: bets are sized to reach 1/α around n rounds. */
  readonly plannedRounds: number
  /** f ∈ (0, 1): no bet exceeds f times the largest admissible bet 1/ℓ_t. */
  readonly maxBetFraction: number
  /** σ₀ > 0, prior standard deviation of the observations (weight: one round). */
  readonly priorStandardDeviation: number
}

export type PredictableBettingEProcess = {
  /**
   * Consumes the next observation x_t together with its loss bound ℓ_t ≥ 0,
   * which must have been known before x_t was (x_t ≥ −ℓ_t surely); returns
   * the updated e-value. Throws when x_t < −ℓ_t.
   */
  readonly update: (observation: number, lossBound: number) => number
  readonly value: number
  readonly logValue: number
  readonly maxValue: number
  readonly rounds: number
  /** True once K_s ≥ 1/α at some round s ≤ t (sticky, Ville). */
  readonly rejectsAt: (alpha: number) => boolean
}

/**
 * Betting e-process against H0: E[x_t | F_{t−1}] ≤ 0 for every t, when each
 * observation has a PREDICTABLE lower bound: x_t ≥ −ℓ_t with ℓ_t known
 * before x_t (for a score difference, the largest score loss the model could
 * possibly suffer against the benchmark, computed from both forecasts at
 * issue). Only the lower bound matters for a bet on "x > 0": with
 * 0 ≤ λ_t < 1/ℓ_t the wealth K_t = Π_{s ≤ t}(1 + λ_s x_s) stays positive, and
 * E[1 + λ_t x_t | F_{t−1}] ≤ 1 under H0 for any predictable λ_t, so K is a
 * test supermartingale and Ville's inequality bounds P_H0(∃t: K_t ≥ 1/α) by
 * α — for any distribution of x_t (heavy tails, skew, volatility clustering,
 * cross-sectional averages), under continuous monitoring and optional
 * stopping.
 *
 * Bets: the predictable plug-in of Waudby-Smith & Ramdas ("Estimating means
 * of bounded random variables by betting", JRSS-B 86(1), 2024, §3), tuned to
 * a planned horizon n,
 *
 *   λ_t = min( f/ℓ_t , √(2 ln(1/α) / (σ̂²_{t−1} · n)) ),
 *   σ̂²_{t−1} = (σ₀² + Σ_{s<t} (x_s − x̄_{s−1})²) / t,
 *
 * x̄_{s−1} the mean of x_1 … x_{s−1} (0 before any). A symmetric global bound
 * c (as in `createEProcess`) caps every bet at 1/c even when the forecasts
 * cannot differ by more than a small fraction of c; a predictable,
 * loss-side bound lets the bet reach the size the observed spread calls for.
 */
export const createPredictableBettingEProcess = ({
  alpha,
  plannedRounds,
  maxBetFraction,
  priorStandardDeviation,
}: PredictableBettingOptions): PredictableBettingEProcess => {
  assertOpenUnitInterval(alpha, 'alpha')
  if (!(Number.isSafeInteger(plannedRounds) && plannedRounds >= 1)) {
    throw new RangeError(
      `plannedRounds must be a positive integer (received ${String(plannedRounds)}).`
    )
  }
  assertOpenUnitInterval(maxBetFraction, 'maxBetFraction')
  assertPositive(priorStandardDeviation, 'priorStandardDeviation')
  const rate = (2 * Math.log(1 / alpha)) / plannedRounds
  let squaredDeviations = priorStandardDeviation * priorStandardDeviation
  let total = 0
  let rounds = 0
  let logValue = 0
  let maxLogValue = 0

  const update = (observation: number, lossBound: number): number => {
    assertFinite(observation, 'observation')
    assertNonNegative(lossBound, 'lossBound')
    if (observation < -lossBound) {
      throw new RangeError(
        `observation ${String(observation)} is below its predictable bound −${String(lossBound)}.`
      )
    }
    const variance = squaredDeviations / (rounds + 1)
    const plugIn = Math.sqrt(rate / variance)
    const bet = lossBound > 0 ? Math.min(maxBetFraction / lossBound, plugIn) : plugIn
    logValue += Math.log1p(bet * observation)
    maxLogValue = Math.max(maxLogValue, logValue)
    const previousMean = rounds === 0 ? 0 : total / rounds
    squaredDeviations += (observation - previousMean) ** 2
    total += observation
    rounds += 1
    return Math.exp(logValue)
  }

  return {
    update,
    get value() {
      return Math.exp(logValue)
    },
    get logValue() {
      return logValue
    },
    get maxValue() {
      return Math.exp(maxLogValue)
    },
    get rounds() {
      return rounds
    },
    rejectsAt: (level: number) => {
      assertOpenUnitInterval(level, 'alpha')
      return maxLogValue >= -Math.log(level)
    },
  }
}

/**
 * Promotion threshold when K challengers are monitored simultaneously, each
 * by its own e-process: reject challenger k once its e-value reaches K/α.
 * Ville's inequality and a union bound keep the probability of ever promoting
 * any true-null challenger ≤ α (family-wise error; Vovk & Wang, "E-values:
 * calibration, combination and applications", Ann. Stat. 49(3), 2021). K = 1
 * gives 1/α (α = 0.05 ⇒ 20, the study's promotion threshold).
 */
export const eValueThreshold = ({
  alpha,
  challengers = 1,
}: {
  readonly alpha: number
  readonly challengers?: number
}): number => {
  assertOpenUnitInterval(alpha, 'alpha')
  if (!(Number.isSafeInteger(challengers) && challengers >= 1)) {
    throw new RangeError(
      `challengers must be a positive integer (received ${String(challengers)}).`
    )
  }
  return challengers / alpha
}

/**
 * e-BH procedure (Wang & Ramdas, "False discovery rate control with
 * e-values", JRSS-B 84(3), 2022). With K e-values sorted decreasingly
 * e_(1) ≥ … ≥ e_(K), reject the k* hypotheses with the largest e-values, where
 *
 *   k* = max{ k : e_(k) ≥ K / (α·k) }   (none when the set is empty).
 *
 * Controls the false discovery rate at α under arbitrary dependence between
 * the e-values. Pass each e-process's current `value` at one common stopping
 * time (a stopped supermartingale is an e-value), never `maxValue`: the
 * running maximum is not an e-value. Returns the input indexes of the rejected
 * hypotheses, sorted.
 */
export const eBenjaminiHochberg = ({
  eValues,
  alpha,
}: {
  readonly eValues: readonly number[]
  readonly alpha: number
}): number[] => {
  assertOpenUnitInterval(alpha, 'alpha')
  const count = eValues.length
  const ranked = eValues
    .map((value, index) => {
      if (!(value >= 0)) {
        throw new RangeError(`e-values must be >= 0 (received ${String(value)}).`)
      }
      return { value, index }
    })
    .sort((left, right) => right.value - left.value)
  let rejections = 0
  for (const [rank, entry] of ranked.entries()) {
    if (entry.value >= count / (alpha * (rank + 1))) {
      rejections = rank + 1
    }
  }
  return ranked
    .slice(0, rejections)
    .map(entry => entry.index)
    .sort((left, right) => left - right)
}

export type CusumOptions = {
  /** μ₀, the in-control mean of the monitored series (estimated on a reference window). */
  readonly inControlMean?: number
  /** σ₀ > 0, the in-control standard deviation of the monitored series. */
  readonly inControlStandardDeviation?: number
  /** k ≥ 0 in σ units: half the standardised shift to detect (0.5 targets a 1σ shift). */
  readonly referenceValue?: number
  /** h > 0 in σ units: the decision interval. */
  readonly decisionInterval?: number
}

export type CusumDetector = {
  /** Consumes the next observation x_t and returns whether the detector has alarmed. */
  readonly update: (value: number) => boolean
  /** Current CUSUM statistic C_t. */
  readonly statistic: number
  /** True from the first round where C_t > h onwards. */
  readonly alarm: boolean
  /** 1-based round of the first alarm, or null. */
  readonly alarmRound: number | null
  readonly rounds: number
}

/**
 * One-sided upper CUSUM (Page, "Continuous inspection schemes", Biometrika
 * 41(1–2), 1954) on standardised score differences, to detect a degradation of
 * the champion (ledger EV-25; study 06 §12 rollback rule). Feed x_t oriented so
 * that an increase means degradation, for example
 * x_t = S(champion_t, y_t) − S(reference_t, y_t) for a negatively oriented
 * score, or a per-round MCB contribution. With z_t = (x_t − μ₀)/σ₀:
 *
 *   C_0 = 0,   C_t = max(0, C_{t−1} + z_t − k),   alarm at the first t with C_t > h.
 *
 * With k = 0.5 and h = 5 (the defaults) the in-control average run length is
 * about 930 rounds and a 1σ upward shift is flagged after about 10 rounds (see
 * `cusumAverageRunLength`). This is a change detector with a false-alarm rate
 * per unit of time, not a test with a type I error guarantee: an alarm
 * triggers a rollback review; promotion decisions stay with the e-process.
 */
export const createCusum = ({
  inControlMean = 0,
  inControlStandardDeviation = 1,
  referenceValue = 0.5,
  decisionInterval = 5,
}: CusumOptions = {}): CusumDetector => {
  assertFinite(inControlMean, 'inControlMean')
  assertPositive(inControlStandardDeviation, 'inControlStandardDeviation')
  assertNonNegative(referenceValue, 'referenceValue')
  assertPositive(decisionInterval, 'decisionInterval')

  let statistic = 0
  let rounds = 0
  let alarmRound: number | null = null

  const update = (value: number): boolean => {
    assertFinite(value, 'value')
    rounds += 1
    const standardized = (value - inControlMean) / inControlStandardDeviation
    statistic = Math.max(0, statistic + standardized - referenceValue)
    if (alarmRound === null && statistic > decisionInterval) {
      alarmRound = rounds
    }
    return alarmRound !== null
  }

  return {
    update,
    get statistic() {
      return statistic
    },
    get alarm() {
      return alarmRound !== null
    },
    get alarmRound() {
      return alarmRound
    },
    get rounds() {
      return rounds
    },
  }
}

/**
 * Siegmund's approximation (Siegmund, "Sequential Analysis", 1985) of the
 * average run length of the one-sided upper CUSUM when the standardised mean
 * of the monitored series is `shift` (0 = in control):
 *
 *   ARL ≈ (exp(−2Δb) + 2Δb − 1) / (2Δ²),   Δ = shift − k,   b = h + 1.166
 *   ARL ≈ b²  when Δ = 0.
 *
 * For k = 0.5 and h = 5 it gives ≈ 938.2 rounds in control and ≈ 10.34 rounds
 * for a 1σ shift (Montgomery, "Introduction to Statistical Quality Control",
 * §9.1). Use it to choose h for a tolerable false-alarm frequency.
 */
export const cusumAverageRunLength = ({
  shift,
  referenceValue = 0.5,
  decisionInterval = 5,
}: {
  readonly shift: number
  readonly referenceValue?: number
  readonly decisionInterval?: number
}): number => {
  assertFinite(shift, 'shift')
  assertNonNegative(referenceValue, 'referenceValue')
  assertPositive(decisionInterval, 'decisionInterval')
  const delta = shift - referenceValue
  const b = decisionInterval + 1.166
  if (delta === 0) {
    return b * b
  }
  // exp(−2Δb) + 2Δb − 1 = expm1(x) − x with x = −2Δb, without cancellation.
  const x = -2 * delta * b
  return (Math.expm1(x) - x) / (2 * delta * delta)
}
