/**
 * Pre-registered promotion gates (study 06 §2, §8, §12; design AF-05, §5
 * evidence levels).
 *
 * A gate is a pure function of a PRE-REGISTRATION and of prospective
 * EVIDENCE. Every threshold lives in the pre-registration, whose content hash
 * is checked; the evaluators take no option, so nothing can be relaxed at
 * evaluation time. Verdicts:
 * - PROMOTE: every check passed;
 * - REJECT: an integrity check failed (tampered pre-registration, evidence
 *   not prospective, look-ahead leakage, survivorship bias), the candidate is
 *   significantly worse than the benchmark, or the stopping rule was reached
 *   without promotion;
 * - CONTINUE: otherwise (keep collecting evidence).
 *
 * Statistical checks combine a fixed-sample test (Diebold–Mariano with the
 * HLN correction, read at the current sample) with an anytime-valid
 * e-process whose null includes the minimum effect, so that monitoring the
 * gate after every resolution does not inflate false promotions.
 */
import { ledgerAlpha, type LedgerSlot } from './alpha-ledger'
import { deflatedSharpeRatio, sharpeRatioStatistics } from './backtest-stats'
import { corpReliabilityDiagram } from './calibration'
import { dieboldMarianoTest } from './diebold-mariano'
import { effectiveResolutions, nonOverlappingSubset } from './effective-sample'
import { canonicalJson, sha256Hex } from './hash'
import {
  assertBinaryOutcome,
  assertFinite,
  assertNonNegative,
  assertOpenUnitInterval,
  assertPositive,
  assertPositiveInteger,
  assertProbability,
  valueAt,
} from './internal'
import { assertCscvSplits, probabilityOfBacktestOverfitting } from './pbo'
import { createPrng } from './prng'
import type { BinaryOutcome } from './scoring'
import { createEProcess, createPredictableBettingEProcess } from './sequential'

/** ISO 8601 instant with an explicit offset, so parsing never depends on the host time zone. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/
const DAY_MS = 86_400_000

export type PromotionRule = {
  /** Level of every test (e-process threshold 1/α); register α/K when K challengers run at once. */
  readonly alpha: number
  /** Minimum effective (non-overlapping, autocorrelation-adjusted) resolutions. */
  readonly minEffectiveResolutions: number
  /** Largest tolerated increase of the excess CORP miscalibration (MCB) of P(event) over the benchmark's. */
  readonly maxCalibrationDegradation: number
  /** Minimum mean economic value per round, in the pre-registered unit (e.g. EUR of certainty equivalent). */
  readonly minEconomicEffect: number
  /** Number of consecutive subperiods that must each show a positive mean improvement. */
  readonly stabilitySubperiods: number
  /**
   * Pre-registered group-sequential looks, in non-overlapping resolutions
   * (strictly increasing). At look k the HLN-corrected DM test runs on the
   * rounds resolved when the count first reached `looks[k]`, at the k-th
   * increment of the Pocock-type spending function (`pocockSpending`); the
   * increments sum to α, so by the union bound the chance of any false
   * promotion over all looks is at most α. Promotion then needs a crossed
   * look OR the e-process; every other check still applies. Absent: the
   * e-process alone (pre-registrations sealed before this rule existed).
   *
   * Superseded (kept so that registrations sealed with it keep their sealed
   * meaning): its look test reads the HLN statistic against Student's t with
   * T − 1 degrees of freedom, which over-rejects at the small levels a
   * family-wise ledger hands out (2–5× at α ≤ 0.002 for overlapping windows,
   * more for left-skewed score differences), and a crossed look OR the
   * e-process each spending α bounds a false promotion by 2α, not α
   * (qualification report 02-promotion-gates.md). New registrations use
   * `anytimeValid`.
   */
  readonly groupSequential?: { readonly looks: readonly number[] }
  /**
   * Anytime-valid promotion test (`createPredictableBettingEProcess`) on the
   * non-overlapping rounds: x_t = d_t − δ with the predictable loss bound
   * ℓ_t = lossBound_t + δ of each round (the registered difference bound
   * when a round carries none). Valid for any distribution of the score
   * differences under H0: E[d_t | information at issue] ≤ δ, monitored after
   * every resolution. When present it is the only sequential evidence:
   * `groupSequential` must be absent.
   */
  readonly anytimeValid?: {
    /** Planned non-overlapping rounds (bets are sized to reach 1/α around it). */
    readonly plannedRounds: number
    /** f ∈ (0, 1): fraction of the largest admissible bet 1/ℓ_t ever used. */
    readonly maxBetFraction: number
    /** σ₀ of the score difference, in metric units, weighting the first bets. */
    readonly priorStandardDeviation: number
  }
  /**
   * Slot of the experiment in a family-wise alpha-spending ledger
   * (`alpha-ledger.ts`). When present, `alpha` must equal
   * `ledgerAlpha(familyWise)`: the union bound over every experiment of the
   * ledger then keeps P(any false promotion) < familyAlpha, whatever their
   * number and dependence.
   */
  readonly familyWise?: LedgerSlot
}

export type StrategyRule = {
  /** Minimum Deflated Sharpe Ratio, computed with the total trial count (study 06: 0.95). */
  readonly minDeflatedSharpe: number
  /** Maximum probability of backtest overfitting (CSCV). */
  readonly maxBacktestOverfitting: number
  /** Number S of CSCV blocks (even, 2–20). */
  readonly cscvSplits: number
  /** Largest tolerated excess of the strategy's maximum drawdown over the benchmark's (fraction of wealth). */
  readonly maxDrawdownExcess: number
  /** Largest tolerated excess of the strategy's 95 % expected shortfall over the benchmark's (per-period return). */
  readonly maxExpectedShortfallExcess: number
  /**
   * m ≥ 1: the mean decision value must stay positive with fees and slippage
   * at m times the pre-registered cost model (`cost_stress`). Absent: 2.
   */
  readonly costStressMultiplier?: number
}

