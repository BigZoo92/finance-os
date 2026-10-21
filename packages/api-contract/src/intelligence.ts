import { z } from 'zod'

/*
 * Decision system transport contract (docs/finance-os-intelligence/05 §11-§12,
 * 07 §2-§7). Every surface reads the same decision episode; null means
 * unknown and is never coerced to 0.
 */

export const decisionActionSchema = z.enum([
  'CONTRIBUTE',
  'BUY',
  'ADD',
  'HOLD',
  'WAIT',
  'REDUCE',
  'SELL',
  'REBALANCE',
  'DE_RISK',
  'RAISE_CASH',
  'PARK',
  'MOVE',
  'HARVEST',
  'ABSTAIN',
  'REVIEW',
  'CANCEL',
])
export type DecisionActionDto = z.infer<typeof decisionActionSchema>

export const wrapperSchema = z.enum([
  'PEA',
  'PEA_PME',
  'CTO',
  'CRYPTO',
  'LIVRET_A',
  'LDDS',
  'LEP',
  'ASSURANCE_VIE',
  'PER',
  'CURRENT',
  'SAVINGS_OTHER',
  'OTHER',
])
export type WrapperDto = z.infer<typeof wrapperSchema>

export const flashClassSchema = z.enum([
  'RISK',
  'LIQUIDITY',
  'REGULATORY',
  'PLATFORM',
  'THESIS',
  'CANCEL',
  'SURPLUS',
  'OPPORTUNITY',
])

export const recommendationSchema = z.object({
  id: z.string(),
  book: z.enum(['core', 'satellite']),
  action: decisionActionSchema,
  priority: z.number(),
  accountId: z.string().nullable(),
  wrapper: wrapperSchema.nullable(),
  instrument: z
    .object({ id: z.string(), name: z.string(), isin: z.string().nullable() })
    .nullable(),
  /** Asset class of a contribution, so a vehicle can be chosen when no line exists yet. */
  assetClass: z
    .enum([
      'equity',
      'bond',
      'money_market',
      'euro_fund',
      'cash',
      'crypto',
      'stablecoin',
      'real_estate',
      'other',
      'unclassified',
    ])
    .optional(),
  amountEur: z.number().nullable(),
  sizing: z
    .object({ fromWeight: z.number(), toWeight: z.number(), bandEdge: z.number() })
    .nullable(),
  timing: z.object({
    mode: z.enum(['now', 'staged', 'on_condition', 'on_date']),
    notAfter: z.string().nullable(),
    condition: z.string().nullable(),
  }),
  priceGuard: z
    .object({ referenceEur: z.number(), collarPct: z.number(), asOf: z.string() })
    .nullable(),
  executionMode: z.enum(['human', 'simulation']),
  summary: z.string(),
  why: z.array(z.string()),
  attribution: z.array(z.object({ driver: z.string(), deltaCeEur: z.number() })),
  expectedImpact: z.object({
    deltaCeNetEur: z.number(),
    deltaCeSeEur: z.number(),
    taxEur: z.number().nullable(),
    feesEur: z.number(),
  }),
  confidence: z.object({ kind: z.literal('not_applicable') }),
  risks: z.array(z.string()),
  invalidation: z.array(z.object({ predicate: z.string(), description: z.string() })),
  alternativesRejected: z.array(
    z.object({ action: z.string(), deltaCeNetEur: z.number().nullable(), reason: z.string() })
  ),
  abstentionCode: z.string().nullable(),
  reviewAt: z.string(),
  flash: z
    .object({
      flashClass: flashClassSchema,
      severity: z.enum(['info', 'important', 'critical']),
      dedupeKey: z.string(),
      deadline: z.string().nullable(),
    })
    .nullable(),
})
export type RecommendationDto = z.infer<typeof recommendationSchema>

export const ownerResponseKindSchema = z.enum([
  'executed',
  'not_followed',
  'modified',
  'acknowledged',
])

export const recommendationViewSchema = recommendationSchema.extend({
  status: z.enum(['open', 'executed', 'not_followed', 'modified', 'acknowledged', 'expired']),
  lastResponseAt: z.string().nullable(),
})
export type RecommendationViewDto = z.infer<typeof recommendationViewSchema>

