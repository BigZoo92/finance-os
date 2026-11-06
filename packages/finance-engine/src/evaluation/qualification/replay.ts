/**
 * Replays the daily evaluation of one registration's forecast gate over its
 * whole life and says whether it was EVER promoted (the event a false
 * promotion is). The verdict of every day that could promote comes from the
 * real `evaluateForecastPromotion`; the other days are skipped only when a
 * necessary condition of PROMOTE provably fails, computed with the gate's own
 * definitions:
 * - no sequential evidence yet: the improvement e-process
 *   (`createImprovementEProcess`) has not crossed 1/α and, for a registration
 *   sealed with group-sequential looks, no look reached so far
 *   (`groupSequentialLooks`) has crossed;
 * - the harm e-process has crossed (fatal: REJECT from then on);
 * - d̄ ≤ δ, a subperiod mean ≤ 0, too few effective resolutions, or the
 *   HLN-corrected DM p-value ≥ α (incremental autocovariances).
 * Screening tolerances err towards calling the real gate.
 */
import { neweyWestLag } from '../hac'
import {
  createImprovementEProcess,
  evaluateForecastPromotion,
  groupSequentialLooks,
  type ForecastRound,
  type Preregistration,
} from '../promotion'
import { createEProcess } from '../sequential'
import { studentTCdf } from '../special-functions'
import type { SimRound } from './dgp'

export type ReplayResult = {
  readonly promoted: boolean
  /** Index (in resolution order) of the last round of the promoting evidence, or null. */
  readonly promotedAt: number | null
  /** Which sequential evidence opened the window: 'e_process', 'group_sequential' or null. */
  readonly path: 'e_process' | 'group_sequential' | null
  /** Days handed to the real gate (diagnostics). */
  readonly gateCalls: number
}

const toForecastRound = (round: SimRound, index: number): ForecastRound => ({
  issuedAt: new Date(round.issuedMs).toISOString(),
  resolvedAt: new Date(round.resolvedMs).toISOString(),
  scoreDifference: round.scoreDifference,
  modelProbability: 0.5,
  benchmarkProbability: 0.5,
  // Identical probabilities: the calibration check passes, never helping to reject.
  outcome: index % 2 === 0 ? 1 : 0,
  economicValue: 0,
  lossBound: round.lossBound,
})

/** Long-run variance as `forecastLongRunVariance` computes it, from autocovariances γ_0 … γ_L. */
const longRunVariance = (gammas: Float64Array, lag: number) => {
  let truncated = gammas[0] as number
  for (let k = 1; k <= lag; k += 1) truncated += 2 * (gammas[k] as number)
  if (truncated > 0 || lag === 0) return truncated
  let bartlett = gammas[0] as number
  for (let k = 1; k <= lag; k += 1) bartlett += 2 * (1 - k / (lag + 1)) * (gammas[k] as number)
  return bartlett
}

/**
 * `rounds` must be the registration's prospective rounds, ordered by resolution, issued after
 * its registration and resolved within its stopping rule.
 */