export type Preregistration = {
  /** Falsifiable statement fixed before any evaluation. */
  readonly hypothesis: string
  /** ISO instant: latest availability of any data seen while formulating the hypothesis. */
  readonly datasetWatermark: string
  readonly features: readonly string[]
  readonly universe: readonly string[]
  readonly model: { readonly id: string; readonly version: string }
  /** Every hyperparameter value that may be tried; its grid size is a floor on the trial count. */
  readonly hyperparameterSearchSpace: Readonly<
    Record<string, readonly (string | number | boolean)[]>
  >
  /** Model or policy to beat (e.g. 'M0', 'DO_NOTHING'). */
  readonly benchmark: string
  readonly costModel: string
  readonly taxModel: string
  readonly metric: {
    /** Negatively oriented proper score, e.g. 'crps' or 'brier'. */
    readonly name: string
    /** c > 0 such that |d_t| ≤ c for every round, after the pre-registered scaling or clipping. */
    readonly differenceBound: number
  }
  /** δ ≥ 0: smallest mean score improvement E[d] worth promoting, in metric units. */
  readonly minimumEffect: number
  /** Issue periods spanned by one forecast (1 when forecasts do not overlap). */
  readonly horizonPeriods: number
  readonly stoppingRule: { readonly maxDurationDays: number; readonly maxResolutions: number }
  readonly promotionRule: PromotionRule
  /** Required by `evaluateStrategyPromotion`. */
  readonly strategyRule?: StrategyRule
  /** ISO instant of registration; prospective evidence is issued after it. */
  readonly registeredAt: string
  /**
   * Hash of the pre-registration this one replaces. Allowed only before any
   * prospective evidence of the replaced one resolved (a protocol amendment
   * before data): the replaced document stays in the registry, unchanged.
   */
  readonly amends?: string
  /** `hashPreregistration` of every other field, recorded in the registry at registration. */
  readonly hash: string
}

export type StrategyPreregistration = Preregistration & { readonly strategyRule: StrategyRule }

export type ForecastRound = {
  readonly issuedAt: string
  readonly resolvedAt: string
  /** d_t = S(benchmark) − S(model) on the pre-registered metric: positive when the model was better. */
  readonly scoreDifference: number
  /** The model's and the benchmark's P(event), and the event's outcome (calibration check). */
  readonly modelProbability: number
  readonly benchmarkProbability: number
  readonly outcome: BinaryOutcome
  /** Value of acting on the model rather than the benchmark this round, net, in the pre-registered unit. */
  readonly economicValue: number
  /**
   * Largest score loss −d_t the model could have suffered on this round,
   * whatever the outcome, computed from both forecasts at issue (so known
   * before the outcome): d_t ≥ −lossBound surely. Absent: the registered
   * difference bound.
   */
  readonly lossBound?: number
}

export type ForecastEvidence = {
  /**
   * The pre-registration hash as recorded by the trial registry at
   * registeredAt (append-only storage), the anchor that a re-sealed
   * pre-registration with relaxed thresholds cannot match.
   */
  readonly registeredHash: string
  /** One round per issue date (aggregate a cross-section first). */
  readonly rounds: readonly ForecastRound[]
  /** A leakage canary changed an output when future data was perturbed. */
  readonly leakageDetected: boolean
  /** The universe was built from survivors (delisted instruments missing). */
  readonly survivorshipBiasDetected: boolean
}

export type DecisionRound = {
  readonly issuedAt: string
  readonly resolvedAt: string
  /** Utility gain of the strategy's decision over the benchmark policy's, before fees and taxes. */
  readonly grossValue: number
  /** The same after the pre-registered cost model. */
  readonly netOfFeesValue: number
  /** The same after fees and the pre-registered tax model (realised and deferred). */
  readonly netOfTaxesValue: number
}

export type StrategyEvidence = {
  readonly forecast: ForecastEvidence
  readonly decisions: readonly DecisionRound[]
  /** Aligned per-period excess returns (over cash) of the strategy and the benchmark, net of fees and taxes. */
  readonly strategyReturns: readonly number[]
  readonly benchmarkReturns: readonly number[]
  /** Every trial ever run for this hypothesis family, failed ones included (trial registry). */
  readonly totalTrials: number
  /** Cross-trial variance of the per-period Sharpe ratios (trial registry). */
  readonly trialSharpeVariance: number
  /** T×N per-period performance of the trial configurations over the research backtest (CSCV input). */
  readonly trialPerformance: readonly (readonly number[])[]
}

export type GateVerdict = 'PROMOTE' | 'CONTINUE' | 'REJECT'

export type GateCheckId =
  | 'preregistration_integrity'
  | 'prospective_evidence'
  | 'no_pit_leakage'
  | 'no_survivorship_bias'
  | 'stopping_rule'
  | 'not_significantly_worse'
  | 'effective_resolutions'
  | 'mean_score_improvement'
  | 'diebold_mariano'
  | 'e_process'
  | 'group_sequential'
  | 'calibration_not_degraded'
  | 'economic_effect'
  | 'sign_stability'
  | 'forecast_value'
  | 'decision_value'
  | 'net_of_fees'
  | 'net_of_taxes'
  | 'max_drawdown'
  | 'expected_shortfall'
  | 'deflated_sharpe'
  | 'backtest_overfitting'
  | 'cost_stress'

export type GateCheck = {
  readonly id: GateCheckId
  readonly passed: boolean
  readonly value: number | string | boolean | null
  readonly threshold: number | string | boolean | null
  readonly detail: string
}

export type GateEvaluation = {
  readonly verdict: GateVerdict
  readonly checks: readonly GateCheck[]
}

/** Fees and slippage multiplier of the strategy gate's `cost_stress` check when none is registered. */
export const DEFAULT_COST_STRESS_MULTIPLIER = 2

/** A failure of one of these ends the experiment. */
const FATAL_CHECKS: ReadonlySet<GateCheckId> = new Set<GateCheckId>([
  'preregistration_integrity',
  'prospective_evidence',
  'no_pit_leakage',
  'no_survivorship_bias',
  'not_significantly_worse',
])

/** Each of these, alone, is enough sequential evidence (the other checks still apply). */
const SEQUENTIAL_EVIDENCE: ReadonlySet<GateCheckId> = new Set<GateCheckId>([
  'e_process',
  'group_sequential',
])

/**
 * REJECT on a fatal failure; PROMOTE when every check passed, the sequential
 * evidence checks counting as alternatives (the stopping check passes up to
 * and including the budget); otherwise REJECT once the stopping budget is
 * used up (value ≥ 1: no further evidence may be collected), CONTINUE before.
 */
const verdictOf = (checks: readonly GateCheck[]): GateVerdict => {
  if (checks.some(check => !check.passed && FATAL_CHECKS.has(check.id))) {
    return 'REJECT'
  }
  const sequential = checks.filter(check => SEQUENTIAL_EVIDENCE.has(check.id))
  if (
    checks.every(check => check.passed || SEQUENTIAL_EVIDENCE.has(check.id)) &&
    (sequential.length === 0 || sequential.some(check => check.passed))
  ) {
    return 'PROMOTE'
  }
  const budgetUsed = checks.find(check => check.id === 'stopping_rule')?.value
  return typeof budgetUsed === 'number' && budgetUsed >= 1 ? 'REJECT' : 'CONTINUE'
}