export const candidateSchema = z.object({
  action: decisionActionSchema,
  subject: z.string(),
  deltaCeNetEur: z.number().nullable(),
  thresholdEur: z.number(),
  accepted: z.boolean(),
  reason: z.string(),
})

export const gateCheckSchema = z.object({
  check: z.string(),
  passed: z.boolean(),
  detail: z.string(),
})

export const venueStatusSchema = z.enum(['authorized', 'struck_off', 'not_listed', 'unknown'])

export const investmentsAccountViewSchema = z.object({
  accountId: z.string(),
  wrapper: wrapperSchema,
  displayName: z.string(),
  venueName: z.string().nullable(),
  venueStatus: venueStatusSchema.nullable(),
  executionMode: z.literal('human'),
  valueEur: z.number().nullable(),
  recommendations: z.array(recommendationViewSchema),
})

export const flashItemSchema = z.object({
  id: z.string(),
  flashClass: flashClassSchema,
  severity: z.enum(['info', 'important', 'critical']),
  state: z.string(),
  title: z.string(),
  deadline: z.string().nullable(),
  createdAt: z.string(),
  episodeId: z.string().nullable(),
  suppressionReason: z.string().nullable(),
})
export type FlashItemDto = z.infer<typeof flashItemSchema>

/** `GET /dashboard/intelligence/flash`: recent alerts, newest first, and the monthly budget. */
export const flashListSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  items: z.array(flashItemSchema),
  budgetUsedThisMonth: z.number(),
  budgetMonthly: z.number(),
  /** Classes that never count against the budget (regulatory, platform, liquidity). */
  budgetExemptClasses: z.array(flashClassSchema),
})
export type FlashListDto = z.infer<typeof flashListSchema>

export const investmentsDecisionViewSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  status: z.enum(['ready', 'no_episode']),
  episode: z
    .object({
      id: z.string(),
      hash: z.string(),
      kind: z.enum(['cycle', 'flash', 'replay']),
      decidedAt: z.string(),
      asOf: z.string(),
      knowledgeWatermark: z.string(),
    })
    .nullable(),
  nextReview: z.string().nullable(),
  headline: z.object({
    verdict: z.enum(['ACT', 'HOLD', 'ABSTAIN', 'URGENT']),
    text: z.string(),
  }),
  capital: z.object({
    financialWealthEur: z.number(),
    liquidEur: z.number(),
    bufferTargetEur: z.number().nullable(),
    bufferMonths: z.number().nullable(),
    investableEur: z.number().nullable(),
    deficitEur: z.number().nullable(),
  }),
  accounts: z.array(investmentsAccountViewSchema),
  general: z.array(recommendationViewSchema),
  /** Open recommendations of the previous decision that no longer hold (CANCEL). */
  withdrawn: z.array(
    z.object({
      recommendationId: z.string(),
      action: decisionActionSchema,
      summary: z.string(),
      reason: z.string(),
    })
  ),
  exposures: z.object({
    byWrapper: z.array(z.object({ wrapper: wrapperSchema, valueEur: z.number() })),
    byAssetClass: z.array(
      z.object({
        assetClass: z.string(),
        valueEur: z.number(),
        weightOfCore: z.number().nullable(),
      })
    ),
    cryptoWeight: z.number(),
    largestLines: z.array(
      z.object({
        instrumentId: z.string(),
        name: z.string(),
        weight: z.number(),
        capped: z.boolean(),
      })
    ),
  }),
  notRecommended: z.array(candidateSchema),
  riskGate: z.object({ passed: z.boolean(), checks: z.array(gateCheckSchema) }),
  dataQuality: z.object({
    score: z.number(),
    issues: z.array(z.string()),
    staleRules: z.array(z.string()),
  }),
  flash: z.object({
    open: z.array(flashItemSchema),
    budgetUsedThisMonth: z.number(),
    budgetMonthly: z.number(),
  }),
  /** Plain-language explanation that passed verification (no figure, no name); absent when none. */
  narrative: z
    .object({
      text: z.string(),
      producer: z.enum(['template', 'llm']),
      model: z.string().nullable(),
    })
    .nullable()
    .optional(),
  selfEvaluation: z.object({
    edgeStatus: z.enum(['NO_DEMONSTRATED_EDGE', 'EDGE_DEMONSTRATED']),
    note: z.string(),
  }),
  provenance: z.object({
    engineVersion: z.string(),
    policyVersionId: z.number().nullable(),
    policyApprovedBy: z.enum(['owner', 'seed']).nullable(),
    rules: z.array(z.object({ ruleKey: z.string(), version: z.number() })),
  }),
})
export type InvestmentsDecisionView = z.infer<typeof investmentsDecisionViewSchema>

