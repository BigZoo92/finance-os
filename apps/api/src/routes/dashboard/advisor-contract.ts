import type { AiRunStatus } from '@finance-os/ai/run-status'

export interface DashboardAdvisorUsageSummaryResponse {
  totalCalls: number
  totalInputTokens: number
  totalOutputTokens: number
  totalCostUsd: number
  totalCostEur: number
}

export interface DashboardAdvisorBudgetStateResponse {
  dailyUsdSpent: number
  monthlyUsdSpent: number
  dailyBudgetUsd: number
  monthlyBudgetUsd: number
  challengerAllowed: boolean
  deepAnalysisAllowed: boolean
  blocked: boolean
  reasons: string[]
}

export interface DashboardAdvisorRunSummaryResponse {
  id: number
  runType: 'daily' | 'chat' | 'relabel' | 'eval'
  status: AiRunStatus
  triggerSource: string
  requestId: string
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  degraded: boolean
  fallbackReason: string | null
  errorCode: string | null
  errorMessage: string | null
  budgetState: DashboardAdvisorBudgetStateResponse | null
  usageSummary: DashboardAdvisorUsageSummaryResponse
}

export interface DashboardAdvisorSnapshotResponse {
  id: number
  runId: number
  asOfDate: string
  range: '7d' | '30d' | '90d'
  currency: string
  riskProfile: string
  metrics: Record<string, unknown>
  allocationBuckets: Array<Record<string, unknown>>
  assetClassAllocations: Array<Record<string, unknown>>
  driftSignals: Array<Record<string, unknown>>
  scenarios: Array<Record<string, unknown>>
  diagnostics: Record<string, unknown>
}

export interface DashboardAdvisorDailyBriefResponse {
  id: number
  runId: number
  title: string
  summary: string
  keyFacts: string[]
  opportunities: string[]
  risks: string[]
  watchItems: string[]
  recommendationNotes: Array<Record<string, unknown>>
  provider: string | null
  model: string | null
  createdAt: string
}

export interface DashboardAdvisorRecommendationChallengeResponse {
  id: number
  status: 'confirmed' | 'softened' | 'flagged' | 'skipped'
  summary: string
  contradictions: string[]
  missingSignals: string[]
  confidenceAdjustment: number
  provider: string | null
  model: string | null
  createdAt: string
}

export interface DashboardAdvisorRecommendationResponse {
  id: number
  runId: number
  recommendationKey: string
  type: string
  category: string
  title: string
  description: string
  whyNow: string
  evidence: string[]
  assumptions: string[]
  confidence: number
  riskLevel: 'low' | 'medium' | 'high'
  expectedImpact: Record<string, unknown>
  effort: 'low' | 'medium' | 'high'
  reversibility: 'high' | 'medium' | 'low'
  blockingFactors: string[]
  alternatives: string[]
  deterministicMetricsUsed: string[]
  llmModelsUsed: string[]
  challengerStatus: 'confirmed' | 'softened' | 'flagged' | 'skipped'
  priorityScore: number
  expiresAt: string | null
  createdAt: string
  challenge: DashboardAdvisorRecommendationChallengeResponse | null
}

export interface DashboardAdvisorAssumptionResponse {
  id: number
  runId: number
  assumptionKey: string
  source: string
  value: unknown
  justification: string
  createdAt: string
}

export interface DashboardAdvisorMacroSignalResponse {
  id: number
  runId: number
  signalKey: string
  title: string
  direction: string
  severity: number
  confidence: number
  facts: string[]
  hypotheses: string[]
  implications: string[]
  sourceRefs: Array<Record<string, unknown>>
  createdAt: string
}

export interface DashboardAdvisorNewsSignalResponse {
  id: number
  runId: number
  signalKey: string
  title: string
  eventType: string
  direction: string
  severity: number
  confidence: number
  publishedAt: string | null
  supportingUrls: string[]
  affectedEntities: string[]
  affectedSectors: string[]
  whyItMatters: string[]
  createdAt: string
}

