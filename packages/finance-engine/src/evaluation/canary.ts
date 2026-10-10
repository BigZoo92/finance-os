/**
 * Implanted-skill canary (study 06 §7; blueprint WC-09).
 *
 * A synthetic forecaster with a known edge is scored continuously by the same
 * chain as real forecasters (oracle resolution → score → paired difference →
 * e-process). Theory says how fast its edge must be detected; if detection
 * drifts outside ±30 % of `expectedDetectionRounds`, the oracles or the scoring
 * are broken, not the canary. Its rounds carry `synthetic: true` so that the
 * decision layer can refuse them by type.
 *
 * Design (hit-rate canary): outcomes are fair coin flips (or are supplied by
 * the oracle under test); the canary calls the outcome correctly with
 * probability `hitRate` (default 55 %) against a 50 % null. Its per-round
 * score difference is d = hit − ½ ∈ [−½, ½] (`CANARY_SCORE_BOUND`), and the
 * Kelly-optimal fixed bet 1/c·(2·hitRate − 1) turns the e-process wealth into
 * the likelihood ratio of Bern(hitRate) to Bern(½), whose expected detection
 * time is ln(1/α) / KL(hitRate ‖ ½) (≈ 598 rounds at 55 %, α = 5 %).
 *
 * A single detection time is very noisy (coefficient of variation
 * ≈ √(2/ln(1/α)) ≈ 0.8 at α = 5 %): compare the theory with the mean over many
 * detection episodes, never with one run. The theory is for the optimal fixed
 * bet; the default mixture of `createEProcess` pays for not knowing the edge
 * and needs about 1.4× as many rounds for the 55 % canary (simulated over
 * 4000 episodes), so monitor the canary with `optimalBetFraction`.
 */
import { expectedEProcessRounds } from './backtest-stats'
import { assertBinaryOutcome } from './internal'
import { createPrng } from './prng'
import type { BinaryOutcome } from './scoring'

/** Bound c of the canary's score differences d = hit − ½. */
export const CANARY_SCORE_BOUND = 0.5

/** Hit rate of an uninformed forecaster on fair coin flips: the null p0. */
const NULL_HIT_RATE = 0.5

export type CanaryRound = {
  /** Brand that keeps synthetic forecasts out of decisions. */
  readonly synthetic: true
  /** The outcome the canary was built against (drawn, or supplied by the oracle). */
  readonly outcome: BinaryOutcome
  /** The canary's directional call, registered as its forecast. */
  readonly call: BinaryOutcome
  /** The canary's stated probability that the outcome is 1 (calibrated by construction). */
  readonly probability: number
  /** 1 when `call` matches `outcome`. */
  readonly hit: BinaryOutcome
  /** hit − ½: what a correct scoring chain must produce for this round. */
  readonly scoreDifference: number
}

export type HitRateCanary = {
  readonly hitRate: number
  /** Kelly-optimal bet as a fraction of 1/c, for `createEProcess({ betFractions: [...] })`. */
  readonly optimalBetFraction: number
  /** Next round; pass the oracle's resolution to build the call against a real outcome. */
  readonly next: (resolvedOutcome?: BinaryOutcome) => CanaryRound
}

const assertCanaryHitRate = (hitRate: number) => {
  if (!(hitRate > NULL_HIT_RATE && hitRate < 1)) {
    throw new RangeError(`hitRate must lie in (0.5, 1) (received ${String(hitRate)}).`)
  }
}

const opposite = (outcome: BinaryOutcome): BinaryOutcome => (outcome === 1 ? 0 : 1)

/**
 * Deterministic hit-rate canary driven by the seeded PRNG: the same seed and
 * the same supplied outcomes always yield the same calls.
 */
export const createHitRateCanary = ({
  seed,
  hitRate = 0.55,
}: {
  readonly seed: number
  readonly hitRate?: number
}): HitRateCanary => {
  assertCanaryHitRate(hitRate)
  const prng = createPrng(seed)

  const next = (resolvedOutcome?: BinaryOutcome): CanaryRound => {
    if (resolvedOutcome !== undefined) {
      assertBinaryOutcome(resolvedOutcome, 'resolvedOutcome')
    }
    const outcome: BinaryOutcome = resolvedOutcome ?? (prng.uniform() < 0.5 ? 1 : 0)
    const hit: BinaryOutcome = prng.uniform() < hitRate ? 1 : 0
    const call = hit === 1 ? outcome : opposite(outcome)
    return {
      synthetic: true,
      outcome,
      call,
      probability: call === 1 ? hitRate : 1 - hitRate,
      hit,
      scoreDifference: hit - NULL_HIT_RATE,
    }
  }

  return { hitRate, optimalBetFraction: 2 * hitRate - 1, next }
}

/**
 * Theoretical expected detection time of the canary by the optimal fixed-bet
 * e-process at level α: ln(1/α) / KL(hitRate ‖ ½) (Wald's approximation,
 * overshoot ignored; see `expectedEProcessRounds`).
 */
export const expectedDetectionRounds = ({
  hitRate = 0.55,
  alpha = 0.05,
}: {
  readonly hitRate?: number
  readonly alpha?: number
} = {}): number => {
  assertCanaryHitRate(hitRate)
  return expectedEProcessRounds({ p0: NULL_HIT_RATE, p1: hitRate, alpha })
}
