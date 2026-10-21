import type { AggregatedForecast, EvidenceLevel } from '../../forecast/market/types'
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
import type { DecisionAction, DecisionInput, DecisionOutput, Wrapper } from '../types'

export const META_ENGINE_VERSION = 'meta-engine-1.0.0'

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

export type CandidateEvaluation = Candidate & {
  readonly immediateCostEur: number
  readonly feesEur: number
  readonly taxesEur: number
  readonly metrics: readonly CandidateMetrics[]
  readonly status: 'selected' | 'rejected' | 'infeasible'
  readonly rejectionReason: string | null
}

export type ForecastSource = 'forecast' | 'proxy' | 'class_prior' | 'deterministic'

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
  readonly plan: {
    readonly primitives: readonly PrimitiveAction[]
    readonly metrics: readonly CandidateMetrics[]
    readonly immediateCostEur: number
    readonly riskGate: { readonly passed: boolean; readonly detail: string }
  }
  readonly doNothing: readonly CandidateMetrics[]
  readonly shadow: readonly ShadowDecision[]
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

export type MetaEngineConfig = {
  readonly scenarioCount: number
  readonly seed: number
  /** ΔCE must exceed this many standard errors (and the policy minimum gain). */
  readonly significanceMultiplier: number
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
  readonly config: MetaEngineConfig
}