const check = (
  id: GateCheckId,
  passed: boolean,
  value: GateCheck['value'],
  threshold: GateCheck['threshold'],
  detail: string
): GateCheck => ({ id, passed, value, threshold, detail })

const parseInstant = (text: string, name: string): number => {
  const time = ISO_INSTANT.test(text) ? Date.parse(text) : Number.NaN
  if (!Number.isFinite(time)) {
    throw new RangeError(`${name} must be an ISO 8601 instant with an offset (received ${text}).`)
  }
  return time
}

const assertText = (value: string, name: string) => {
  if (!(typeof value === 'string' && value.trim().length > 0)) {
    throw new RangeError(`${name} must be a non-empty string.`)
  }
}

const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((total, value) => total + value, 0) / values.length

/** e-values can overflow to Infinity over long runs; JSON cannot carry it. */
const finiteEValue = (value: number) => Math.min(value, Number.MAX_VALUE)

const format = (value: number | null, digits = 4) =>
  value === null ? 'n/a' : Number(value.toPrecision(digits)).toString()

/** Size of the hyperparameter grid (1 for an empty search space). */
const searchSpaceSize = (space: Preregistration['hyperparameterSearchSpace']) =>
  Object.values(space).reduce((product, values) => product * values.length, 1)

const validatePreregistration = (preregistration: Preregistration) => {
  const {
    hypothesis,
    datasetWatermark,
    features,
    universe,
    model,
    hyperparameterSearchSpace,
    benchmark,
    costModel,
    taxModel,
    metric,
    minimumEffect,
    horizonPeriods,
    stoppingRule,
    promotionRule,
    strategyRule,
    registeredAt,
  } = preregistration
  for (const [value, name] of [
    [hypothesis, 'hypothesis'],
    [model.id, 'model.id'],
    [model.version, 'model.version'],
    [benchmark, 'benchmark'],
    [costModel, 'costModel'],
    [taxModel, 'taxModel'],
    [metric.name, 'metric.name'],
  ] as const) {
    assertText(value, name)
  }
  for (const feature of features) {
    assertText(feature, 'feature')
  }
  for (const instrument of universe) {
    assertText(instrument, 'universe member')
  }
  for (const [name, values] of Object.entries(hyperparameterSearchSpace)) {
    if (values.length === 0) {
      throw new RangeError(`hyperparameterSearchSpace.${name} must list at least one value.`)
    }
  }
  if (
    parseInstant(datasetWatermark, 'datasetWatermark') > parseInstant(registeredAt, 'registeredAt')
  ) {
    throw new RangeError('datasetWatermark must not be after registeredAt.')
  }
  if (preregistration.amends !== undefined && !/^[0-9a-f]{64}$/.test(preregistration.amends)) {
    throw new RangeError('amends must be the SHA-256 hash of the replaced pre-registration.')
  }
  assertPositive(metric.differenceBound, 'metric.differenceBound')
  assertNonNegative(minimumEffect, 'minimumEffect')
  assertPositiveInteger(horizonPeriods, 'horizonPeriods')
  assertPositive(stoppingRule.maxDurationDays, 'stoppingRule.maxDurationDays')
  assertPositiveInteger(stoppingRule.maxResolutions, 'stoppingRule.maxResolutions')
  assertOpenUnitInterval(promotionRule.alpha, 'promotionRule.alpha')
  assertPositive(promotionRule.minEffectiveResolutions, 'promotionRule.minEffectiveResolutions')
  assertNonNegative(
    promotionRule.maxCalibrationDegradation,
    'promotionRule.maxCalibrationDegradation'
  )
  assertFinite(promotionRule.minEconomicEffect, 'promotionRule.minEconomicEffect')
  assertPositiveInteger(promotionRule.stabilitySubperiods, 'promotionRule.stabilitySubperiods')
  if (promotionRule.groupSequential !== undefined) {
    const { looks } = promotionRule.groupSequential
    if (looks.length === 0) {
      throw new RangeError('promotionRule.groupSequential.looks must list at least one look.')
    }
    looks.forEach((look, index) => {
      assertPositiveInteger(look, 'promotionRule.groupSequential.looks[]')
      if (look < 2 || (index > 0 && look <= valueAt(looks, index - 1))) {
        throw new RangeError(
          'promotionRule.groupSequential.looks must be strictly increasing integers ≥ 2.'
        )
      }
    })
  }
  if (promotionRule.anytimeValid !== undefined) {
    if (promotionRule.groupSequential !== undefined) {
      throw new RangeError(
        'promotionRule.anytimeValid and promotionRule.groupSequential cannot both be registered: each would spend α.'
      )
    }
    const { plannedRounds, maxBetFraction, priorStandardDeviation } = promotionRule.anytimeValid
    assertPositiveInteger(plannedRounds, 'promotionRule.anytimeValid.plannedRounds')
    assertOpenUnitInterval(maxBetFraction, 'promotionRule.anytimeValid.maxBetFraction')
    assertPositive(priorStandardDeviation, 'promotionRule.anytimeValid.priorStandardDeviation')
  }
  if (promotionRule.familyWise !== undefined) {
    const slot = promotionRule.familyWise
    assertText(slot.ledger, 'promotionRule.familyWise.ledger')
    if (promotionRule.alpha !== ledgerAlpha(slot)) {
      throw new RangeError(
        `promotionRule.alpha must be the ledger level of slot ${slot.slot} (${ledgerAlpha(slot)}), received ${promotionRule.alpha}.`
      )
    }
  }
  if (strategyRule !== undefined) {
    assertOpenUnitInterval(strategyRule.minDeflatedSharpe, 'strategyRule.minDeflatedSharpe')
    assertOpenUnitInterval(
      strategyRule.maxBacktestOverfitting,
      'strategyRule.maxBacktestOverfitting'
    )
    assertCscvSplits(strategyRule.cscvSplits)
    assertNonNegative(strategyRule.maxDrawdownExcess, 'strategyRule.maxDrawdownExcess')
    assertNonNegative(
      strategyRule.maxExpectedShortfallExcess,
      'strategyRule.maxExpectedShortfallExcess'
    )
    if (
      strategyRule.costStressMultiplier !== undefined &&
      !(
        Number.isFinite(strategyRule.costStressMultiplier) && strategyRule.costStressMultiplier >= 1
      )
    ) {
      throw new RangeError(
        `strategyRule.costStressMultiplier must be a finite number ≥ 1 (received ${String(strategyRule.costStressMultiplier)}).`
      )
    }
  }
}

/**
 * SHA-256 of the canonical JSON (RFC 8785 key order) of every field of the
 * pre-registration except `hash`. Record it in the registry at registration:
 * a gate recomputes it, so any later edit of a threshold is detected.
 */