export interface DashboardAdvisorSocialSignalResponse {
  signalKey: string
  thesisSummary: string
  direction: 'bullish' | 'bearish' | 'neutral'
  confidence: number
  recencyHours: number
  freshnessState: 'fresh' | 'recent' | 'stale'
  account: {
    handle: string
    trustTier: 'trusted' | 'standard' | 'experimental'
    accountWeight: number
  }
  affected: {
    entities: string[]
    tickers: string[]
    themes: string[]
  }
  provenance: {
    source: 'demo_fixture' | 'persisted_news_signal'
    signalId: string
    sourceUrls: string[]
  }
  scoring: {
    total: number
    trust: number
    recency: number
    convergence: number
    novelty: number
    curation: number
  }
  inclusionReason: string
}

export interface DashboardAdvisorExcludedSocialSignalResponse {
  signalKey: string
  handle: string
  exclusionReason: 'budget_cap' | 'signal_cap' | 'stale' | 'low_score' | 'policy_off' | 'toggle_off'
}

export interface DashboardAdvisorSocialSignalsResponse {
  mode: 'off' | 'shadow' | 'enforced'
  usedInAdvisorContext: boolean
  droppedReason: 'policy_off' | 'shadow_mode' | 'empty' | 'stale_or_noisy' | 'budget_cap' | null
  freshnessState: 'fresh' | 'recent' | 'stale' | 'empty' | 'noisy'
  deterministicFactsPriority: true
  maxSignalsPerRun: number
  maxExternalSharePct: number
  included: DashboardAdvisorSocialSignalResponse[]
  excluded: DashboardAdvisorExcludedSocialSignalResponse[]
  exclusionSummary: Record<string, number>
  decisionLedger: {
    xSignalCandidates: number
    xSignalIncluded: number
    xSignalExcluded: number
    advisorSocialSharePct: number
    xSignalCapHit: boolean
    trustTierContribution: Record<string, number>
    freshnessHistogram: Record<string, number>
    inclusionScoreBreakdown: {
      total: number
      trust: number
      recency: number
      convergence: number
      novelty: number
      curation: number
    }
    exclusionReasonBreakdown: Record<string, number>
  }
}

export interface DashboardAdvisorTransactionLabelSuggestionResponse {
  id: number
  runId: number
  transactionId: number | null
  suggestionKey: string
  status: string
  suggestionSource: string
  suggestedKind: string
  suggestedCategory: string
  suggestedSubcategory: string | null
  suggestedTags: string[]
  confidence: number
  rationale: string[]
  provider: string | null
  model: string | null
  createdAt: string
  reviewedAt: string | null
}

export interface DashboardAdvisorSpendSeriesPointResponse {
  date: string
  usd: number
  eur: number
}

export interface DashboardAdvisorSpendBreakdownResponse {
  key: string
  label: string
  usd: number
  eur: number
}

export interface DashboardAdvisorSpendAnalyticsResponse {
  summary: DashboardAdvisorBudgetStateResponse
  daily: DashboardAdvisorSpendSeriesPointResponse[]
  byFeature: DashboardAdvisorSpendBreakdownResponse[]
  byModel: DashboardAdvisorSpendBreakdownResponse[]
  anomalies: Array<{
    severity: 'warning' | 'critical'
    kind: 'daily_budget' | 'monthly_budget' | 'usage_spike'
    message: string
  }>
}

export interface DashboardAdvisorChatMessageResponse {
  id: number
  role: 'user' | 'assistant' | 'system'
  content: string
  citations: Array<Record<string, unknown>>
  assumptions: string[]
  caveats: string[]
  simulations: Array<Record<string, unknown>>
  provider: string | null
  model: string | null
  createdAt: string
}

export interface DashboardAdvisorChatThreadResponse {
  threadId: string
  title: string
  messages: DashboardAdvisorChatMessageResponse[]
}

export interface DashboardAdvisorKnowledgeTopicResponse {
  topicId: string
  title: string
  summary: string
  difficulty: 'beginner' | 'intermediate'
  estimatedReadMinutes: number
  tags: string[]
  relatedQuestions: string[]
}