export const decisionEpisodeSummarySchema = z.object({
  id: z.string(),
  kind: z.enum(['cycle', 'flash', 'replay']),
  decidedAt: z.string(),
  verdict: z.enum(['ACT', 'HOLD', 'ABSTAIN', 'URGENT']),
  headline: z.string(),
  recommendationCount: z.number(),
  hash: z.string(),
})
export type DecisionEpisodeSummaryDto = z.infer<typeof decisionEpisodeSummarySchema>

export const decisionEpisodeListSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  items: z.array(decisionEpisodeSummarySchema),
  chain: z.object({ verified: z.boolean(), checked: z.number(), problems: z.number() }),
})
export type DecisionEpisodeListDto = z.infer<typeof decisionEpisodeListSchema>

export const ownerResponseInputSchema = z.object({
  response: ownerResponseKindSchema,
  executedAt: z.string().datetime().optional(),
  quantity: z.number().positive().max(1e12).optional(),
  unitPriceEur: z.number().positive().max(1e9).optional(),
  amountEur: z.number().positive().max(1e12).optional(),
  reasonCode: z.enum(['disagree', 'liquidity', 'forgot', 'other']).optional(),
  note: z.string().max(480).optional(),
})
export type OwnerResponseInputDto = z.infer<typeof ownerResponseInputSchema>

export const instrumentAssetClassSchema = z.enum([
  'equity',
  'bond',
  'money_market',
  'euro_fund',
  'cash',
  'crypto',
  'stablecoin',
  'real_estate',
  'other',
])

/** A held instrument and the classification the decision engine uses for it. */
export const heldInstrumentSchema = z.object({
  instrumentId: z.string(),
  name: z.string(),
  isin: z.string().nullable(),
  kind: z.string(),
  assetClass: z.union([instrumentAssetClassSchema, z.literal('unclassified')]),
  isBroadIndex: z.boolean(),
  peaEligible: z.boolean().nullable(),
  /** Where the class comes from: an explicit declaration, or inferred from the instrument kind. */
  source: z.enum(['owner', 'provider', 'seed', 'inferred']),
  accountIds: z.array(z.string()),
})
export type HeldInstrumentDto = z.infer<typeof heldInstrumentSchema>

export const heldInstrumentListSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  items: z.array(heldInstrumentSchema),
})
export type HeldInstrumentListDto = z.infer<typeof heldInstrumentListSchema>

export const instrumentClassificationInputSchema = z.object({
  assetClass: instrumentAssetClassSchema,
  isBroadIndex: z.boolean(),
  peaEligible: z.boolean().nullable().optional(),
  note: z.string().max(280).optional(),
})
export type InstrumentClassificationInputDto = z.infer<typeof instrumentClassificationInputSchema>

/** `POST /dashboard/intelligence/cycle` (admin, or the worker on its service route). */
export const decisionCycleResponseSchema = z.discriminatedUnion('status', [
  z.object({
    ok: z.literal(true),
    requestId: z.string(),
    status: z.literal('appended'),
    episodeId: z.string(),
    hash: z.string(),
    verdict: z.enum(['ACT', 'HOLD', 'ABSTAIN', 'URGENT']),
    recommendations: z.number(),
    withdrawn: z.number(),
    flash: z.object({ emitted: z.number(), suppressed: z.number() }),
    notifications: z.number(),
    /** Trades matched with earlier recommendations during this run. */
    reconciled: z.number().optional(),
  }),
  z.object({
    ok: z.literal(true),
    requestId: z.string(),
    status: z.literal('unchanged'),
    episodeId: z.string(),
    reconciled: z.number().optional(),
  }),
])
export type DecisionCycleResponseDto = z.infer<typeof decisionCycleResponseSchema>

