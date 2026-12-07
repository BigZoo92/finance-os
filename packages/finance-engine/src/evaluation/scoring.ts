/**
 * Proper scoring rules for forecast evaluation (ledger FC-15 to FC-19).
 *
 * Every score is negatively oriented (lower is better, 0 is a perfect
 * forecast) and scores ONE forecast against ONE realised outcome. Compare
 * forecasters on the mean score over the same resolved cases, and feed the
 * per-round paired differences to the e-processes of `sequential.ts`.
 *
 * Only (strictly) proper scores are used: a forecaster minimises its expected
 * score by reporting its true belief (Gneiting & Raftery, "Strictly Proper
 * Scoring Rules, Prediction, and Estimation", JASA 102(477), 2007).
 */
import {
  assertBinaryOutcome,
  assertFinite,
  assertNonEmpty,
  assertNonNegative,
  assertOpenUnitInterval,
  assertPositive,
  assertProbability,
  assertSameLength,
  valueAt,
} from './internal'
import { normalCdf, normalPdf } from './normal'

/** Resolution of a binary event: 1 = occurred, 0 = did not occur. */
export type BinaryOutcome = 0 | 1

const INVERSE_SQRT_PI = 1 / Math.sqrt(Math.PI)

/**
 * Pinball (quantile) loss of a forecast `quantile` q at level τ = `level` for
 * the realised `outcome` y:
 *
 *   ρ_τ(y − q) = τ·(y − q)        if y ≥ q
 *              = (1 − τ)·(q − y)  if y < q
 *
 * Strictly consistent for the τ-quantile (Koenker & Bassett, Econometrica
 * 46(1), 1978; Gneiting, "Making and evaluating point forecasts", JASA
 * 106(494), 2011). With τ = 5 % it scores a VaR forecast (ledger FC-19). Some
 * authors call 2ρ_τ the quantile score; this function returns ρ_τ.
 */
export const pinballLoss = ({
  quantile,
  level,
  outcome,
}: {
  readonly quantile: number
  readonly level: number
  readonly outcome: number
}): number => {
  assertFinite(quantile, 'quantile')
  assertOpenUnitInterval(level, 'level')
  assertFinite(outcome, 'outcome')
  return outcome >= quantile ? level * (outcome - quantile) : (1 - level) * (quantile - outcome)
}

/**
 * CRPS approximated from K quantile forecasts q_k at levels τ_k, as twice the
 * average pinball loss:
 *
 *   CRPS(F, y) = 2 ∫₀¹ ρ_τ(y − F⁻¹(τ)) dτ  ≈  (2/K) Σ_k ρ_{τ_k}(y − q_k)
 *
 * The identity is the quantile decomposition of the CRPS (Laio & Tamea, HESS
 * 11, 2007; Gneiting & Ranjan, JBES 29(3), 2011). The approximation is an
 * equal-weight Riemann sum: use equally spaced levels symmetric around ½ (for
 * example midpoints τ_k = (k − ½)/K); the mass beyond the extreme levels is
 * ignored, so few levels under-penalise tail misses, and the sum converges to
 * the CRPS as K grows. The sum is itself a proper score of the quantile set
 * (closely related to the weighted interval score of Bracher et al., PLoS
 * Comput. Biol. 17(2), 2021). With a symmetric level set, a degenerate forecast
 * (all quantiles equal x) scores exactly |y − x|.
 *
 * `weighting: 'spacing'` weights each level by the probability mass it
 * stands for instead, w_k = (τ_{k+1} − τ_{k−1})/2 with τ_0 = −τ_1 and
 * τ_{K+1} = 2 − τ_K (the cell from the midpoint with the previous level to the
 * midpoint with the next, the outer cells extended to 0 and 1):
 *
 *   CRPS ≈ 2 Σ_k w_k ρ_{τ_k}(y − q_k),   Σ_k w_k = 1
 *
 * It equals the default for midpoint levels (k − ½)/K and stays close to the
 * CRPS for unequally spaced levels, where equal weights over-weight the
 * tails: for a calibrated normal forecast, the expected equal-weight score is
 * 11 % below the CRPS on `RETURN_QUANTILE_LEVELS` (23 levels) and 19 % below
 * on the 7 household-flow levels, against 0.2 % and 1.7 % with `spacing`
 * (both remain proper, so rankings are valid either way). The default stays
 * `equal` because pre-registered comparisons were fixed with it.
 */