export interface DashboardAdvisorKnowledgeTopicsResponse {
  mode: 'demo' | 'admin'
  requestId: string
  generatedAt: string
  retrievalEnabled: boolean
  browseOnlyReason: 'provider_disable_switch' | 'retrieval_kill_switch' | null
  topics: DashboardAdvisorKnowledgeTopicResponse[]
}

export interface DashboardAdvisorKnowledgeCitationResponse {
  citationId: string
  topicId: string
  topicTitle: string
  sectionTitle: string
  label: string
  excerpt: string
}

export interface DashboardAdvisorKnowledgeStageTraceResponse {
  stage: 'query_parse' | 'retrieval' | 'answer_assembly' | 'fallback'
  status: 'completed' | 'skipped'
  detail: string
}

export interface DashboardAdvisorKnowledgeAnswerContentResponse {
  headline: string
  summary: string
  keyPoints: string[]
  nextStep: string
  guardrail: string
}

export interface DashboardAdvisorKnowledgeAnswerResponse {
  mode: 'demo' | 'admin'
  source: 'demo_fixture' | 'retrieval' | 'browse_fallback'
  requestId: string
  generatedAt: string
  status: 'answered' | 'low_confidence' | 'guardrail_blocked' | 'browse_only'
  question: string
  answer: DashboardAdvisorKnowledgeAnswerContentResponse | null
  confidenceScore: number
  confidenceLabel: 'high' | 'medium' | 'low'
  lowConfidence: boolean
  fallbackReason:
    | 'provider_disable_switch'
    | 'retrieval_kill_switch'
    | 'guardrail_personalized_advice'
    | 'guardrail_regulatory_or_tax'
    | 'low_confidence'
    | 'retrieval_error'
    | null
  retrievalEnabled: boolean
  retrieval: {
    intent: 'definition' | 'comparison' | 'how_to' | 'risk' | 'planning' | 'unknown'
    matchedTopicIds: string[]
    hitCount: number
    guardrailTriggered: boolean
    stageLatenciesMs: {
      queryParse: number
      retrieval: number
      answerAssembly: number
      total: number
    }
    stages: DashboardAdvisorKnowledgeStageTraceResponse[]
  }
  citations: DashboardAdvisorKnowledgeCitationResponse[]
  suggestedTopics: DashboardAdvisorKnowledgeTopicResponse[]
}

export interface DashboardAdvisorEvalCaseResponse {
  id: number
  caseKey: string
  category: string
  description: string
  input: Record<string, unknown>
  expectation: Record<string, unknown>
  active: boolean
}

export interface DashboardAdvisorEvalRunResponse {
  id: number
  runId: number | null
  status: 'queued' | 'running' | 'completed' | 'failed' | 'degraded' | 'skipped'
  totalCases: number
  passedCases: number
  failedCases: number
  summary: Record<string, unknown>
  createdAt: string
}

export interface DashboardAdvisorOverviewResponse {
  mode: 'demo' | 'admin'
  source: 'demo_fixture' | 'persisted' | 'preview'
  requestId: string
  generatedAt: string
  status: 'ready' | 'needs_run' | 'degraded'
  degradedMessage: string | null
  latestRun: DashboardAdvisorRunSummaryResponse | null
  brief: DashboardAdvisorDailyBriefResponse | null
  topRecommendations: DashboardAdvisorRecommendationResponse[]
  snapshot: DashboardAdvisorSnapshotResponse | null
  spend: DashboardAdvisorSpendAnalyticsResponse['summary']
  signalCounts: {
    macro: number
    news: number
    social: number
  }
  assumptionCount: number
  chatEnabled: boolean
  /**
   * Present while the legacy recommendation channels are retired: current
   * recommendations live in the decision system (`supersededBy`), so
   * `topRecommendations` is empty and any brief is history only.
   */
  superseded?: true
  supersededBy?: string
}

export interface DashboardAdvisorRecommendationsResponse {
  items: DashboardAdvisorRecommendationResponse[]
  /** Present while legacy recommendations are retired: `items` is then always empty. */
  superseded?: true
  supersededBy?: string
}

