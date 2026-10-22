import {
  evaluateForecastPromotion,
  sealPreregistration,
  type ForecastRound,
  type GateEvaluation,
  type Preregistration,
} from '../../evaluation/promotion'
import { REFERENCE_MODEL } from './models/reference'
import type { EvidenceLevel, ForecastHorizon, MarketForecaster } from './types'

/**
 * Champion/challenger governance of the market models. Each challenger is
 * pre-registered once per horizon — hypothesis, metric, minimum effect,
 * stopping and promotion rules fixed and hashed before any prospective
 * evidence — and evaluated every day on paired, prospective resolutions
 * only. The forecast gate is statistical: a promoted forecast model can
 * enter the meta-model, but it reaches a portfolio only through a strategy
 * that passes the strategy gate (forecast AND decision value, net of fees
 * and taxes, DSR and PBO with the total trial count).
 *
 * Metric: d = clip((CRPS_M0 − CRPS_model) / σ_M0, −1, 1), with σ_M0 the
 * reference forecast's standard deviation at issue (known ex ante), averaged
 * over the instruments of an issue date (forecasts on one window count once).
 */

/** Calendar days covered by one forecast window. */
const windowDays = (horizon: ForecastHorizon) =>
  horizon.label.endsWith('d') ? horizon.sessions : Math.round(horizon.sessions * 1.45)

/**
 * Evidence requirements by window length. Forecasts are issued daily but only
 * non-overlapping windows count, so a horizon of one month yields about
 * twelve independent resolutions a year: each requirement must be reachable
 * before its stopping rule, and long horizons are honestly slow to prove.
 */
export const marketEvidencePlan = (horizon: ForecastHorizon) => {
  const days = windowDays(horizon)
  if (days <= 31) return { minEffectiveResolutions: 24, maxDurationDays: 4 * 365 }
  if (days <= 92) return { minEffectiveResolutions: 16, maxDurationDays: 6 * 365 }
  return { minEffectiveResolutions: 8, maxDurationDays: 12 * 365 }
}

/**
 * Group-sequential looks, in non-overlapping resolutions: 1, 1.5, 2, 3 and 4
 * times the minimum, capped at what the stopping rule can reach (a one-month
 * window yields about 48 independent resolutions in four years, not 96).
 * The bounded e-process alone cannot promote a realistic edge in time: with
 * score differences bounded by 1 but a spread near 0.05, its bets are about
 * twenty times smaller than the Kelly bet, and a 3 % CRPS improvement would
 * need about 600 independent rounds (the learning-loop demonstration of
 * 2026-10-21, `docs/finance-os-intelligence/alphafabric/demos/`).
 */
export const marketLookSchedule = (horizon: ForecastHorizon) => {
  const { minEffectiveResolutions, maxDurationDays } = marketEvidencePlan(horizon)
  const reachable = Math.floor(maxDurationDays / windowDays(horizon))
  const last = Math.min(4 * minEffectiveResolutions, reachable)
  const looks = [1, 1.5, 2, 3, 4]
    .map(multiple => Math.round(multiple * minEffectiveResolutions))
    .filter(look => look <= last)
  return looks.at(-1) === last ? looks : [...looks, last]
}

/** Promotion rule of a market challenger (α split over the challengers registered together). */
export const marketPromotionRule = (challengerCount: number, horizon: ForecastHorizon) => ({
  alpha: 0.05 / Math.max(1, challengerCount),
  minEffectiveResolutions: marketEvidencePlan(horizon).minEffectiveResolutions,
  maxCalibrationDegradation: 0.01,
  // Economic value belongs to the strategy gate; the forecast gate is statistical.
  minEconomicEffect: 0,
  stabilitySubperiods: 3,
  groupSequential: { looks: marketLookSchedule(horizon) },
})

export const MARKET_MINIMUM_EFFECT = 0.01

export const buildMarketPreregistration = (input: {
  readonly forecaster: MarketForecaster
  readonly horizon: ForecastHorizon
  readonly universe: readonly string[]
  readonly registeredAt: string
  readonly challengerCount: number
  /** Values the model's parameters were chosen from (their count floors the trial count). */
  readonly searchSpace?: Readonly<Record<string, readonly (string | number | boolean)[]>>
}): Preregistration =>
  sealPreregistration({
    hypothesis: input.forecaster.hypothesis,
    datasetWatermark: input.registeredAt,
    features: input.forecaster.requires.map(requirement => JSON.stringify(requirement)),
    universe: [...input.universe].sort(),
    model: { id: input.forecaster.id, version: input.forecaster.version },
    // Fixed-in-code models have a single point; learned models declare their grid.
    hyperparameterSearchSpace: input.searchSpace ?? {},
    benchmark: REFERENCE_MODEL.id,
    costModel: 'none: forecast gate (statistical); costs belong to the strategy gate',
    taxModel: 'none: forecast gate (statistical); taxes belong to the strategy gate',
    metric: { name: `crps_scaled_by_reference_sd@${input.horizon.label}`, differenceBound: 1 },
    minimumEffect: MARKET_MINIMUM_EFFECT,
    // Forecasts are issued every session: a horizon of h sessions spans h issue periods.
    horizonPeriods: input.horizon.sessions,
    stoppingRule: {
      maxDurationDays: marketEvidencePlan(input.horizon).maxDurationDays,
      maxResolutions: 20_000,
    },
    promotionRule: marketPromotionRule(input.challengerCount, input.horizon),
    registeredAt: input.registeredAt,
  })

