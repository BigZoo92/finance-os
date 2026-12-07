/**
 * Core decision engine contracts (docs/finance-os-intelligence/05 §10-§12).
 * Inputs are a point-in-time snapshot already valued in EUR; the engine is
 * pure and deterministic: the same input always yields the same output.
 */

export type Wrapper =
  | 'PEA'
  | 'PEA_PME'
  | 'CTO'
  | 'CRYPTO'
  | 'LIVRET_A'
  | 'LDDS'
  | 'LEP'
  | 'ASSURANCE_VIE'
  | 'PER'
  | 'CURRENT'
  | 'SAVINGS_OTHER'
  | 'OTHER'

export type AssetClass =
  | 'equity'
  | 'bond'
  | 'money_market'
  | 'euro_fund'
  | 'cash'
  | 'crypto'
  | 'stablecoin'
  | 'real_estate'
  | 'other'
  | 'unclassified'

export type DecisionAction =
  | 'CONTRIBUTE'
  | 'BUY'
  | 'ADD'
  | 'HOLD'
  | 'WAIT'
  | 'REDUCE'
  | 'SELL'
  | 'REBALANCE'
  | 'DE_RISK'
  | 'RAISE_CASH'
  | 'PARK'
  | 'MOVE'
  | 'HARVEST'
  | 'ABSTAIN'
  | 'REVIEW'
  | 'CANCEL'

export type AbstentionCode =
  | 'DATA_QUALITY_TOO_LOW'
  | 'OUT_OF_DISTRIBUTION'
  | 'MODEL_DISAGREEMENT'
  | 'REGIME_BREAK'
  | 'NO_DEMONSTRATED_EDGE'
  | 'WAIT_FOR_EVENT'
  | 'INSUFFICIENT_EVIDENCE'
  /** The best option would worsen a plausible extreme loss beyond the declared tolerance. */
  | 'TAIL_RISK'

export type DecisionAccount = {
  id: string
  wrapper: Wrapper
  displayName: string
  venueId: string | null
  /** PEA / assurance-vie clock; null when unknown. */
  openedAt: string | null
  /** True when orders on this account can only be placed by the owner (PEA at Trade Republic). */
  humanExecutionOnly: boolean
}

export type DecisionHolding = {
  accountId: string
  instrumentId: string
  name: string
  isin: string | null
  assetClass: AssetClass
  /** Broad, diversified index fund: exempt from the single-line cap. */
  isBroadIndex: boolean
  peaEligible: boolean | null
  quantity: number
  /** Market value in EUR; null when no usable price exists (never 0). */
  valueEur: number | null
  /** Acquisition cost in EUR (PMP for a CTO line); null when unknown. */
  costBasisEur: number | null
  unitPriceEur: number | null
  priceAsOf: string | null
  /** Who declared the asset class (absent in fixtures); informational, never read by the engine. */
  classificationSource?: 'owner' | 'provider' | 'seed' | 'inferred'
}

export type DecisionGoal = {
  id: string
  name: string
  targetAmountEur: number
  currentAmountEur: number
  targetDate: string | null
}

export type HouseholdInput = {
  /** Essential monthly spending in EUR; null when unknown (liquidity actions abstain). */
  essentialMonthlySpendEur: number | null
  monthlyNetIncomeEur: number | null
  incomeStability: 'stable' | 'variable' | 'irregular' | null
  bufferMonthsOverride: number | null
  maxDrawdownTolerance: number | null
  marginalTaxRate: number | null
  lepEligible: boolean | null
}

export type PolicyInput = {
  id: number | null
  /** Target weights of the invested core by asset class (sum 1). */
  coreTargets: Partial<Record<AssetClass, number>>
  bands: Partial<Record<AssetClass, number>>
  singleLineCap: number
  singleLineBand: number
  cryptoCap: number
  satelliteCap: number
  minActionGainEur: number
  approvedBy: 'owner' | 'seed'
}

export type RuleValue<T> = { value: T; stale: boolean; source: string }

export type RulesInput = {
  livretARate: RuleValue<number> | null
  lddsRate: RuleValue<number> | null
  lepRate: RuleValue<number> | null
  livretACap: RuleValue<number> | null
  lddsCap: RuleValue<number> | null
  lepCap: RuleValue<number> | null
  peaCap: RuleValue<number> | null
  pfuRate: RuleValue<number> | null
  cryptoFlatRate: RuleValue<number> | null
  /** Dated deadlines that matter for decisions (e.g. ESMA stablecoin transition). */
  deadlines: Array<{ key: string; date: string; label: string }>
  /** Next scheduled revision of regulated savings rates. */
  regulatedRatesNextRevision: string | null
}

export type VenueStatus = {
  id: string
  name: string
  authorization: 'authorized' | 'struck_off' | 'not_listed' | 'unknown'
  /** Register and date backing the status, for the explanation. */
  evidence: string | null
}