/** `POST .../recommendations/:id/response`, 201. */
export const ownerResponseResultSchema = z.object({
  ok: z.literal(true),
  responseId: z.number().nullable(),
  requestId: z.string(),
})
export type OwnerResponseResultDto = z.infer<typeof ownerResponseResultSchema>

/** `POST .../instruments/:id/classification`, 201. */
export const instrumentClassificationResultSchema = z.object({
  ok: z.literal(true),
  classificationId: z.number().nullable(),
  requestId: z.string(),
})
export type InstrumentClassificationResultDto = z.infer<typeof instrumentClassificationResultSchema>

const rate = z.number().min(0).max(1)

/** A real calendar date `YYYY-MM-DD` (a regex alone accepts 2026-13-45). */
const isoDate = z.iso.date()

/** What the owner declares about the household; null = not declared. */
export const householdProfileInputSchema = z.object({
  essentialMonthlySpendEur: z.number().positive().max(1_000_000),
  monthlyNetIncomeEur: z.number().nonnegative().max(10_000_000).nullable(),
  incomeStability: z.enum(['stable', 'variable', 'irregular']),
  bufferMonthsOverride: z.number().min(0).max(36).nullable(),
  riskTolerance: z.enum(['low', 'medium', 'high']).nullable(),
  maxDrawdownTolerance: rate.nullable(),
  marginalTaxRate: rate.nullable(),
  taxParts: z.number().min(1).max(20).nullable(),
  lepEligible: z.boolean().nullable(),
  note: z.string().max(480).optional(),
})
export type HouseholdProfileInputDto = z.infer<typeof householdProfileInputSchema>

const coreClassSchema = z.enum(['equity', 'bond', 'money_market', 'euro_fund', 'real_estate'])

/**
 * Investment policy the owner approves. Core targets sum to 1. The satellite
 * stays at 0: no satellite strategy has proven anything yet.
 */
const policyFieldsSchema = z.object({
  coreTargets: z.partialRecord(coreClassSchema, rate),
  bands: z.partialRecord(coreClassSchema, z.number().min(0).max(0.2)),
  singleLineCap: z.number().gt(0).max(1),
  singleLineBand: z.number().min(0).max(0.1),
  cryptoCap: z.number().min(0).max(0.5),
  satelliteCap: z.literal(0),
  minActionGainEur: z.number().min(0).max(10_000),
  rationale: z.string().min(1).max(1000),
})

export const policyInputSchema = policyFieldsSchema.refine(
  policy =>
    Math.abs(
      Object.values(policy.coreTargets).reduce((sum, weight) => sum + (weight ?? 0), 0) - 1
    ) < 0.001,
  { message: 'core targets must sum to 1', path: ['coreTargets'] }
)
export type PolicyInputDto = z.infer<typeof policyInputSchema>

export const decisionSettingsSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  household: householdProfileInputSchema
    .omit({ note: true })
    .extend({ effectiveFrom: z.string(), declaredBy: z.enum(['owner', 'seed']) })
    .nullable(),
  policy: policyFieldsSchema
    .extend({
      effectiveFrom: z.string().nullable(),
      approvedBy: z.enum(['owner', 'seed']),
    })
    .nullable(),
})
export type DecisionSettingsDto = z.infer<typeof decisionSettingsSchema>

const edgeStatusSchema = z.enum(['NO_DEMONSTRATED_EDGE', 'EDGE_DEMONSTRATED'])

/**
 * Honest performance view (06): forecast families with their pre-registered
 * comparison, and how the owner followed the decisions. An edge is only
 * claimed once the anytime-valid test rejects.
 */