export const hashPreregistration = (
  preregistration: Omit<Preregistration, 'hash'> | Preregistration
): string =>
  sha256Hex(
    canonicalJson(
      Object.fromEntries(Object.entries(preregistration).filter(([key]) => key !== 'hash'))
    )
  )

/** Validates the content and returns it with its hash. */
export const sealPreregistration = <T extends Omit<Preregistration, 'hash'>>(
  content: T
): T & { readonly hash: string } => {
  const sealed = { ...content, hash: hashPreregistration(content) }
  validatePreregistration(sealed)
  return sealed
}

type TimedRound<T> = T & { readonly issuedMs: number; readonly resolvedMs: number }

const timeRounds = <T extends { readonly issuedAt: string; readonly resolvedAt: string }>(
  rounds: readonly T[],
  name: string
): TimedRound<T>[] =>
  rounds.map(round => {
    const issuedMs = parseInstant(round.issuedAt, `${name}.issuedAt`)
    const resolvedMs = parseInstant(round.resolvedAt, `${name}.resolvedAt`)
    if (!(resolvedMs > issuedMs)) {
      throw new RangeError(`${name}.resolvedAt must be after issuedAt.`)
    }
    return { ...round, issuedMs, resolvedMs }
  })

const validateForecastEvidence = (
  evidence: ForecastEvidence,
  bound: number
): TimedRound<ForecastRound>[] => {
  const rounds = timeRounds(evidence.rounds, 'round')
  for (const round of rounds) {
    assertFinite(round.scoreDifference, 'scoreDifference')
    if (Math.abs(round.scoreDifference) > bound) {
      throw new RangeError(
        `scoreDifference must lie within the pre-registered bound ±${bound} (received ${round.scoreDifference}).`
      )
    }
    if (round.lossBound !== undefined) {
      assertNonNegative(round.lossBound, 'lossBound')
      if (round.scoreDifference < -round.lossBound) {
        throw new RangeError(
          `scoreDifference ${round.scoreDifference} is below the round's predictable loss bound −${round.lossBound}.`
        )
      }
    }
    assertProbability(round.modelProbability, 'modelProbability')
    assertProbability(round.benchmarkProbability, 'benchmarkProbability')
    assertBinaryOutcome(round.outcome, 'outcome')
    assertFinite(round.economicValue, 'economicValue')
  }
  return rounds.sort(
    (left, right) => left.issuedMs - right.issuedMs || left.resolvedMs - right.resolvedMs
  )
}

const integrityChecks = (
  preregistration: Preregistration,
  rounds: ReadonlyArray<{ readonly issuedMs: number }>,
  evidence: ForecastEvidence
): GateCheck[] => {
  const recomputed = hashPreregistration(preregistration)
  const intact = recomputed === preregistration.hash && recomputed === evidence.registeredHash
  const cutoff = Math.max(
    parseInstant(preregistration.registeredAt, 'registeredAt'),
    parseInstant(preregistration.datasetWatermark, 'datasetWatermark')
  )
  const early = rounds.filter(round => round.issuedMs <= cutoff).length
  return [
    check(
      'preregistration_integrity',
      intact,
      recomputed,
      evidence.registeredHash,
      intact
        ? 'The pre-registration matches the hash recorded by the registry.'
        : 'The pre-registration differs from the one recorded at registration (hash mismatch).'
    ),
    check(
      'prospective_evidence',
      early === 0,
      early,
      0,
      `${early} round(s) issued at or before max(registeredAt, datasetWatermark): only prospective evidence counts.`
    ),
    check(
      'no_pit_leakage',
      !evidence.leakageDetected,
      evidence.leakageDetected,
      false,
      evidence.leakageDetected
        ? 'A leakage canary changed an output: the evidence uses future information.'
        : 'Leakage canaries passed.'
    ),
    check(
      'no_survivorship_bias',
      !evidence.survivorshipBiasDetected,
      evidence.survivorshipBiasDetected,
      false,
      evidence.survivorshipBiasDetected
        ? 'The universe omits delisted instruments.'
        : 'No survivorship bias flagged.'
    ),
  ]
}

const stoppingCheck = (
  preregistration: Preregistration,
  resolutions: number,
  latestResolvedMs: number | null
): GateCheck => {
  const { maxDurationDays, maxResolutions } = preregistration.stoppingRule
  const days =
    latestResolvedMs === null
      ? 0
      : (latestResolvedMs - parseInstant(preregistration.registeredAt, 'registeredAt')) / DAY_MS
  const used = Math.max(resolutions / maxResolutions, days / maxDurationDays)
  return check(
    'stopping_rule',
    used <= 1,
    used,
    1,
    `${resolutions}/${maxResolutions} resolutions and ${format(days)}/${maxDurationDays} days used; at either limit the experiment ends unless it promotes.`
  )
}

/** Splits values into k consecutive parts of sizes differing by at most one and returns their means. */
const subperiodMeans = (values: readonly number[], parts: number): number[] =>
  Array.from({ length: parts }, (_, part) => {
    const start = Math.floor((part * values.length) / parts)
    const end = Math.floor(((part + 1) * values.length) / parts)
    return mean(values.slice(start, end)) ?? Number.NaN
  })

/** Consistency resamples behind `excessMiscalibration`. */
const CONSISTENCY_RESAMPLES = 100

/**
 * MCB of the CORP decomposition minus its expectation under calibration.
 * Even a calibrated forecaster has MCB > 0 in a finite sample, because PAV
 * fits noise, and more so the more distinct values it states (seeded
 * simulation, uniform P in [0.2, 0.8]: ≈ 0.023 at n = 100, 0.0096 at n = 400,
 * 0.0039 at n = 1600), while a constant benchmark has almost none. The
 * expectation is estimated by consistency resampling (Bröcker & Smith,
 * "Increasing the reliability of reliability diagrams", Weather and
 * Forecasting 22(3), 2007): outcomes redrawn as Bernoulli(forecast), the
 * forecasts kept. The seed derives from the pre-registration hash, so the
 * gate stays a deterministic function of its inputs.
 */
const excessMiscalibration = (
  forecasts: readonly number[],
  outcomes: readonly BinaryOutcome[],
  seed: number
): number => {
  const observed = corpReliabilityDiagram({ forecasts, outcomes }).decomposition.miscalibration
  const prng = createPrng(seed)
  let nullTotal = 0
  for (let resample = 0; resample < CONSISTENCY_RESAMPLES; resample += 1) {
    const simulated = forecasts.map((forecast): BinaryOutcome =>
      prng.uniform() < forecast ? 1 : 0
    )
    nullTotal += corpReliabilityDiagram({ forecasts, outcomes: simulated }).decomposition
      .miscalibration
  }
  return observed - nullTotal / CONSISTENCY_RESAMPLES
}