export type TokenStatus = {
  symbol: string
  status: 'authorized_emt' | 'not_authorized' | 'unknown'
  evidence: string | null
}

export type DataQualityInput = {
  holdingsObservedAt: Record<string, string | null>
  /** Prices older than this many days are stale for trading decisions. */
  priceMaxAgeDays: number
  issues: string[]
}

export type SaleTaxEstimate =
  | { status: 'ok'; taxEur: number; lines: string[] }
  | { status: 'insufficient_data'; reason: string }

export type SaleTaxEstimator = (input: {
  account: DecisionAccount
  holding: DecisionHolding
  saleValueEur: number
  date: string
}) => SaleTaxEstimate

export type DecisionInput = {
  asOf: string
  decidedAt: string
  knowledgeWatermark: string
  accounts: DecisionAccount[]
  holdings: DecisionHolding[]
  household: HouseholdInput
  goals: DecisionGoal[]
  policy: PolicyInput
  rules: RulesInput
  venues: VenueStatus[]
  tokens: TokenStatus[]
  dataQuality: DataQualityInput
  /** Planned monthly contribution capacity in EUR, if the owner declared one. */
  monthlyContributionEur: number | null
}

export type Attribution = {
  driver:
    | 'liquidity'
    | 'policy_drift'
    | 'location_tax'
    | 'risk_budget'
    | 'deadline'
    | 'regulatory'
    | 'thesis'
    | 'satellite'
  deltaCeEur: number
}

export type Recommendation = {
  id: string
  book: 'core' | 'satellite'
  action: DecisionAction
  priority: number
  accountId: string | null
  wrapper: Wrapper | null
  instrument: { id: string; name: string; isin: string | null } | null
  /** Asset class of a contribution, so a vehicle can be chosen when no line exists yet. */
  assetClass?: AssetClass
  amountEur: number | null
  sizing: { fromWeight: number; toWeight: number; bandEdge: number } | null
  timing: {
    mode: 'now' | 'staged' | 'on_condition' | 'on_date'
    notAfter: string | null
    condition: string | null
  }
  priceGuard: { referenceEur: number; collarPct: number; asOf: string } | null
  executionMode: 'human' | 'simulation'
  summary: string
  why: string[]
  attribution: Attribution[]
  expectedImpact: {
    deltaCeNetEur: number
    deltaCeSeEur: number
    taxEur: number | null
    feesEur: number
    /**
     * Plausible range of the gain over doing nothing (meta engine 2.0): its `level` and
     * 1 − `level` quantiles across parameter draws. Absent for rule-only recommendations.
     */
    range?: { lowerEur: number; upperEur: number; level: number }
    /** Lowest plausible gain: the lower quantile or the worst plausible forecast model. */
    robustLowerEur?: number
  }
  /**
   * What the recommendation rests on: the household rules (cash, risk, fees, taxes, goals),
   * a scenario-model comparison (experimental), or a promoted satellite strategy. Absent on
   * episodes recorded before it existed.
   */
  basis?: 'household_rules' | 'model_informed' | 'promoted_strategy'
  confidence: { kind: 'not_applicable' }
  risks: string[]
  invalidation: Array<{ predicate: string; description: string }>
  alternativesRejected: Array<{ action: string; deltaCeNetEur: number | null; reason: string }>
  abstentionCode: AbstentionCode | null
  reviewAt: string
  flash: {
    flashClass: 'RISK' | 'LIQUIDITY' | 'REGULATORY' | 'PLATFORM' | 'SURPLUS'
    severity: 'info' | 'important' | 'critical'
    dedupeKey: string
    deadline: string | null
  } | null
}

export type Candidate = {
  action: DecisionAction
  subject: string
  deltaCeNetEur: number | null
  thresholdEur: number
  accepted: boolean
  reason: string
}

export type GateCheck = { check: string; passed: boolean; detail: string }

export type DecisionOutput = {
  engineVersion: string
  headline: { verdict: 'ACT' | 'HOLD' | 'ABSTAIN' | 'URGENT'; text: string }
  capital: {
    financialWealthEur: number
    liquidEur: number
    bufferTargetEur: number | null
    bufferMonths: number | null
    investableEur: number | null
    deficitEur: number | null
  }
  exposures: {
    byWrapper: Array<{ wrapper: Wrapper; valueEur: number }>
    byAssetClass: Array<{ assetClass: AssetClass; valueEur: number; weightOfCore: number | null }>
    cryptoWeight: number
    largestLines: Array<{ instrumentId: string; name: string; weight: number; capped: boolean }>
  }
  recommendations: Recommendation[]
  candidates: Candidate[]
  riskGate: { passed: boolean; checks: GateCheck[] }
  dataQuality: { score: number; issues: string[]; staleRules: string[] }
}