export const replayRegistration = (
  preregistration: Preregistration,
  rounds: readonly SimRound[]
): ReplayResult => {
  const none: ReplayResult = { promoted: false, promotedAt: null, path: null, gateCalls: 0 }
  const count = rounds.length
  if (count === 0) return none
  const { alpha, minEffectiveResolutions, stabilitySubperiods, groupSequential, familyWise } =
    preregistration.promotionRule
  const delta = preregistration.minimumEffect
  const h = preregistration.horizonPeriods
  const bound = preregistration.metric.differenceBound

  // Non-overlapping rounds, greedy in resolution order (prefix-consistent).
  const nonOverlapping = new Int32Array(count)
  const improvement = createImprovementEProcess(preregistration)
  const harm = createEProcess({ bound })
  const harmAlpha = familyWise?.familyAlpha ?? alpha
  let lastResolved = Number.NEGATIVE_INFINITY
  let selected = 0
  let evidenceAt = Number.POSITIVE_INFINITY
  let path: ReplayResult['path'] = null
  let harmAt = Number.POSITIVE_INFINITY
  for (let index = 0; index < count; index += 1) {
    const round = rounds[index] as SimRound
    if (round.issuedMs >= lastResolved) {
      selected += 1
      lastResolved = round.resolvedMs
      improvement.update(round)
      harm.update(-round.scoreDifference)
      if (evidenceAt === Number.POSITIVE_INFINITY && improvement.rejects) {
        evidenceAt = index
        path = 'e_process'
      }
      if (harmAt === Number.POSITIVE_INFINITY && harm.rejectsAt(harmAlpha)) harmAt = index
    }
    nonOverlapping[index] = selected
  }
  if (groupSequential !== undefined) {
    const crossed = groupSequentialLooks({
      rounds,
      looks: groupSequential.looks,
      alpha,
      minimumEffect: delta,
      horizonPeriods: h,
    }).find(look => look.crossed)
    if (crossed && crossed.rounds - 1 < evidenceAt) {
      evidenceAt = crossed.rounds - 1
      path = 'group_sequential'
    }
  }
  if (!(evidenceAt < harmAt) || evidenceAt >= count) return none

  // Incremental statistics over prefixes, in resolution (= issue) order.
  const maxLag = Math.max(h - 1, neweyWestLag(count))
  const values = new Float64Array(count)
  const prefix = new Float64Array(count + 1)
  const cross = new Float64Array(maxLag + 1)
  const gammas = new Float64Array(maxLag + 1)
  const forecastRounds = rounds.map(toForecastRound)
  let gateCalls = 0
  const tolerance = 1e-9
  for (let index = 0; index < count; index += 1) {
    const value = (rounds[index] as SimRound).scoreDifference
    values[index] = value
    prefix[index + 1] = (prefix[index] as number) + value
    for (let k = 0; k <= Math.min(maxLag, index); k += 1) {
      cross[k] = (cross[k] as number) + value * (values[index - k] as number)
    }
    if (index < evidenceAt) continue
    if (index >= harmAt) break
    const n = index + 1
    const sum = prefix[n] as number
    const mean = sum / n
    if (!(mean > delta - tolerance)) continue
    let stable = true
    for (let part = 0; part < stabilitySubperiods && stable; part += 1) {
      const start = Math.floor((part * n) / stabilitySubperiods)
      const end = Math.floor(((part + 1) * n) / stabilitySubperiods)
      stable =
        end > start &&
        ((prefix[end] as number) - (prefix[start] as number)) / (end - start) > -tolerance
    }
    if (n < stabilitySubperiods || !stable) continue
    const effectiveCap = nonOverlapping[index] as number
    if (effectiveCap < minEffectiveResolutions - tolerance) continue
    // Centred autocovariances γ_k = (1/n)[C_k − x̄(A_k + B_k) + (n − k)x̄²].
    const lagLimit = Math.min(maxLag, n - 1)
    for (let k = 0; k <= lagLimit; k += 1) {
      const head = sum - (prefix[k] as number)
      const tail = sum - ((prefix[n] as number) - (prefix[n - k] as number))
      gammas[k] = ((cross[k] as number) - mean * (head + tail) + (n - k) * mean * mean) / n
    }
    // Effective resolutions: min(non-overlapping, n·γ_0/Ω̂ at lag max(h − 1, NW(n))).
    const effectiveLag = Math.min(Math.max(h - 1, neweyWestLag(n)), n - 1)
    const variance = gammas[0] as number
    const omega = longRunVariance(gammas, effectiveLag)
    const adjusted =
      n >= 2 && variance > 0 && omega > 0 ? Math.min(n, Math.max(1, (n * variance) / omega)) : null
    const effective = Math.min(effectiveCap, adjusted ?? effectiveCap)
    if (effective < minEffectiveResolutions - tolerance) continue
    // HLN-corrected DM on d − δ at lag h − 1 (γ unchanged by the shift).
    const dmLag = Math.min(h - 1, n - 1)
    const dmOmega = longRunVariance(gammas, dmLag)
    const correction = (n + 1 - 2 * h + (h * (h - 1)) / n) / n
    if (!(n >= 2 && dmOmega > 0 && correction > 0)) continue
    const statistic = ((mean - delta) / Math.sqrt(dmOmega / n)) * Math.sqrt(correction)
    const pValue = studentTCdf(-statistic, n - 1)
    if (!(pValue < alpha * (1 + 1e-6) + 1e-12)) continue
    gateCalls += 1
    const evaluation = evaluateForecastPromotion(preregistration, {
      registeredHash: preregistration.hash,
      rounds: forecastRounds.slice(0, n),
      leakageDetected: false,
      survivorshipBiasDetected: false,
    })
    if (evaluation.verdict === 'PROMOTE') {
      return { promoted: true, promotedAt: index, path, gateCalls }
    }
    if (evaluation.verdict === 'REJECT') break
  }
  return { ...none, gateCalls }
}