/**
 * Pocock-type alpha-spending function of Lan & DeMets, "Discrete sequential
 * boundaries for clinical trials", Biometrika 70(3), 1983:
 * α(t) = α·ln(1 + (e − 1)·t) for the information fraction t ∈ [0, 1]. It
 * spends α nearly evenly over the looks, so a clear edge can be promoted at
 * an early look, unlike O'Brien–Fleming-type spending, which keeps almost all
 * of α for the last one.
 */
export const pocockSpending = (alpha: number, fraction: number): number =>
  alpha * Math.log(1 + (Math.E - 1) * Math.min(1, Math.max(0, fraction)))

export type SequentialLook = {
  /** Non-overlapping resolutions at which the look was planned. */
  readonly target: number
  /** Rounds (overlapping included) resolved when the look was reached. */
  readonly rounds: number
  /** One-sided HLN-corrected DM p-value of H0: E[d] ≤ δ on those rounds (null: undefined statistic). */
  readonly pValue: number | null
  /** Alpha spent at this look: α(t_k) − α(t_{k−1}). */
  readonly level: number
  readonly crossed: boolean
}

/**
 * Looks of a pre-registered group-sequential design that have been reached.
 * Rounds are taken in resolution order and a look is reached by the first
 * prefix whose non-overlapping count attains its target: that count depends
 * only on issue and resolution times, never on the scores, so the look times
 * cannot be steered by the results, and re-evaluating the gate later
 * recomputes the same looks on the same rounds.
 */
export const groupSequentialLooks = (input: {
  readonly rounds: ReadonlyArray<{
    readonly issuedMs: number
    readonly resolvedMs: number
    readonly scoreDifference: number
  }>
  readonly looks: readonly number[]
  readonly alpha: number
  readonly minimumEffect: number
  readonly horizonPeriods: number
}): SequentialLook[] => {
  const ordered = input.rounds.toSorted(
    (left, right) => left.resolvedMs - right.resolvedMs || left.issuedMs - right.issuedMs
  )
  const final = input.looks.at(-1) ?? 1
  const results: SequentialLook[] = []
  // Greedy earliest-resolution-first count, as `nonOverlappingSubset`, extended one round at a time.
  let count = 0
  let lastResolvedAt = Number.NEGATIVE_INFINITY
  let next = 0
  for (const [index, round] of ordered.entries()) {
    if (round.issuedMs >= lastResolvedAt) {
      count += 1
      lastResolvedAt = round.resolvedMs
    }
    while (next < input.looks.length && count >= valueAt(input.looks, next)) {
      const target = valueAt(input.looks, next)
      const previous = next === 0 ? 0 : valueAt(input.looks, next - 1)
      const level =
        pocockSpending(input.alpha, target / final) - pocockSpending(input.alpha, previous / final)
      const test = dieboldMarianoTest({
        differences: ordered
          .slice(0, index + 1)
          .map(item => item.scoreDifference - input.minimumEffect),
        horizon: input.horizonPeriods,
      })
      const pValue = test === null ? null : test.pValueGreater
      results.push({
        target,
        rounds: index + 1,
        pValue,
        level,
        crossed: pValue !== null && pValue <= level,
      })
      next += 1
    }
  }
  return results
}

export type ImprovementEProcess = {
  /** Consumes the next non-overlapping round, in resolution order. */
  readonly update: (round: Pick<ForecastRound, 'scoreDifference' | 'lossBound'>) => void
  /** sup_s K_s (may overflow to Infinity; see `finiteEValue`). */
  readonly maxValue: number
  /** K_s ≥ 1/α at some round s so far (sticky). */
  readonly rejects: boolean
}

/**
 * The e-process behind the `e_process` check of a forecast gate, fed one
 * non-overlapping round at a time:
 * - with `promotionRule.anytimeValid`: `createPredictableBettingEProcess` on
 *   x_t = d_t − δ with the predictable bound ℓ_t = (lossBound_t or the
 *   registered difference bound) + δ;
 * - otherwise (pre-registrations sealed before it): the mixture e-process of
 *   `createEProcess` on d_t − δ with the symmetric bound c + δ.
 */
export const createImprovementEProcess = (
  preregistration: Pick<Preregistration, 'minimumEffect' | 'metric' | 'promotionRule'>
): ImprovementEProcess => {
  const { alpha, anytimeValid } = preregistration.promotionRule
  const delta = preregistration.minimumEffect
  const bound = preregistration.metric.differenceBound
  if (anytimeValid === undefined) {
    const process = createEProcess({ bound: bound + delta })
    return {
      update: round => void process.update(round.scoreDifference - delta),
      get maxValue() {
        return process.maxValue
      },
      get rejects() {
        return process.rejectsAt(alpha)
      },
    }
  }
  const process = createPredictableBettingEProcess({ alpha, ...anytimeValid })
  return {
    update: round =>
      void process.update(
        round.scoreDifference - delta,
        Math.min(bound, round.lossBound ?? bound) + delta
      ),
    get maxValue() {
      return process.maxValue
    },
    get rejects() {
      return process.rejectsAt(alpha)
    },
  }
}