/**
 * Protocol amendment before data: the same experiment (hypothesis, metric,
 * universe, alpha, stopping rule, search space) re-sealed with the
 * group-sequential looks of `marketLookSchedule`, registered now and naming
 * the replaced hash. The caller must only use it while no prospective
 * evidence of the replaced registration has resolved. Null when the
 * registration already has looks.
 */
export const amendWithGroupSequential = (
  replaced: Preregistration,
  horizon: ForecastHorizon,
  now: string
): Preregistration | null => {
  if (replaced.promotionRule.groupSequential !== undefined) return null
  const { hash, ...content } = replaced
  return sealPreregistration({
    ...content,
    promotionRule: {
      ...content.promotionRule,
      groupSequential: { looks: marketLookSchedule(horizon) },
    },
    registeredAt: now,
    amends: hash,
  })
}

export type ResolvedPair = {
  readonly issuedAt: string
  readonly resolvedAt: string
  readonly instrumentId: string
  readonly crpsModel: number
  readonly crpsReference: number
  /** Standard deviation of the reference forecast at issue. */
  readonly referenceStdev: number
  readonly probabilityModel: number
  readonly probabilityReference: number
  readonly positive: boolean
}

/**
 * One round per issue date: the mean clipped, scaled CRPS difference over the
 * instruments; the calibration fields come from the first instrument of the
 * date (a deterministic subsample: probabilities of one window are not
 * averaged into a fake event).
 */
export const roundsFromPairs = (pairs: readonly ResolvedPair[]): ForecastRound[] => {
  const byDate = new Map<string, ResolvedPair[]>()
  for (const pair of pairs) {
    if (!(pair.referenceStdev > 0)) continue
    byDate.set(pair.issuedAt, [...(byDate.get(pair.issuedAt) ?? []), pair])
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([issuedAt, group]) => {
      const ordered = [...group].sort((a, b) => (a.instrumentId < b.instrumentId ? -1 : 1))
      const first = ordered[0] as ResolvedPair
      const difference =
        ordered.reduce(
          (sum, pair) =>
            sum +
            Math.max(-1, Math.min(1, (pair.crpsReference - pair.crpsModel) / pair.referenceStdev)),
          0
        ) / ordered.length
      return {
        issuedAt,
        resolvedAt: ordered.reduce(
          (latest, pair) => (pair.resolvedAt > latest ? pair.resolvedAt : latest),
          first.resolvedAt
        ),
        scoreDifference: difference,
        modelProbability: first.probabilityModel,
        benchmarkProbability: first.probabilityReference,
        outcome: first.positive ? 1 : 0,
        economicValue: 0,
      }
    })
}

/** Evaluates a registered gate on prospective rounds issued after its registration. */
export const evaluateMarketGate = (input: {
  readonly preregistration: Preregistration
  readonly registeredHash: string
  readonly pairs: readonly ResolvedPair[]
  readonly leakageDetected: boolean
}): { readonly evaluation: GateEvaluation; readonly rounds: number } => {
  const prospective = input.pairs.filter(pair => pair.issuedAt > input.preregistration.registeredAt)
  const rounds = roundsFromPairs(prospective)
  return {
    evaluation: evaluateForecastPromotion(input.preregistration, {
      registeredHash: input.registeredHash,
      rounds,
      leakageDetected: input.leakageDetected,
      // The universe is the configured list, delisted instruments included: no survivor selection.
      survivorshipBiasDetected: false,
    }),
    rounds: rounds.length,
  }
}

/**
 * Standing of each (model, horizon) for the meta-model, from the latest
 * verdicts: PROMOTED after a PROMOTE, DEMOTED after a REJECT, SHADOW while
 * evidence accrues, NONE when never registered.
 */
export const standingsFromVerdicts = (
  registrations: ReadonlyArray<{
    hash: string
    modelId: string
    preregistration: Record<string, unknown>
  }>,
  latest: ReadonlyArray<{ registrationHash: string; verdict: string }>
) => {
  const verdictOf = new Map(latest.map(row => [row.registrationHash, row.verdict]))
  const standings = new Map<string, EvidenceLevel>()
  for (const registration of registrations) {
    const metric =
      (registration.preregistration as { metric?: { name?: string } }).metric?.name ?? ''
    const horizon = metric.split('@')[1]
    if (!horizon) continue
    const verdict = verdictOf.get(registration.hash)
    standings.set(
      `${registration.modelId}@${horizon}`,
      verdict === 'PROMOTE' ? 'PROMOTED' : verdict === 'REJECT' ? 'DEMOTED' : 'SHADOW'
    )
  }
  return standings
}