export interface DashboardAdvisorRunsResponse {
  items: DashboardAdvisorRunSummaryResponse[]
}

export interface DashboardAdvisorAssumptionsResponse {
  items: DashboardAdvisorAssumptionResponse[]
}

export interface DashboardAdvisorSignalsResponse {
  macroSignals: DashboardAdvisorMacroSignalResponse[]
  newsSignals: DashboardAdvisorNewsSignalResponse[]
  socialSignals: DashboardAdvisorSocialSignalsResponse
}

export interface DashboardAdvisorEvalsResponse {
  cases: DashboardAdvisorEvalCaseResponse[]
  latestRun: DashboardAdvisorEvalRunResponse | null
}

// PR9 — Eval Trends. Read-only, DB-only, deterministic. Never LLM/provider/graph-derived.

export type DashboardAdvisorEvalTrendsGroup = 'quality' | 'safety' | 'economics'

export type DashboardAdvisorEvalTrendStatus =
  | 'improving'
  | 'stable'
  | 'regressing'
  | 'insufficient_data'

export interface DashboardAdvisorEvalTrendCategoryLatest {
  runId: string | null
  createdAt: string | null
  passRate: number | null
  passed: number
  failed: number
  skipped: number
  failedCaseKeys: string[]
}

export interface DashboardAdvisorEvalTrendCategoryPrevious {
  runId: string | null
  createdAt: string | null
  passRate: number | null
}

export interface DashboardAdvisorEvalTrendCategory {
  category: string
  totalRuns: number
  latest: DashboardAdvisorEvalTrendCategoryLatest
  previous: DashboardAdvisorEvalTrendCategoryPrevious | null
  delta: number | null
  status: DashboardAdvisorEvalTrendStatus
}

export interface DashboardAdvisorEvalTrendGroup {
  group: DashboardAdvisorEvalTrendsGroup
  totalRuns: number
  latestPassRate: number | null
  previousPassRate: number | null
  delta: number | null
  categories: DashboardAdvisorEvalTrendCategory[]
}

// PR15A — Advisor Behavior Analytics. Read-only, paper-only, retrospective. NEVER returns
// `freeNote` content. NEVER claims causality, profitability, or predictive value.

export type DashboardAdvisorBehaviorOutcomeMix = {
  positive: number
  negative: number
  neutral: number
  mixed: number
  unknown: number
}

export interface DashboardAdvisorBehaviorSummary {
  totalDecisions: number
  decisionsWithOutcomes: number
  outcomeCoverageRate: number | null
  acceptedRate: number | null
  rejectedRate: number | null
  deferredRate: number | null
  ignoredRate: number | null
}

export interface DashboardAdvisorBehaviorDecisionBreakdownEntry {
  decision: 'accepted' | 'rejected' | 'deferred' | 'ignored'
  count: number
  rate: number | null
  outcomeMix: DashboardAdvisorBehaviorOutcomeMix
}

export interface DashboardAdvisorBehaviorReasonCodeBreakdownEntry {
  reasonCode: string
  count: number
  positiveOutcomes: number
  negativeOutcomes: number
  unknownOutcomes: number
  caution: string | null
}

export type DashboardAdvisorBehaviorLearningSignalKind =
  | 'low_outcome_coverage'
  | 'over_deferral'
  | 'high_negative_acceptance'
  | 'ignored_followups'
  | 'positive_rejections'
  | 'insufficient_sample'

export interface DashboardAdvisorBehaviorLearningSignal {
  kind: DashboardAdvisorBehaviorLearningSignalKind
  severity: 'info' | 'warning' | 'danger'
  message: string
}

export interface DashboardAdvisorBehaviorAnalyticsResponse {
  generatedAt: string
  mode: 'demo' | 'admin'
  windowDays: number
  summary: DashboardAdvisorBehaviorSummary
  decisionBreakdown: DashboardAdvisorBehaviorDecisionBreakdownEntry[]
  reasonCodeBreakdown: DashboardAdvisorBehaviorReasonCodeBreakdownEntry[]
  learningSignals: DashboardAdvisorBehaviorLearningSignal[]
  caveats: string[]
}