const forecastStatisticalChecks = (
  preregistration: Preregistration,
  rounds: readonly TimedRound<ForecastRound>[]
): GateCheck[] => {
  const { alpha, minEffectiveResolutions, maxCalibrationDegradation, minEconomicEffect } =
    preregistration.promotionRule
  const delta = preregistration.minimumEffect
  const bound = preregistration.metric.differenceBound
  const horizon = preregistration.horizonPeriods
  const differences = rounds.map(round => round.scoreDifference)
  const windows = rounds.map(round => ({
    issuedAt: round.issuedMs,
    resolvedAt: round.resolvedMs,
    value: round.scoreDifference,
  }))

  // Anytime-valid tests on non-overlapping rounds, in resolution order: each
  // forecast was issued after the previous one resolved, as the supermartingale needs.
  const sequence = nonOverlappingSubset(windows).map(index => rounds[index] as ForecastRound)
  const improvement = createImprovementEProcess(preregistration)
  const harm = createEProcess({ bound })
  for (const round of sequence) {
    improvement.update(round)
    harm.update(-round.scoreDifference)
  }
  const threshold = 1 / alpha
  // Stopping a harmful model early is not a promotion: it may use the family's level, not the
  // slot's, so a ledger's small α does not keep a clearly worse model running for years.
  const harmAlpha = preregistration.promotionRule.familyWise?.familyAlpha ?? alpha

  const effective =
    rounds.length === 0 ? 0 : effectiveResolutions({ resolutions: windows, horizon }).effective
  const meanDifference = mean(differences)
  const test = dieboldMarianoTest({ differences: differences.map(value => value - delta), horizon })

  const checks: GateCheck[] = [
    check(
      'not_significantly_worse',
      !harm.rejectsAt(harmAlpha),
      finiteEValue(harm.maxValue),
      1 / harmAlpha,
      'e-process for H0: E[d] ≥ 0 (the model is at least as good as the benchmark); crossing 1/α (the family level under a ledger) rejects the model.'
    ),
    check(
      'effective_resolutions',
      effective >= minEffectiveResolutions,
      effective,
      minEffectiveResolutions,
      `${format(effective)} effective resolutions out of ${rounds.length} rounds (non-overlapping windows and autocorrelation).`
    ),
    check(
      'mean_score_improvement',
      meanDifference !== null && meanDifference > delta,
      meanDifference,
      delta,
      `Mean improvement of ${preregistration.metric.name} over ${preregistration.benchmark} must exceed the minimum effect.`
    ),
    check(
      'diebold_mariano',
      test !== null && test.pValueGreater < alpha,
      test === null ? null : test.pValueGreater,
      alpha,
      test === null
        ? 'Diebold–Mariano statistic undefined (too few rounds or no variance).'
        : `HLN-corrected DM test of H0: E[d] ≤ ${delta}, one-sided p-value at lag ${test.lag} (${test.kernel} kernel).`
    ),
    check(
      'e_process',
      improvement.rejects,
      finiteEValue(improvement.maxValue),
      threshold,
      preregistration.promotionRule.anytimeValid === undefined
        ? `e-process for H0: E[d] ≤ ${delta} on ${sequence.length} non-overlapping rounds; promotion needs 1/α.`
        : `Anytime-valid e-process (predictable loss bounds, plug-in bets) for H0: E[d | issue] ≤ ${delta} on ${sequence.length} non-overlapping rounds; promotion needs 1/α, the only sequential evidence of this rule.`
    ),
  ]
  const design = preregistration.promotionRule.groupSequential
  if (design !== undefined) {
    const looks = groupSequentialLooks({
      rounds,
      looks: design.looks,
      alpha,
      minimumEffect: delta,
      horizonPeriods: horizon,
    })
    const crossed = looks.find(look => look.crossed)
    checks.push(
      check(
        'group_sequential',
        crossed !== undefined,
        looks.length,
        design.looks.length,
        looks.length === 0
          ? `No look reached yet (first at ${valueAt(design.looks, 0)} non-overlapping resolutions).`
          : `Looks reached: ${looks
              .map(
                look =>
                  `${look.target} → p ${look.pValue === null ? 'undefined' : look.pValue.toExponential(2)} vs ${look.level.toExponential(2)}${look.crossed ? ' (crossed)' : ''}`
              )
              .join('; ')}. H0: E[d] ≤ ${delta}; Pocock-type spending, increments summing to α.`
      )
    )
  }

  if (rounds.length === 0) {
    checks.push(
      check(
        'calibration_not_degraded',
        false,
        null,
        maxCalibrationDegradation,
        'No resolved round.'
      )
    )
  } else {
    const outcomes = rounds.map(round => round.outcome)
    const seed = Number.parseInt(hashPreregistration(preregistration).slice(0, 8), 16)
    const degradation =
      excessMiscalibration(
        rounds.map(round => round.modelProbability),
        outcomes,
        seed
      ) -
      excessMiscalibration(
        rounds.map(round => round.benchmarkProbability),
        outcomes,
        seed
      )
    checks.push(
      check(
        'calibration_not_degraded',
        degradation <= maxCalibrationDegradation,
        degradation,
        maxCalibrationDegradation,
        'Excess CORP miscalibration (MCB minus its mean under calibration) of the model minus that of the benchmark.'
      )
    )
  }

  const economic = mean(rounds.map(round => round.economicValue))
  checks.push(
    check(
      'economic_effect',
      economic !== null && economic >= minEconomicEffect,
      economic,
      minEconomicEffect,
      minEconomicEffect === 0
        ? 'Not assessed by this gate (threshold 0): economic value belongs to the decision and strategy gates.'
        : 'Mean economic value per round of acting on the model rather than the benchmark.'
    )
  )

  const parts = preregistration.promotionRule.stabilitySubperiods
  const chronological = rounds
    .toSorted((left, right) => left.resolvedMs - right.resolvedMs)
    .map(round => round.scoreDifference)
  const means = chronological.length >= parts ? subperiodMeans(chronological, parts) : []
  const weakest = means.length === 0 ? null : Math.min(...means)
  checks.push(
    check(
      'sign_stability',
      weakest !== null && weakest > 0,
      weakest,
      0,
      `Smallest mean improvement over ${parts} consecutive subperiods; every one must be positive.`
    )
  )
  return checks
}

/**
 * Forecast promotion gate: the model's forecasts must beat the benchmark's on
 * the pre-registered proper score, prospectively, by more than the minimum
 * effect, with enough effective resolutions, without degrading calibration,
 * with the registered economic effect (none for a statistical forecast gate:
 * its threshold is then 0) and a stable sign, inside the stopping rule.
 *
 * Its PROMOTE means IMPROVED PROBABILISTIC FORECASTING and nothing more. It is
 * not a claim of better portfolio decisions (the shadow scoreboard and the
 * decision gate) nor of net alpha (only `evaluateStrategyPromotion`, net of
 * costs and taxes, with DSR and PBO, can make that claim). Checks:
 *
 * - integrity: hash, prospective rounds (issued after registeredAt and the
 *   dataset watermark), no leakage, no survivorship bias;
 * - `not_significantly_worse`: e-process on −d_t (H0: E[d] ≥ 0) has not
 *   reached 1/α;
 * - `effective_resolutions` ≥ minEffectiveResolutions (`effectiveResolutions`);
 * - `mean_score_improvement`: d̄ > δ;
 * - `diebold_mariano`: one-sided p-value of the HLN-corrected DM test on
 *   d_t − δ (lag h − 1) below α;
 * - `e_process`: the betting e-process on d_t − δ over the non-overlapping
 *   rounds has reached 1/α (`createImprovementEProcess`: predictable loss
 *   bounds and plug-in bets under `anytimeValid`, the symmetric bound c + δ
 *   otherwise). The household e-process tests E[d] ≤ 0 and ignores δ;
 *   shifting by δ makes H0: E[d] ≤ δ, so a tiny but persistent improvement
 *   cannot be promoted as if it were the registered effect;
 * - `group_sequential` (legacy registrations only): see `groupSequential`;
 * - `calibration_not_degraded`: excess MCB(model) − excess MCB(benchmark)
 *   ≤ tolerance, each MCB net of its expectation under calibration;
 * - `economic_effect`: mean economic value ≥ minEconomicEffect;
 * - `sign_stability`: the mean of d_t is positive in each of the k
 *   consecutive subperiods;
 * - `stopping_rule`: neither maxResolutions nor maxDurationDays exceeded;
 *   once either is reached without promotion, the verdict is REJECT.
 *
 * Throws `RangeError` for an invalid pre-registration or evidence (for
 * example a score difference outside the registered bound).
 */
