import { crpsLossBound } from '../../backtest/forecast-walk-forward'
import {
  auditLedger,
  DEFAULT_LEDGER_SCALE,
  ledgerAlpha,
  type LedgerAudit,
} from '../../evaluation/alpha-ledger'
import { canonicalJson } from '../../evaluation/hash'
import {
  evaluateForecastPromotion,
  sealPreregistration,
  type ForecastRound,
  type GateEvaluation,
  type Preregistration,
  type PromotionRule,
} from '../../evaluation/promotion'
import { REFERENCE_MODEL, REFERENCE_MODEL_CONFIG } from './models/reference'
import { SHORT_HISTORY_CONFIG, SHORT_HISTORY_MODEL } from './models/short-history'
import type { EvidenceLevel, ForecastHorizon, MarketForecaster, ReturnDistribution } from './types'

/**
 * Champion/challenger governance of the market models. Each challenger is
 * pre-registered once per horizon — hypothesis, metric, minimum effect,
 * stopping and promotion rules fixed and hashed before any prospective
 * evidence — and evaluated every day on paired, prospective resolutions
 * only. The forecast gate is statistical: its PROMOTE means better
 * probabilistic forecasts than the reference, nothing more. A promoted
 * forecast model can enter the meta-model, but it reaches a portfolio only
 * through a strategy that passes the strategy gate (forecast AND decision
 * value, net of fees and taxes, stressed costs, DSR and PBO with the total
 * trial count), the only verdict that may be called net alpha.
 *
 * Family-wise control: every market forecast registration, whatever its
 * model, horizon or date (learned challengers re-proposed years later
 * included), holds one slot of the `market_forecast` alpha-spending ledger
 * (`alpha-ledger.ts`) and is sealed at that slot's level, so the chance that
 * any true-null registration is ever promoted stays below 5 % under
 * arbitrary dependence. Its only promotion path is the anytime-valid
 * e-process with predictable loss bounds (`createPredictableBettingEProcess`),
 * valid under the daily monitoring the governance performs.
 *
 * Metric: d = clip((CRPS_M0 − CRPS_model) / σ_M0, −1, 1), with σ_M0 the
 * reference forecast's standard deviation at issue (known ex ante), averaged
 * over the instruments of an issue date (forecasts on one window count once).
 */

/**
 * The references of the market catalog, by history length: M0 from 504
 * daily returns, the short-history reference M0s (labelled "historique court
 * (1 an)") from 120 to 503, where M0 abstains. Each instrument has at most
 * one issuing reference. References are never registered as experiments:
 * they hold no slot of the market ledger and can never be promoted, so
 * adding M0s leaves the family-wise level of the ledger untouched. Every
 * challenger registration stays sealed against its benchmark (M0); a future
 * challenger of one-year instruments would be sealed against M0s and take
 * its own ledger slot under the same rule. A leaking reference taints every
 * gate (`no_pit_leakage`): the panel pipeline it shares is suspect.
 */
export const MARKET_REFERENCES = [REFERENCE_MODEL, SHORT_HISTORY_MODEL] as const

/** The reference that applies to an instrument with `returns` daily returns (null: none). */
export const referenceModelFor = (returns: number) =>
  returns >= REFERENCE_MODEL_CONFIG.minHistory
    ? REFERENCE_MODEL
    : returns >= SHORT_HISTORY_CONFIG.minHistory
      ? SHORT_HISTORY_MODEL
      : null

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
 * Group-sequential looks of the superseded rule (`legacyMarketPromotionRule`),
 * in non-overlapping resolutions: 1, 1.5, 2, 3 and 4 times the minimum,
 * capped at what the stopping rule can reach.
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

/** Ledger of every market forecast registration. */
export const MARKET_LEDGER = 'market_forecast'
/** Family-wise level of the market forecast ledger. */
export const MARKET_FAMILY_ALPHA = 0.05

/**
 * Non-overlapping resolutions the stopping rule allows (a window plus the
 * day its resolution is recorded): the horizon the bets are sized for.
 */
export const marketPlannedRounds = (horizon: ForecastHorizon) =>
  Math.max(1, Math.floor(marketEvidencePlan(horizon).maxDurationDays / (windowDays(horizon) + 1)))

/**
 * Promotion rule of a market forecast registration holding `ledgerSlot` of
 * the market ledger: α = 0.05·γ_slot, promotion only through the
 * anytime-valid e-process with predictable loss bounds (bets at most 90 % of
 * the admissible one, prior spread 0.05 in scaled-CRPS units).
 */
export const marketPromotionRule = (
  ledgerSlot: number,
  horizon: ForecastHorizon
): PromotionRule => {
  const familyWise = {
    ledger: MARKET_LEDGER,
    familyAlpha: MARKET_FAMILY_ALPHA,
    slot: ledgerSlot,
    scale: DEFAULT_LEDGER_SCALE,
  }
  return {
    alpha: ledgerAlpha(familyWise),
    minEffectiveResolutions: marketEvidencePlan(horizon).minEffectiveResolutions,
    maxCalibrationDegradation: 0.01,
    // Economic value belongs to the decision and strategy gates; the forecast gate is statistical.
    minEconomicEffect: 0,
    stabilitySubperiods: 3,
    anytimeValid: {
      plannedRounds: marketPlannedRounds(horizon),
      maxBetFraction: 0.9,
      priorStandardDeviation: 0.05,
    },
    familyWise,
  }
}

