import { REFERENCE_MODEL_CONFIG } from '../../forecast/market/models/reference'
import type {
  AggregatedForecast,
  EvidenceLevel,
  ReturnDistribution,
} from '../../forecast/market/types'
/**
 * Meta Decision Engine contracts (alphafabric/01_DESIGN.md AF-06). The Wealth
 * Core (`runCoreDecision`) proposes and constrains; the meta engine builds the
 * complete CandidateSet before any selection, scores every candidate on one
 * shared scenario cube after fees and taxes, compares the best one to doing
 * nothing, and keeps every serious rejected candidate as a shadow decision.
 */
import type { CostModel } from '../../market/costs'
import type { RegimeState } from '../../regime/types'
import type { TaxRuleSet } from '../../tax/rules'
import type { AssetClass, DecisionAction, DecisionInput, DecisionOutput, Wrapper } from '../types'

/** 2.0: robust selection rule (parameter draws, model views, downside limit, explicit abstention). */
export const META_ENGINE_VERSION = 'meta-engine-2.0.0'

/** A primitive action: what, where, how much, when. */
export type PrimitiveAction = {
  readonly action: DecisionAction
  readonly book: 'core' | 'satellite'
  readonly instrumentId: string | null
  readonly instrumentName: string | null
  /** Account the money goes to (buy, park) or comes from (sell). */
  readonly accountId: string
  readonly wrapper: Wrapper
  /** Funding account of a buy or park (null for a sale). */
  readonly fundingAccountId: string | null
  readonly amountEur: number
  readonly timing: 'now' | 'staged_3_months' | 'before_deadline'
  /** Account to open first (e.g. a LEP the household is eligible for). */
  readonly opensAccount: boolean
}

export type CandidateKind =
  | 'DO_NOTHING'
  | 'KEEP_CASH'
  | 'PARK_DEFENSIVE'
  | 'CORE_PLAN'
  | 'CORE_PLAN_HALF'
  | 'STAGED_PLAN'
  | 'ALT_WRAPPER'
  | 'HOLD'
  | 'CORE_ACTION'
  | 'HALF_ACTION'
  | 'SATELLITE'

export type CandidateOrigin =
  | 'baseline'
  | 'wealth_core'
  | 'meta'
  | 'satellite_promoted'
  | 'satellite_shadow'

export type Candidate = {
  readonly id: string
  /** The money or the line the candidate competes for: candidates of one resource exclude each other. */
  readonly resource: string
  readonly kind: CandidateKind
  readonly origin: CandidateOrigin
  readonly label: string
  readonly primitives: readonly PrimitiveAction[]
  /** Hard-constraint violations found before scoring (empty when feasible). */
  readonly violations: readonly string[]
  /** The resource cannot stay as it is (regulatory exit, buffer deficit). */
  readonly mandatory: boolean
  /** Wealth Core recommendation ids this candidate carries. */
  readonly coreRecommendationIds: readonly string[]
}

export type CandidateMetrics = {
  readonly horizon: string
  readonly meanWealthEur: number
  readonly certaintyEquivalentEur: number
  readonly deltaCeEur: number
  readonly deltaCeStdErrEur: number
  readonly cvar95Eur: number
  readonly probLoss: number
  readonly probBelowGoal: number | null
}

/**
 * What stops an action besides the minimum gain: the binding constraint of a
 * candidate that was not retained (`none` when it passed).
 */
export type RobustnessBinding = 'none' | 'minimum_gain' | 'parameters' | 'models' | 'tail'

/**
 * The candidate's gain over doing nothing at the decision horizon under the
 * economic uncertainty (parameter draws and plausible model views), next to
 * the simulation's own numerical error.
 */
export type CandidateRobustness = {
  readonly horizon: string
  /** ΔCE under the predictive distribution (every parameter draw pooled). */
  readonly predictiveDeltaCeEur: number
  /** Lower and upper `quantile` of ΔCE across parameter draws. */
  readonly parameterLowerEur: number
  readonly parameterUpperEur: number
  /** Lowest ΔCE under a plausible forecast model (null when no model view applies). */
  readonly worstModel: { readonly modelId: string; readonly deltaCeEur: number } | null
  /** min(parameter lower quantile, worst plausible model). */
  readonly robustLowerEur: number
  /** Lower `quantile` of the CVaR 95 % across parameter draws (pessimistic plausible tail). */
  readonly downsideCvar95Eur: number
  /** significanceMultiplier × Monte Carlo standard error: vanishes as N grows. */
  readonly numericalMarginEur: number
  /** predictive − robust lower: does not vanish as N grows. */
  readonly uncertaintyMarginEur: number
  /** minimum gain + max(uncertainty margin, numerical margin): never below the economic margin. */
  readonly thresholdEur: number
  readonly binding: RobustnessBinding
}