export const evaluateForecastPromotion = (
  preregistration: Preregistration,
  evidence: ForecastEvidence
): GateEvaluation => {
  validatePreregistration(preregistration)
  const rounds = validateForecastEvidence(evidence, preregistration.metric.differenceBound)
  const latest = rounds.length === 0 ? null : Math.max(...rounds.map(round => round.resolvedMs))
  const checks = [
    ...integrityChecks(preregistration, rounds, evidence),
    stoppingCheck(preregistration, rounds.length, latest),
    ...forecastStatisticalChecks(preregistration, rounds),
  ]
  return { verdict: verdictOf(checks), checks }
}

/**
 * Maximum drawdown of the wealth path W_t = Π_{s ≤ t} (1 + r_s), W_0 = 1:
 * max_t (1 − W_t / max_{s ≤ t} W_s), a fraction of the running peak
 * (Magdon-Ismail & Atiya, "Maximum drawdown", Risk 17(10), 2004). Returns
 * must be ≥ −1.
 */
export const maxDrawdown = (returns: readonly number[]): number => {
  let wealth = 1
  let peak = 1
  let worst = 0
  for (const value of returns) {
    assertFinite(value, 'return')
    if (value < -1) {
      throw new RangeError(`A simple return cannot be below −1 (received ${value}).`)
    }
    wealth *= 1 + value
    peak = Math.max(peak, wealth)
    worst = Math.max(worst, 1 - wealth / peak)
  }
  return worst
}

/**
 * Historical expected shortfall at level 1 − p (default 95 %): minus the mean
 * of the ⌈p·n⌉ worst returns, a positive number for a loss (Acerbi & Tasche,
 * "On the coherence of expected shortfall", J. Banking & Finance 26(7), 2002).
 */
export const historicalExpectedShortfall = (
  returns: readonly number[],
  tailProbability = 0.05
): number => {
  if (returns.length === 0) {
    throw new RangeError('returns must not be empty.')
  }
  assertOpenUnitInterval(tailProbability, 'tailProbability')
  for (const value of returns) {
    assertFinite(value, 'return')
  }
  const tail = returns
    .toSorted((left, right) => left - right)
    .slice(0, Math.ceil(tailProbability * returns.length))
  return -(mean(tail) ?? 0)
}

/**
 * Sample variance (n − 1) across the configurations of the trial matrix of
 * their per-period Sharpe ratios; constant columns are left out. Null with
 * fewer than two usable configurations.
 */
const trialSharpeVarianceOf = (performance: StrategyEvidence['trialPerformance']) => {
  const configurations = performance[0]?.length ?? 0
  const sharpes: number[] = []
  for (let column = 0; column < configurations; column += 1) {
    const statistics = sharpeRatioStatistics(performance.map(row => valueAt(row, column)))
    if (statistics !== null) {
      sharpes.push(statistics.sharpe)
    }
  }
  if (sharpes.length < 2) {
    return null
  }
  const average = mean(sharpes) ?? 0
  return sharpes.reduce((total, value) => total + (value - average) ** 2, 0) / (sharpes.length - 1)
}

const validateStrategyEvidence = (evidence: StrategyEvidence) => {
  const decisions = timeRounds(evidence.decisions, 'decision')
  for (const decision of decisions) {
    assertFinite(decision.grossValue, 'grossValue')
    assertFinite(decision.netOfFeesValue, 'netOfFeesValue')
    assertFinite(decision.netOfTaxesValue, 'netOfTaxesValue')
  }
  if (evidence.strategyReturns.length !== evidence.benchmarkReturns.length) {
    throw new RangeError('strategyReturns and benchmarkReturns must be aligned.')
  }
  assertPositiveInteger(evidence.totalTrials, 'totalTrials')
  assertNonNegative(evidence.trialSharpeVariance, 'trialSharpeVariance')
  return decisions.sort((left, right) => left.issuedMs - right.issuedMs)
}

/**
 * Strategy promotion gate: forecast value AND decision value AND positive
 * value net of fees AND net of taxes AND under stressed costs AND acceptable
 * risk AND no backtest overfitting, inside the stopping rule. Its PROMOTE is
 * the only verdict that may be reported as demonstrated net alpha. On top of
 * the integrity checks:
 *
 * - `forecast_value`: `evaluateForecastPromotion` on the forecast evidence
 *   returns PROMOTE;
 * - `decision_value`: mean gross decision value > 0 with a one-sided
 *   HLN-corrected DM p-value below α (lag h − 1);
 * - `net_of_fees`: mean value after fees > 0;
 * - `net_of_taxes`: mean value after fees and taxes > 0 and ≥ minEconomicEffect;
 * - `cost_stress`: the mean value after taxes stays > 0 when fees and slippage
 *   are `costStressMultiplier` (default 2) times the pre-registered cost model
 *   (taxes unchanged, which can only overstate the stressed value's costs);
 * - `max_drawdown`: MDD(strategy) ≤ MDD(benchmark) + maxDrawdownExcess;
 * - `expected_shortfall`: ES95(strategy) ≤ ES95(benchmark) + maxExpectedShortfallExcess;
 * - `deflated_sharpe`: DSR ≥ minDeflatedSharpe with N = max(total trials in
 *   the registry, size of the pre-registered search grid, columns of the
 *   trial matrix): every trial counts, failed ones included; the cross-trial
 *   Sharpe variance is the larger of the registry's and the trial matrix's
 *   (same period as the strategy returns), so neither can switch deflation off;
 * - `backtest_overfitting`: CSCV PBO of the trial matrix ≤ maxBacktestOverfitting
 *   (a single trial involves no selection and passes with PBO 0; a matrix
 *   CSCV cannot read fails the check);
 * - `not_significantly_worse` of the forecast gate, which stays fatal;
 * - `stopping_rule` over forecast and decision rounds.
 */