/**
 * The superseded rule (registrations sealed before 2026-10-23): α split over
 * the challengers registered together, group-sequential DM-HLN looks OR the
 * symmetric-bound e-process. It bounds false promotions neither across
 * horizons, batches and years nor at the small levels a family needs
 * (qualification report 02-promotion-gates.md); kept to measure what it did
 * and to re-read registrations sealed with it.
 */
export const legacyMarketPromotionRule = (
  challengerCount: number,
  horizon: ForecastHorizon
): PromotionRule => ({
  alpha: 0.05 / Math.max(1, challengerCount),
  minEffectiveResolutions: marketEvidencePlan(horizon).minEffectiveResolutions,
  maxCalibrationDegradation: 0.01,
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
  /** Slot of the registration in the market ledger (`marketLedger(...).nextSlot`). */
  readonly ledgerSlot: number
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
    promotionRule: marketPromotionRule(input.ledgerSlot, input.horizon),
    registeredAt: input.registeredAt,
  })

/** Ledger slot a sealed market registration holds, if any. */
export const marketLedgerSlotOf = (preregistration: Pick<Preregistration, 'promotionRule'>) => {
  const slot = preregistration.promotionRule.familyWise
  return slot?.ledger === MARKET_LEDGER ? slot.slot : null
}

/**
 * State of the market ledger from the registry rows: slots in use, their
 * total share, conflicts (a slot held by two experiments that are not one
 * amendment chain) and the next free slot.
 */
export const marketLedger = (
  registrations: ReadonlyArray<{ readonly hash: string; readonly preregistration: unknown }>
): LedgerAudit =>
  auditLedger(
    registrations.flatMap(row => {
      const document = row.preregistration as Partial<Preregistration>
      const familyWise = document.promotionRule?.familyWise
      if (familyWise?.ledger !== MARKET_LEDGER) return []
      return [
        {
          hash: row.hash,
          slot: familyWise.slot,
          scale: familyWise.scale,
          ...(document.amends ? { amends: document.amends } : {}),
        },
      ]
    })
  )

/**
 * Protocol amendment before data: the same experiment (hypothesis, metric,
 * universe, minimum effect, stopping rule, search space) re-sealed under the
 * current `marketPromotionRule`, registered now and naming the replaced hash.
 * The ledger slot is inherited when the replaced registration holds one (it
 * never saw evidence, so it spent nothing); otherwise `freeSlot` is taken.
 * Moving a registration of the superseded rule to this one only lowers its α
 * and removes the over-rejecting look path. The caller must only use it while
 * no prospective evidence of the replaced registration, or of the chain it
 * amends, has resolved. Null when the registration already follows the
 * current rule.
 */
export const amendToCurrentRule = (
  replaced: Preregistration,
  horizon: ForecastHorizon,
  now: string,
  freeSlot: number
): Preregistration | null => {
  const rule = marketPromotionRule(marketLedgerSlotOf(replaced) ?? freeSlot, horizon)
  if (canonicalJson(replaced.promotionRule) === canonicalJson(rule)) return null
  const { hash, ...content } = replaced
  return sealPreregistration({ ...content, promotionRule: rule, registeredAt: now, amends: hash })
}

type Quantiles = Pick<ReturnDistribution, 'levels' | 'quantiles'>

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
  /** Both forecasts as issued, for the round's predictable loss bound (absent: the registered bound). */
  readonly modelDistribution?: Quantiles | null
  readonly referenceDistribution?: Quantiles | null
}

/** Floating-point slack between the swept bound and the CRPS sums it bounds. */
const LOSS_BOUND_SLACK = 1e-9

const isQuantiles = (value: Quantiles | null | undefined): value is Quantiles =>
  value !== null &&
  value !== undefined &&
  Array.isArray(value.levels) &&
  Array.isArray(value.quantiles) &&
  value.levels.length >= 2 &&
  value.levels.length === value.quantiles.length

/**
 * Largest scaled, clipped score loss of one pair, known at issue:
 * min(1, sup_y [CRPS_model(y) − CRPS_reference(y)] / σ_ref). Null without
 * both distributions.
 */
export const pairLossBound = (pair: ResolvedPair): number | null =>
  isQuantiles(pair.modelDistribution) && isQuantiles(pair.referenceDistribution)
    ? Math.min(
        1,
        crpsLossBound(pair.modelDistribution, pair.referenceDistribution) / pair.referenceStdev +
          LOSS_BOUND_SLACK
      )
    : null

/**
 * One round per issue date: the mean clipped, scaled CRPS difference over the
 * instruments; the calibration fields come from the first instrument of the
 * date (a deterministic subsample: probabilities of one window are not
 * averaged into a fake event). The round's loss bound is the mean of its
 * pairs' bounds, present only when every pair carries both distributions.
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
      const bounds = ordered.map(pairLossBound)
      const lossBound = bounds.every(bound => bound !== null)
        ? Math.min(1, bounds.reduce((sum, bound) => sum + bound, 0) / bounds.length)
        : null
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
        ...(lossBound === null ? {} : { lossBound }),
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
 * verdicts: PROMOTED after a PROMOTE (better forecasts than the reference,
 * not alpha), DEMOTED after a REJECT, SHADOW while evidence accrues, NONE
 * when never registered.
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