export const crpsFromQuantiles = ({
  levels,
  quantiles,
  outcome,
  weighting = 'equal',
}: {
  readonly levels: readonly number[]
  readonly quantiles: readonly number[]
  readonly outcome: number
  readonly weighting?: 'equal' | 'spacing'
}): number => {
  assertNonEmpty(levels, 'levels')
  assertSameLength(levels, quantiles, 'levels and quantiles')
  if (weighting === 'equal') {
    let total = 0
    for (const [index, level] of levels.entries()) {
      total += pinballLoss({ quantile: valueAt(quantiles, index), level, outcome })
    }
    return (2 * total) / levels.length
  }
  let total = 0
  for (const [index, level] of levels.entries()) {
    if (index > 0 && !(level > valueAt(levels, index - 1))) {
      throw new RangeError('levels must be strictly increasing for spacing weights.')
    }
    const lowerEdge = index === 0 ? 0 : (valueAt(levels, index - 1) + level) / 2
    const upperEdge = index === levels.length - 1 ? 1 : (level + valueAt(levels, index + 1)) / 2
    total +=
      (upperEdge - lowerEdge) * pinballLoss({ quantile: valueAt(quantiles, index), level, outcome })
  }
  return 2 * total
}

/**
 * CRPS of an ensemble (sample) forecast x_1 … x_M, in the energy form of
 * Gneiting & Raftery (2007):
 *
 *   CRPS(F, y) = E|X − y| − ½·E|X − X'|
 *              = (1/M) Σ_i |x_i − y| − 1/(2M²) Σ_i Σ_j |x_i − x_j|
 *
 * which is the exact CRPS of the members' empirical distribution. The double
 * sum is computed in O(M log M) through Σ_i Σ_j |x_i − x_j| = 2 Σ_i (2i − M − 1)
 * x_(i) over the sorted members (i = 1 … M). `fair: true` divides the double sum
 * by 2M(M − 1) instead (Ferro, "Fair scores for ensemble forecasts", QJRMS
 * 140(683), 2014): an unbiased estimate of the CRPS of the distribution the
 * members were sampled from, required when ensembles of different sizes are
 * compared. A degenerate ensemble (all members equal x) scores |y − x| in the
 * default form.
 */
export const crpsFromEnsemble = ({
  members,
  outcome,
  fair = false,
}: {
  readonly members: readonly number[]
  readonly outcome: number
  readonly fair?: boolean
}): number => {
  assertNonEmpty(members, 'members')
  assertFinite(outcome, 'outcome')
  const size = members.length
  if (fair && size < 2) {
    throw new RangeError('The fair CRPS needs at least two ensemble members.')
  }
  let absoluteError = 0
  for (const member of members) {
    assertFinite(member, 'member')
    absoluteError += Math.abs(member - outcome)
  }
  const sorted = members.toSorted((left, right) => left - right)
  let weightedSum = 0
  for (const [index, member] of sorted.entries()) {
    weightedSum += (2 * (index + 1) - size - 1) * member
  }
  // Σ_i Σ_j |x_i − x_j| = 2 · weightedSum.
  const spread = fair ? weightedSum / (size * (size - 1)) : weightedSum / (size * size)
  return absoluteError / size - spread
}

/**
 * Closed-form CRPS of a normal forecast N(μ, σ²) (Gneiting, Raftery, Westveld &
 * Goldman, Mon. Weather Rev. 133(5), 2005):
 *
 *   CRPS = σ·[ z·(2Φ(z) − 1) + 2φ(z) − 1/√π ],   z = (y − μ)/σ
 *
 * σ = 0 is the point forecast μ and scores |y − μ|.
 */
export const crpsGaussian = ({
  mean,
  standardDeviation,
  outcome,
}: {
  readonly mean: number
  readonly standardDeviation: number
  readonly outcome: number
}): number => {
  assertFinite(mean, 'mean')
  assertNonNegative(standardDeviation, 'standardDeviation')
  assertFinite(outcome, 'outcome')
  if (standardDeviation === 0) {
    return Math.abs(outcome - mean)
  }
  const z = (outcome - mean) / standardDeviation
  return standardDeviation * (z * (2 * normalCdf(z) - 1) + 2 * normalPdf(z) - INVERSE_SQRT_PI)
}