export const evaluateStrategyPromotion = (
  preregistration: StrategyPreregistration,
  evidence: StrategyEvidence
): GateEvaluation => {
  validatePreregistration(preregistration)
  const rule = preregistration.strategyRule
  if (rule === undefined) {
    throw new RangeError('A strategy gate needs a pre-registered strategyRule.')
  }
  const forecastRounds = validateForecastEvidence(
    evidence.forecast,
    preregistration.metric.differenceBound
  )
  const decisions = validateStrategyEvidence(evidence)
  const { alpha, minEconomicEffect } = preregistration.promotionRule
  const allRounds = [...forecastRounds, ...decisions]
  const latest =
    allRounds.length === 0 ? null : Math.max(...allRounds.map(round => round.resolvedMs))

  const forecast = evaluateForecastPromotion(preregistration, evidence.forecast)
  const failedForecastChecks = forecast.checks.filter(item => !item.passed).map(item => item.id)

  const gross = decisions.map(decision => decision.grossValue)
  const grossMean = mean(gross)
  const decisionTest = dieboldMarianoTest({
    differences: gross,
    horizon: preregistration.horizonPeriods,
  })
  const netOfFees = mean(decisions.map(decision => decision.netOfFeesValue))
  const netOfTaxes = mean(decisions.map(decision => decision.netOfTaxesValue))
  // Fees and slippage of the pre-registered cost model are gross − net of fees; stressed
  // costs come on top of the net-of-taxes value, with taxes left unchanged (conservative).
  const stress = rule.costStressMultiplier ?? DEFAULT_COST_STRESS_MULTIPLIER
  const stressed = mean(
    decisions.map(
      decision =>
        decision.netOfTaxesValue - (stress - 1) * (decision.grossValue - decision.netOfFeesValue)
    )
  )

  const hasReturns = evidence.strategyReturns.length > 0
  const drawdownExcess = hasReturns
    ? maxDrawdown(evidence.strategyReturns) - maxDrawdown(evidence.benchmarkReturns)
    : null
  const shortfallExcess = hasReturns
    ? historicalExpectedShortfall(evidence.strategyReturns) -
      historicalExpectedShortfall(evidence.benchmarkReturns)
    : null

  const configurations = evidence.trialPerformance[0]?.length ?? 0
  const trials = Math.max(
    evidence.totalTrials,
    searchSpaceSize(preregistration.hyperparameterSearchSpace),
    configurations
  )
  // The registry's cross-trial variance cannot be smaller than the one the trial matrix shows.
  const matrixVariance = trialSharpeVarianceOf(evidence.trialPerformance)
  const sharpeVariance = Math.max(evidence.trialSharpeVariance, matrixVariance ?? 0)
  const statistics = sharpeRatioStatistics(evidence.strategyReturns)
  const deflated =
    statistics === null
      ? null
      : deflatedSharpeRatio({
          sharpe: statistics.sharpe,
          observations: statistics.observations,
          trials,
          sharpeVariance,
          skewness: statistics.skewness,
          kurtosis: statistics.kurtosis,
        })

  let overfitting: number | null
  let overfittingDetail: string
  if (configurations >= 2) {
    try {
      overfitting = probabilityOfBacktestOverfitting({
        performance: evidence.trialPerformance,
        splits: rule.cscvSplits,
      }).probability
      overfittingDetail = `CSCV with S = ${rule.cscvSplits} over ${configurations} configurations.`
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error
      }
      // A trial matrix CSCV cannot read (too short, a constant non-zero column) is not evidence.
      overfitting = null
      overfittingDetail = `PBO cannot be measured on this trial matrix: ${error.message}`
    }
  } else if (trials === 1) {
    overfitting = 0
    overfittingDetail = 'A single trial: no selection, nothing to overfit.'
  } else {
    overfitting = null
    overfittingDetail = `${trials} trials were run but the trial matrix has ${configurations} configuration(s): PBO cannot be measured.`
  }

  // A forecast significantly worse than the benchmark ends the strategy experiment too.
  const forecastHarm = forecast.checks.filter(item => item.id === 'not_significantly_worse')

  const checks: GateCheck[] = [
    ...integrityChecks(preregistration, allRounds, evidence.forecast),
    stoppingCheck(preregistration, Math.max(forecastRounds.length, decisions.length), latest),
    ...forecastHarm,
    check(
      'forecast_value',
      forecast.verdict === 'PROMOTE',
      forecast.verdict,
      'PROMOTE',
      failedForecastChecks.length === 0
        ? 'The forecast gate passed.'
        : `Forecast checks not passed: ${failedForecastChecks.join(', ')}.`
    ),
    check(
      'decision_value',
      grossMean !== null &&
        grossMean > 0 &&
        decisionTest !== null &&
        decisionTest.pValueGreater < alpha,
      decisionTest === null ? null : decisionTest.pValueGreater,
      alpha,
      `Mean gross decision value ${format(grossMean)} over ${decisions.length} decisions; one-sided DM p-value must be below α.`
    ),
    check(
      'net_of_fees',
      netOfFees !== null && netOfFees > 0,
      netOfFees,
      0,
      `Mean decision value after the ${preregistration.costModel} cost model.`
    ),
    check(
      'net_of_taxes',
      netOfTaxes !== null && netOfTaxes > 0 && netOfTaxes >= minEconomicEffect,
      netOfTaxes,
      Math.max(0, minEconomicEffect),
      `Mean decision value after fees and the ${preregistration.taxModel} tax model.`
    ),
    check(
      'cost_stress',
      stressed !== null && stressed > 0,
      stressed,
      0,
      `Mean decision value after taxes with fees and slippage at ${stress}× the ${preregistration.costModel} cost model: an edge that an underestimated cost model would erase is not promoted.`
    ),
    check(
      'max_drawdown',
      drawdownExcess !== null && drawdownExcess <= rule.maxDrawdownExcess,
      drawdownExcess,
      rule.maxDrawdownExcess,
      'Maximum drawdown of the strategy minus that of the benchmark.'
    ),
    check(
      'expected_shortfall',
      shortfallExcess !== null && shortfallExcess <= rule.maxExpectedShortfallExcess,
      shortfallExcess,
      rule.maxExpectedShortfallExcess,
      '95 % historical expected shortfall of the strategy minus that of the benchmark.'
    ),
    check(
      'deflated_sharpe',
      deflated !== null && deflated >= rule.minDeflatedSharpe,
      deflated,
      rule.minDeflatedSharpe,
      `Deflated Sharpe Ratio with N = ${trials} trials (registry ${evidence.totalTrials}, grid ${searchSpaceSize(preregistration.hyperparameterSearchSpace)}, matrix ${configurations}) and V[SR] = ${format(sharpeVariance)} (registry ${format(evidence.trialSharpeVariance)}, matrix ${format(matrixVariance)}).`
    ),
    check(
      'backtest_overfitting',
      overfitting !== null && overfitting <= rule.maxBacktestOverfitting,
      overfitting,
      rule.maxBacktestOverfitting,
      overfittingDetail
    ),
  ]
  return { verdict: verdictOf(checks), checks }
}