export const performanceViewSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  edgeStatus: edgeStatusSchema,
  forecasting: z.array(
    z.object({
      family: z.string(),
      target: z.string(),
      models: z.array(
        z.object({
          modelId: z.string(),
          version: z.string(),
          kind: z.enum(['reference', 'challenger', 'canary']),
          status: z.string(),
          hypothesis: z.string(),
          issued: z.number(),
          abstained: z.number(),
          resolved: z.number(),
          meanCrps: z.number().nullable(),
          coverage90: z.number().nullable(),
        })
      ),
      comparison: z.object({
        rounds: z.number(),
        eValue: z.number(),
        threshold: z.number(),
        meanScaledImprovement: z.number().nullable(),
        status: edgeStatusSchema,
      }),
      preRegistration: z.object({
        minEffect: z.number(),
        scoreRule: z.string(),
        alpha: z.number(),
        maxDurationDays: z.number(),
      }),
      recent: z.array(
        z.object({
          month: z.string(),
          outcome: z.number().nullable(),
          referenceMedian: z.number().nullable(),
          challengerMedian: z.number().nullable(),
        })
      ),
    })
  ),
  decisions: z.object({
    episodes: z.number(),
    actionableRecommendations: z.number(),
    executed: z.number(),
    modified: z.number(),
    notFollowed: z.number(),
    acknowledged: z.number(),
    unanswered: z.number(),
  }),
  /** Do nothing vs every recommendation followed, priced at a horizon (market effect only). */
  counterfactuals: z.array(
    z.object({
      episodeId: z.string(),
      decidedAt: z.string(),
      horizonDays: z.number(),
      tradesApplied: z.number(),
      coverage: z.number().nullable(),
      doNothingEur: z.number().nullable(),
      followedEur: z.number().nullable(),
      deltaEur: z.number().nullable(),
    })
  ),
  notes: z.array(z.string()),
})
export type PerformanceViewDto = z.infer<typeof performanceViewSchema>

/** A falsifiable hypothesis the owner registers in the research lab (never read by the core). */
export const hypothesisInputSchema = z.object({
  title: z.string().min(3).max(160),
  statement: z.string().min(10).max(1000),
  /** How it would be shown wrong, written before the outcome is known. */
  falsification: z.string().min(10).max(1000),
  /** Probability the statement turns out true at `resolvesOn`. */
  probability: z.number().min(0.01).max(0.99),
  resolvesOn: isoDate,
  resolutionCriterion: z.string().min(10).max(500),
})
export type HypothesisInputDto = z.infer<typeof hypothesisInputSchema>

export const hypothesisResolutionInputSchema = z.object({
  occurred: z.boolean(),
  evidence: z.string().min(3).max(1000),
})
export type HypothesisResolutionInputDto = z.infer<typeof hypothesisResolutionInputSchema>

export const thesisInputSchema = z.object({
  claim: z.string().min(10).max(1000),
  subject: z.string().min(2).max(200),
  assumptions: z.array(z.string().min(3).max(300)).min(1).max(10),
  invalidation: z.array(z.string().min(3).max(300)).min(1).max(10),
  catalysts: z.array(z.object({ date: isoDate, label: z.string().min(3).max(200) })).max(10),
  evidenceFor: z.array(z.string().min(3).max(500)).max(10),
  evidenceAgainst: z.array(z.string().min(3).max(500)).max(10),
  reviewBy: isoDate,
})
export type ThesisInputDto = z.infer<typeof thesisInputSchema>

/** `POST .../lab/hypotheses`, 201. A date not in the future is refused with `DATE_NOT_IN_FUTURE`. */
export const hypothesisRegistrationResultSchema = z.object({
  ok: z.literal(true),
  hypothesisId: z.string(),
  requestId: z.string(),
})
export type HypothesisRegistrationResultDto = z.infer<typeof hypothesisRegistrationResultSchema>

/** `POST .../lab/hypotheses/:id/resolution`; refused with 409 `TOO_EARLY` or `ALREADY_RESOLVED`. */
export const hypothesisResolutionResultSchema = z.object({
  ok: z.literal(true),
  brier: z.number(),
  requestId: z.string(),
})
export type HypothesisResolutionResultDto = z.infer<typeof hypothesisResolutionResultSchema>

/** `POST .../lab/theses`, 201. */
export const thesisRegistrationResultSchema = z.object({
  ok: z.literal(true),
  thesisId: z.string(),
  requestId: z.string(),
})
export type ThesisRegistrationResultDto = z.infer<typeof thesisRegistrationResultSchema>