export type CandidateEvaluation = Candidate & {
  readonly immediateCostEur: number
  readonly feesEur: number
  readonly taxesEur: number
  readonly metrics: readonly CandidateMetrics[]
  readonly status: 'selected' | 'rejected' | 'infeasible'
  readonly rejectionReason: string | null
  /** Null under the plug-in rule (research comparison only); absent on episodes of meta-engine 1.x. */
  readonly robustness?: CandidateRobustness | null
}

/**
 * An explicit abstention: an option showed an expected gain above the minimum
 * but the gain did not survive the economic uncertainty, so the resource stays
 * as it is and the reason is said.
 */
export type DecisionAbstention = {
  readonly resource: string
  readonly candidateId: string
  readonly candidateLabel: string
  readonly code: 'PARAMETER_UNCERTAINTY' | 'MODEL_DISAGREEMENT' | 'TAIL_RISK'
  readonly reason: string
  readonly predictiveDeltaCeEur: number
  readonly robustLowerEur: number
  readonly thresholdEur: number
  /** The policy's minimum gain the robust lower bound had to clear. */
  readonly minimumGainEur: number
}

/** `forecast_short_history`: the instrument's own forecast, from the short-history reference M0s (one year). */
export type ForecastSource =
  | 'forecast'
  | 'forecast_short_history'
  | 'proxy'
  | 'class_prior'
  | 'deterministic'

export type ShadowDecision = {
  readonly candidateId: string
  readonly resource: string
  readonly kind: CandidateKind
  readonly reason: string
  readonly deltaCeEur: number | null
  readonly primitives: readonly PrimitiveAction[]
}

export type MetaDecision = {
  readonly version: string
  readonly horizons: readonly string[]
  readonly scenarioCount: number
  readonly seed: number
  readonly riskAversion: {
    readonly value: number
    readonly source: 'override' | 'implied_by_policy' | 'default'
  }
  readonly initialWealthEur: number
  /** After-tax liquidation value today: the W0 of every scenario metric. */
  readonly initialNetWealthEur: number
  readonly candidates: readonly CandidateEvaluation[]
  readonly selected: readonly CandidateEvaluation[]
  /** The selection rule and the uncertainty it accounted for (absent on episodes of meta-engine 1.x). */
  readonly rule?: {
    readonly kind: 'robust' | 'plug_in'
    /** Lower quantile the gain must hold at (null under the plug-in rule). */
    readonly quantile: number | null
    readonly parameterDraws: number
    /** Forecast models whose view could veto an action. */
    readonly plausibleModels: readonly string[]
    readonly statement: string
  }
  readonly plan: {
    readonly primitives: readonly PrimitiveAction[]
    readonly metrics: readonly CandidateMetrics[]
    readonly immediateCostEur: number
    readonly riskGate: { readonly passed: boolean; readonly detail: string }
    readonly robustness?: CandidateRobustness | null
  }
  readonly doNothing: readonly CandidateMetrics[]
  readonly shadow: readonly ShadowDecision[]
  /** Explicit abstentions (absent on episodes of meta-engine 1.x). */
  readonly abstentions?: readonly DecisionAbstention[]
  readonly evidence: {
    readonly level: EvidenceLevel
    readonly alphaTiltApplied: boolean
    readonly statement: string
  }
  readonly forecastSources: Readonly<Record<string, ForecastSource>>
  readonly issues: readonly string[]
}

export type SatelliteSignal = {
  readonly strategyId: string
  readonly instrumentId: string
  /** Expected annual excess return implied by the strategy (sign = direction). */
  readonly expectedExcess: number
  readonly evidenceLevel: EvidenceLevel
  /** Promotion weight in [0, 1] from governance (0 when not promoted). */
  readonly weight: number
}

export type VehicleChoice = {
  readonly instrumentId: string
  readonly name: string
  readonly assetClass: string
  readonly peaEligible: boolean
}