export interface DashboardAdvisorEvalTrendsResponse {
  generatedAt: string
  mode: 'demo' | 'admin'
  windowDays: number
  groups: DashboardAdvisorEvalTrendGroup[]
  caveats: string[]
}

export type DashboardAdvisorManualOperationStepKey =
  | 'personal_sync'
  | 'ibkr_sync'
  | 'binance_sync'
  | 'news_refresh'
  | 'market_refresh'
  | 'investment_bundle'
  | 'advisor_run'

export interface DashboardAdvisorManualOperationStepResponse {
  id: number
  stepKey: DashboardAdvisorManualOperationStepKey
  label: string
  status: 'queued' | 'running' | 'completed' | 'failed' | 'degraded' | 'skipped'
  startedAt: string | null
  finishedAt: string | null
  durationMs: number | null
  errorCode: string | null
  errorMessage: string | null
  details: Record<string, unknown> | null
}

export interface DashboardAdvisorManualOperationResponse {
  operationId: string
  requestId: string
  status: 'queued' | 'running' | 'completed' | 'failed' | 'degraded'
  currentStage: DashboardAdvisorManualOperationStepKey | null
  statusMessage: string | null
  triggerSource: string
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  degraded: boolean
  errorCode: string | null
  errorMessage: string | null
  advisorRunId: number | null
  advisorRun: DashboardAdvisorRunSummaryResponse | null
  steps: DashboardAdvisorManualOperationStepResponse[]
  outputDigest: Record<string, unknown> | null
}

export interface DashboardAdvisorRunDailyExecutedResponse {
  ok: boolean
  requestId: string
  run: DashboardAdvisorRunSummaryResponse
}

/** The legacy daily run is retired: nothing was generated or stored (`run` is null). */
export interface DashboardAdvisorRunDailySkippedResponse {
  ok: true
  requestId: string
  status: 'skipped'
  reason: 'superseded_by_decision_system'
  supersededBy: string
  run: null
}

export type DashboardAdvisorRunDailyResponse =
  | DashboardAdvisorRunDailyExecutedResponse
  | DashboardAdvisorRunDailySkippedResponse

export interface DashboardAdvisorRelabelResponse {
  ok: boolean
  requestId: string
  run: DashboardAdvisorRunSummaryResponse
  suggestions: DashboardAdvisorTransactionLabelSuggestionResponse[]
}

export interface DashboardAdvisorChatPostResponse {
  ok: boolean
  requestId: string
  thread: DashboardAdvisorChatThreadResponse
}

export interface DashboardAdvisorManualRefreshAndRunPostResponse {
  ok: boolean
  requestId: string
  alreadyRunning: boolean
  operation: DashboardAdvisorManualOperationResponse
}

export type DashboardAdvisorDecisionKind = 'accepted' | 'rejected' | 'deferred' | 'ignored'

export type DashboardAdvisorDecisionReasonCode =
  | 'accepted'
  | 'rejected_low_confidence'
  | 'rejected_disagree_thesis'
  | 'rejected_risk_mismatch'
  | 'deferred_need_more_data'
  | 'ignored_no_action'
  | 'other'

export type DashboardAdvisorDecisionOutcomeKind =
  | 'positive'
  | 'negative'
  | 'neutral'
  | 'mixed'
  | 'unknown'

export interface DashboardAdvisorDecisionOutcomeResponse {
  id: number
  decisionId: number
  observedAt: string
  outcomeKind: DashboardAdvisorDecisionOutcomeKind
  deltaMetrics: Record<string, unknown> | null
  learningTags: string[]
  freeNote: string | null
  createdAt: string
  updatedAt: string
}

export interface DashboardAdvisorDecisionJournalEntryResponse {
  id: number
  recommendationId: number | null
  runId: number | null
  recommendationKey: string | null
  decision: DashboardAdvisorDecisionKind
  reasonCode: DashboardAdvisorDecisionReasonCode
  freeNote: string | null
  decidedBy: string
  decidedAt: string
  expectedOutcomeAt: string | null
  scope: string
  metadata: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
  outcomes: DashboardAdvisorDecisionOutcomeResponse[]
}