export const labViewSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  /** The lab never influences the core decision. */
  isolation: z.string(),
  hypotheses: z.array(
    z.object({
      hypothesisId: z.string(),
      version: z.number(),
      title: z.string(),
      statement: z.string(),
      falsification: z.string(),
      status: z.enum(['open', 'testing', 'supported', 'refuted', 'abandoned']),
      probability: z.number().nullable(),
      resolvesOn: z.string().nullable(),
      outcome: z.boolean().nullable(),
      brier: z.number().nullable(),
    })
  ),
  calibration: z.object({
    resolved: z.number(),
    meanBrier: z.number().nullable(),
    referenceBrier: z.number(),
  }),
  theses: z.array(
    z.object({
      thesisId: z.string(),
      version: z.number(),
      book: z.enum(['core', 'satellite', 'research']),
      subject: z.string(),
      claim: z.string(),
      assumptions: z.array(z.string()),
      invalidation: z.array(z.string()),
      catalysts: z.array(z.object({ date: z.string(), label: z.string() })),
      evidenceFor: z.array(z.string()),
      evidenceAgainst: z.array(z.string()),
      status: z.enum(['ACTIVE', 'WEAKENED', 'INVALIDATED', 'EXPIRED', 'RESOLVED']),
      reviewBy: z.string(),
    })
  ),
  opportunities: z.array(
    z.object({
      id: z.string(),
      detectedAt: z.string(),
      scanner: z.string(),
      subject: z.string(),
      disposition: z.enum(['discarded', 'watch', 'shadow_position']),
      reason: z.string(),
    })
  ),
})
export type LabViewDto = z.infer<typeof labViewSchema>

/** Short monthly report: the month's decision, what changed, how last month was followed. */
export const monthlyReportSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  month: z.string(),
  status: z.enum(['ready', 'no_episode']),
  episodeId: z.string().nullable(),
  decidedAt: z.string().nullable(),
  headline: z
    .object({ verdict: z.enum(['ACT', 'HOLD', 'ABSTAIN', 'URGENT']), text: z.string() })
    .nullable(),
  actions: z.array(
    z.object({
      recommendationId: z.string(),
      action: decisionActionSchema,
      wrapper: wrapperSchema.nullable(),
      summary: z.string(),
      amountEur: z.number().nullable(),
      notAfter: z.string().nullable(),
    })
  ),
  withdrawn: z.array(z.object({ recommendationId: z.string(), summary: z.string() })),
  capital: z.object({
    financialWealthEur: z.number().nullable(),
    changeSincePreviousEur: z.number().nullable(),
    investableEur: z.number().nullable(),
  }),
  dataQuality: z.object({ score: z.number().nullable(), issues: z.array(z.string()) }),
  previousMonth: z
    .object({
      month: z.string(),
      actionable: z.number(),
      executed: z.number(),
      notFollowed: z.number(),
      unanswered: z.number(),
    })
    .nullable(),
  notes: z.array(z.string()),
})
export type MonthlyReportDto = z.infer<typeof monthlyReportSchema>

/** `POST .../settings/household`, 201. */
export const householdDeclarationResultSchema = z.object({
  ok: z.literal(true),
  profileVersionId: z.number().nullable(),
  requestId: z.string(),
})
export type HouseholdDeclarationResultDto = z.infer<typeof householdDeclarationResultSchema>

/** `POST .../settings/policy`, 201. */
export const policyApprovalResultSchema = z.object({
  ok: z.literal(true),
  policyVersionId: z.number().nullable(),
  requestId: z.string(),
})
export type PolicyApprovalResultDto = z.infer<typeof policyApprovalResultSchema>

export { coreClassSchema as coreAssetClassSchema }
export type CoreAssetClassDto = z.infer<typeof coreClassSchema>

const intentStateSchema = z.enum([
  'PROPOSED',
  'RISK_REJECTED',
  'AWAITING_APPROVAL',
  'EXPIRED',
  'APPROVED',
  'SUBMITTING',
  'SUBMITTED',
  'PARTIALLY_FILLED',
  'FILLED',
  'CANCELLED',
  'REJECTED',
  'UNKNOWN',
])