/**
 * Brier score (Brier, Mon. Weather Rev. 78(1), 1950) of the probability p
 * given to a binary event, for outcome o ∈ {0, 1}: (p − o)².
 *
 * Strictly proper and bounded in [0, 1], so paired differences between two
 * forecasters lie in [−1, 1] and can feed a bounded e-process directly.
 */
export const brierScore = (probability: number, outcome: BinaryOutcome): number => {
  assertProbability(probability, 'probability')
  assertBinaryOutcome(outcome, 'outcome')
  return (probability - outcome) ** 2
}

/**
 * Logarithmic score (Good, JRSS-B 14(1), 1952), in nats: −ln p when the event
 * occurred, −ln(1 − p) otherwise, with p first clipped to [ε, 1 − ε].
 *
 * Clipping (default ε = 1e-6) caps one forecast's cost at −ln ε ≈ 13.8 nats
 * instead of +∞; the rule stays proper for forecasts inside [ε, 1 − ε] (a
 * forecast outside is scored as the nearest bound). Strictly proper and local
 * but unbounded, hence a diagnostic, not the input of a bounded e-process.
 */
export const logScore = (
  probability: number,
  outcome: BinaryOutcome,
  { epsilon = 1e-6 }: { readonly epsilon?: number } = {}
): number => {
  assertProbability(probability, 'probability')
  assertBinaryOutcome(outcome, 'outcome')
  if (!(epsilon > 0 && epsilon < 0.5)) {
    throw new RangeError(`epsilon must lie in (0, 0.5) (received ${String(epsilon)}).`)
  }
  const clipped = Math.min(Math.max(probability, epsilon), 1 - epsilon)
  return outcome === 1 ? -Math.log(clipped) : -Math.log1p(-clipped)
}

/**
 * QLIKE loss of a variance forecast (Patton, "Volatility forecast comparison
 * using imperfect volatility proxies", J. Econometrics 160(1), 2011):
 *
 *   L(s, h) = s/h − ln(s/h) − 1      (≥ 0, = 0 iff h = s)
 *
 * Convention: `forecastVariance` is the forecast h, a VARIANCE (σ̂², not a
 * volatility) for the evaluation horizon; `realizedVariance` is the proxy s
 * measured after the fact over the same horizon and in the same units (a
 * squared return, or a sum of squared returns). QLIKE is robust to proxy
 * noise: for any conditionally unbiased proxy (E[s | past] = σ²) the expected
 * loss is minimised at h = σ², so rankings with a noisy proxy match rankings
 * under the true variance (Patton 2011, §2–3; ledger FC-08). Paired
 * differences equal those of the unnormalised form s/h + ln h. A zero proxy
 * would cost +∞ in this normalised form and is rejected: floor or aggregate
 * the proxy before scoring.
 */
export const qlikeLoss = ({
  forecastVariance,
  realizedVariance,
}: {
  readonly forecastVariance: number
  readonly realizedVariance: number
}): number => {
  assertPositive(forecastVariance, 'forecastVariance')
  assertPositive(realizedVariance, 'realizedVariance')
  const ratio = realizedVariance / forecastVariance
  return ratio - Math.log(ratio) - 1
}

/**
 * Skill score of a mean score S against a reference (baseline, for example
 * the naive model M0) mean score S_ref, for negatively oriented scores whose
 * optimum is 0 (Brier, CRPS, pinball, log score, QLIKE):
 *
 *   SS = 1 − S / S_ref        (1 = perfect, 0 = no better than the reference)
 *
 * Both means must come from the same resolved cases. Returns `null` when
 * S_ref = 0: a perfect reference leaves skill undefined. Skill scores are not
 * proper in general (Murphy, J. Appl. Meteorol. 12, 1973; Gneiting &
 * Raftery 2007, §2.3): test and rank on the underlying scores, and report the
 * skill score for reading only.
 */
export const skillScore = ({
  score,
  referenceScore,
}: {
  readonly score: number
  readonly referenceScore: number
}): number | null => {
  assertNonNegative(score, 'score')
  assertNonNegative(referenceScore, 'referenceScore')
  return referenceScore === 0 ? null : 1 - score / referenceScore
}