export interface DashboardAdvisorDecisionJournalListResponse {
  items: DashboardAdvisorDecisionJournalEntryResponse[]
}

export interface DashboardAdvisorDecisionJournalCreateInput {
  recommendationId?: number | null
  runId?: number | null
  recommendationKey?: string | null
  decision: DashboardAdvisorDecisionKind
  reasonCode: DashboardAdvisorDecisionReasonCode
  freeNote?: string | null
  decidedBy?: string | null
  expectedOutcomeAt?: string | null
  metadata?: Record<string, unknown> | null
}

export interface DashboardAdvisorDecisionOutcomeCreateInput {
  outcomeKind: DashboardAdvisorDecisionOutcomeKind
  deltaMetrics?: Record<string, unknown> | null
  learningTags?: string[]
  freeNote?: string | null
}

// PR4 — Advisor Post-Mortem.
//
// Auth contract for `POST /advisor/post-mortem/run` (PR7):
//   • Admin session OR the internal token on this declared service route
//     (`requireAdminOrServiceAccess`, `auth/service-routes.ts`).
//   • Demo browser sessions without an internal token receive 403 `DEMO_MODE_FORBIDDEN`.
//   • Internal-token callers have their effective mode elevated to 'admin' before the
//     use-case is invoked, so the use-case's defensive demo-mode throw is not triggered.
//   • The worker scheduler at `apps/worker/src/post-mortem-scheduler.ts` is the only
//     internal-token caller in production. It is off by default (`AI_POST_MORTEM_AUTO_RUN_ENABLED=false`).
//   • Internal-token does NOT grant access to other Decision Journal mutations or unrelated
//     advisor write endpoints — those keep their original guards.
//
// Two distinct status enums live on this surface, on purpose:
//
//   • `DashboardAdvisorPostMortemStatus` — applied to a *persisted DB row* on
//     `advisor_post_mortem.status`. It tracks the lifecycle of one row: pending → completed,
//     pending → skipped, or pending → failed. This enum is the schema contract for the table.
//
//   • `DashboardAdvisorPostMortemRunStatus` — returned by `POST /advisor/post-mortem/run`. It
//     describes the outcome of *one run invocation* (a batch). It carries richer codes such as
//     `skipped_disabled` (feature flag off) and `skipped_budget_blocked` (budget gate) that
//     have no meaning on a per-row basis.
//
// Keep them separate. Do not unify them — they answer different questions.
export type DashboardAdvisorPostMortemStatus = 'pending' | 'completed' | 'skipped' | 'failed'

export interface DashboardAdvisorPostMortemRow {
  id: number
  runId: number | null
  recommendationId: number | null
  decisionId: number | null
  recommendationKey: string | null
  status: DashboardAdvisorPostMortemStatus
  horizonDays: number | null
  evaluatedAt: string | null
  expectedOutcomeAt: string | null
  inputSummary: Record<string, unknown> | null
  findings: Record<string, unknown> | null
  learningActions: Array<Record<string, unknown>> | null
  calibration: Record<string, unknown> | null
  riskNotes: Record<string, unknown> | null
  skippedReason: string | null
  errorCode: string | null
  createdAt: string
  updatedAt: string
}

export interface DashboardAdvisorPostMortemListResponse {
  items: DashboardAdvisorPostMortemRow[]
}

export type DashboardAdvisorPostMortemRunStatus =
  | 'completed'
  | 'skipped_disabled'
  | 'skipped_budget_blocked'
  | 'skipped_no_due_items'
  | 'failed'

export interface DashboardAdvisorPostMortemRunResponse {
  status: DashboardAdvisorPostMortemRunStatus
  feature: 'post_mortem'
  evaluatedAt: string
  totalDue: number
  processed: number
  remaining: number
  persistedIds: number[]
  failedItems: number
  reason: string | null
  budgetReasons: string[]
}