const preTradeCheckSchema = z.object({
  check: z.string(),
  passed: z.boolean(),
  detail: z.string(),
})

/** `GET /dashboard/simulation/state`: simulated execution only, never a real order. */
export const simulationStateSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  environment: z.literal('simulation'),
  killSwitch: z.enum(['ARMED', 'TRIPPED', 'RECOVERY']).nullable(),
  killSwitchReason: z.string().nullable(),
  limits: z.object({
    maxOrderEur: z.number(),
    maxDailyEur: z.number(),
    maxCollarPct: z.number(),
    maxPriceAgeHours: z.number(),
    approvalTtlMinutes: z.number(),
    maxRejections: z.number(),
    slippageBps: z.number(),
    feeRate: z.number(),
  }),
  intents: z.array(
    z.object({
      id: z.string(),
      state: intentStateSchema,
      side: z.enum(['BUY', 'SELL']),
      instrumentId: z.string(),
      accountId: z.string(),
      quantity: z.number(),
      limitPrice: z.number(),
      notionalEur: z.number(),
      canonicalHash: z.string(),
      recommendationId: z.string().nullable(),
      createdAt: z.string(),
      events: z.array(
        z.object({
          from: intentStateSchema.nullable(),
          to: intentStateSchema,
          at: z.string(),
          /** Why the order moved, in French, when the transition records one. */
          reason: z.string().nullable(),
        })
      ),
      /** The pre-trade checks of the latest control (at proposal, then again at execution). */
      checks: z.array(preTradeCheckSchema),
      approvalExpiresAt: z.string().nullable(),
      filledQuantity: z.number(),
      /** The simulated fill (one per order at most). */
      fill: z.object({ price: z.number(), feesEur: z.number(), filledAt: z.string() }).nullable(),
      reconciled: z.boolean(),
    })
  ),
  shadowPositions: z.array(
    z.object({ instrumentId: z.string(), quantity: z.number(), costEur: z.number() })
  ),
})
export type SimulationStateDto = z.infer<typeof simulationStateSchema>
export type PreTradeCheckDto = z.infer<typeof preTradeCheckSchema>

/** `POST /dashboard/simulation/kill-switch`. */
export const killSwitchResultSchema = z.object({
  ok: z.literal(true),
  state: z.enum(['ARMED', 'TRIPPED']),
  requestId: z.string(),
})
export type KillSwitchResultDto = z.infer<typeof killSwitchResultSchema>

/** `POST /dashboard/simulation/intents`, 201: created then checked (failed checks: `RISK_REJECTED`). */
export const intentProposalResultSchema = z.object({
  ok: z.literal(true),
  intentId: z.string(),
  state: intentStateSchema,
  canonicalHash: z.string(),
  checks: z.array(preTradeCheckSchema),
  requestId: z.string(),
})
export type IntentProposalResultDto = z.infer<typeof intentProposalResultSchema>

/** `POST /dashboard/simulation/intents/:id/approve`. */
export const intentApprovalResultSchema = z.object({
  ok: z.literal(true),
  expiresAt: z.string(),
  requestId: z.string(),
})
export type IntentApprovalResultDto = z.infer<typeof intentApprovalResultSchema>

/** `POST /dashboard/simulation/intents/:id/execute`: a refused run still ends the order (`EXPIRED`, `RISK_REJECTED`, `REJECTED`). */
export const intentExecutionResultSchema = z.object({
  ok: z.literal(true),
  state: intentStateSchema,
  requestId: z.string(),
})
export type IntentExecutionResultDto = z.infer<typeof intentExecutionResultSchema>

// ---------------------------------------------------------------------------
// Temporal graph explorer (read-only projection of the assertion journal)
// ---------------------------------------------------------------------------

const epistemicStatusSchema = z.enum([
  'AUTHORITATIVE_FACT',
  'VERIFIED_FACT',
  'REPORTED_CLAIM',
  'HYPOTHESIS',
  'RETRACTED',
  'OUTDATED',
])