/** A forecast model's view of some instruments: distributions by instrument and decision horizon label. */
export type ModelView = {
  readonly modelId: string
  readonly evidenceLevel: EvidenceLevel
  readonly distributions: ReadonlyMap<string, ReadonlyMap<string, ReturnDistribution>>
}

export type RobustnessConfig = {
  /** The gain must clear the minimum gain at this lower quantile of the parameter draws. */
  readonly quantile: number
  /** Parameter draws (rounded up to an even count: antithetic pairs). */
  readonly parameterDraws: number
  /**
   * Standard deviation of the annual log excess return by asset class. Defaults to the
   * reference model's prior standard deviations: an upper bound of its posterior (the
   * stored forecasts do not carry the history length that would tighten it).
   */
  readonly premiumSd: Readonly<Partial<Record<AssetClass, number>>>
  /** Log standard deviation of the volatility level, common to every risky instrument. */
  readonly volatilityLogSd: number
  /** Evidence levels of a forecast model whose view can veto (never tilt) an action. */
  readonly plausibleEvidence: readonly EvidenceLevel[]
}

export const DEFAULT_ROBUSTNESS_CONFIG: RobustnessConfig = {
  quantile: 0.1,
  parameterDraws: 32,
  premiumSd: REFERENCE_MODEL_CONFIG.premiumPriorSd,
  // Ten-year rolling volatility of a world equity index spans about 12-20 %: ±15 % in log.
  volatilityLogSd: 0.15,
  plausibleEvidence: ['BACKTEST_ONLY', 'SHADOW', 'PROMOTED'],
}

export type MetaEngineConfig = {
  readonly scenarioCount: number
  readonly seed: number
  /** Numerical margin: ΔCE must exceed this many Monte Carlo standard errors. */
  readonly significanceMultiplier: number
  /**
   * Economic uncertainty the selection accounts for. Null restores the plug-in rule
   * (minimum gain or two standard errors), kept only to reproduce the robustness study.
   */
  readonly robustness: RobustnessConfig | null
  readonly riskAversionOverride: number | null
  /** Bounds of an implied risk aversion. */
  readonly riskAversionBounds: { readonly min: number; readonly max: number }
  /** Served rate of euro funds net of fees (assumption, used only for euro-fund holdings). */
  readonly euroFundRate: number
}

export const DEFAULT_META_ENGINE_CONFIG: MetaEngineConfig = {
  scenarioCount: 10_000,
  seed: 20_261_021,
  significanceMultiplier: 2,
  robustness: DEFAULT_ROBUSTNESS_CONFIG,
  riskAversionOverride: null,
  riskAversionBounds: { min: 1.5, max: 10 },
  euroFundRate: 0.025,
}

export type MetaDecisionInput = {
  readonly core: { readonly input: DecisionInput; readonly output: DecisionOutput }
  /** Aggregated forecasts by instrument, one per horizon label (same labels for every instrument). */
  readonly forecasts: ReadonlyMap<string, ReadonlyMap<string, AggregatedForecast>>
  readonly horizons: ReadonlyArray<{ readonly label: string; readonly years: number }>
  /** Copula correlation of the forecast instruments. */
  readonly correlation: {
    readonly instrumentIds: readonly string[]
    readonly matrix: ReadonlyArray<ArrayLike<number>>
  }
  /** Instruments without a forecast, mapped to a forecast instrument with extra idiosyncratic volatility. */
  readonly proxies: ReadonlyMap<
    string,
    { readonly proxyId: string; readonly extraAnnualVolatility: number }
  >
  /** Investable vehicles by wrapper and asset class (existing lines are preferred to these). */
  readonly vehicles: ReadonlyArray<VehicleChoice & { readonly wrappers: readonly Wrapper[] }>
  readonly regime: RegimeState | null
  readonly costModel: CostModel
  /** Fee schedule id per venue id (`trade_republic`, `ibkr`, …). */
  readonly feeScheduleOfVenue: Readonly<Record<string, string>>
  readonly taxRuleSet: TaxRuleSet
  readonly satellite: {
    readonly promoted: readonly SatelliteSignal[]
    readonly shadow: readonly SatelliteSignal[]
  }
  /** Other forecast models' views: they can only veto an action, never tilt one. */
  readonly modelViews?: readonly ModelView[]
  readonly config: MetaEngineConfig
}