const graphEntityRefSchema = z.object({ type: z.string(), id: z.string() })

/** One version of a statement, with when it was known and when it held. */
export const graphStatementSchema = z.object({
  assertionId: z.number(),
  version: z.number(),
  predicate: z.string(),
  subject: graphEntityRefSchema,
  object: graphEntityRefSchema,
  status: epistemicStatusSchema,
  method: z.string(),
  confidence: z.number().nullable(),
  validFrom: z.string().nullable(),
  validTo: z.string().nullable(),
  recordedFrom: z.string(),
  recordedTo: z.string().nullable(),
  episodeId: z.string(),
  properties: z.record(z.string(), z.unknown()).nullable(),
  change: z.enum(['added', 'ended', 'retracted', 'changed']),
})
export type GraphStatementDto = z.infer<typeof graphStatementSchema>

/** `GET /dashboard/intelligence/graph/exposure`: the household as known at an instant. */
export const graphExposureSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  knownAt: z.string(),
  day: z.string(),
  accounts: z.array(
    z.object({
      id: z.string(),
      name: z.string().nullable(),
      wrapper: z.string().nullable(),
      venue: z
        .object({
          id: z.string(),
          name: z.string().nullable(),
          authorization: z.string().nullable(),
          evidenceStatus: epistemicStatusSchema.nullable(),
        })
        .nullable(),
      holdings: z.array(
        z.object({
          instrumentId: z.string(),
          name: z.string().nullable(),
          quantity: z.string().nullable(),
          assetClass: z.string().nullable(),
          classificationStatus: epistemicStatusSchema.nullable(),
        })
      ),
    })
  ),
  venuesAtRisk: z.array(
    z.object({
      venueId: z.string(),
      authorization: z.string(),
      accountIds: z.array(z.string()),
      instrumentIds: z.array(z.string()),
    })
  ),
  unclassifiedInstrumentIds: z.array(z.string()),
  statementCount: z.number(),
})
export type GraphExposureDto = z.infer<typeof graphExposureSchema>

/** `GET /dashboard/intelligence/graph/entity`: an entity, its statement history, sources and reach. */
export const graphEntitySchema = z.object({
  mode: z.enum(['demo', 'admin']),
  entity: z.object({
    key: z.string(),
    type: z.string(),
    id: z.string(),
    name: z.string().nullable(),
  }),
  statements: z.array(graphStatementSchema),
  sources: z.array(
    z.object({
      id: z.string(),
      sourceKind: z.string(),
      title: z.string(),
      url: z.string().nullable(),
      availableAt: z.string(),
    })
  ),
  knownAt: z.string(),
  reach: z.array(z.object({ key: z.string(), type: z.string(), id: z.string(), hops: z.number() })),
})
export type GraphEntityDto = z.infer<typeof graphEntitySchema>

/** `GET /dashboard/intelligence/graph/changes`: statement versions recorded in `(from, to]`. */
export const graphChangesSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  from: z.string(),
  to: z.string(),
  changes: z.array(graphStatementSchema),
  truncated: z.boolean(),
})
export type GraphChangesDto = z.infer<typeof graphChangesSchema>

/** `GET /dashboard/intelligence/graph/status`: how far the projection is behind the journal. */
export const graphStatusSchema = z.object({
  mode: z.enum(['demo', 'admin']),
  /** `memory` for the demo graph built in memory. */
  engine: z.enum(['neo4j', 'memory']),
  enabled: z.boolean(),
  lastAssertionId: z.number(),
  journalHeadId: z.number(),
  lag: z.number(),
  rebuildRequired: z.boolean(),
  lastSnapshot: z
    .object({
      id: z.string(),
      builtAt: z.string(),
      status: z.enum(['ready', 'failed', 'retired']),
      nodeCount: z.number(),
      edgeCount: z.number(),
      fingerprint: z.string(),
    })
    .nullable(),
  entities: z.array(
    z.object({ key: z.string(), type: z.string(), id: z.string(), name: z.string().nullable() })
  ),
  /** More entities exist than the index lists. */
  entitiesTruncated: z.boolean(),
})
export type GraphStatusDto = z.infer<typeof graphStatusSchema>
