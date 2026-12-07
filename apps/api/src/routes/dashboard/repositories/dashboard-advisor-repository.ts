import { computeAiBudgetState } from '@finance-os/ai'
import {
  isManualOperationTerminalStatus,
  reconcileManualOperationStepForDisplay,
  resolveOrphanStepClosure,
} from '@finance-os/ai/manual-operation-recovery'
import { isAiRunTerminalStatus } from '@finance-os/ai/run-status'
import { schema } from '@finance-os/db'
import { and, asc, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm'
import { recoverOrphanedManualOperationSteps } from '../../ops/recover-orphaned-manual-operation-steps'
import type {
  DashboardAdvisorAssumptionsResponse,
  DashboardAdvisorChatPostResponse,
  DashboardAdvisorDailyBriefResponse,
  DashboardAdvisorDecisionJournalEntryResponse,
  DashboardAdvisorDecisionJournalListResponse,
  DashboardAdvisorDecisionKind,
  DashboardAdvisorDecisionOutcomeKind,
  DashboardAdvisorDecisionOutcomeResponse,
  DashboardAdvisorDecisionReasonCode,
  DashboardAdvisorEvalRunResponse,
  DashboardAdvisorEvalsResponse,
  DashboardAdvisorManualOperationResponse,
  DashboardAdvisorRecommendationChallengeResponse,
  DashboardAdvisorRecommendationsResponse,
  DashboardAdvisorRunSummaryResponse,
  DashboardAdvisorSignalsResponse,
  DashboardAdvisorSpendAnalyticsResponse,
  DashboardAdvisorSnapshotResponse,
  DashboardAdvisorTransactionLabelSuggestionResponse,
  DashboardAdvisorUsageSummaryResponse,
} from '../advisor-contract'
import type { ApiDb, DashboardAdvisorRepository } from '../types'
import { formatNumberOrDefault } from '../utils/number-format'

const toNumber = (value: unknown) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'string') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }

  return 0
}

const toNumericString = (value: unknown, digits = 6) =>
  formatNumberOrDefault({ value, digits, fallback: 0 })

const toIsoString = (value: Date | null | undefined) => value?.toISOString() ?? null

const JOURNAL_LIST_LIMIT_DEFAULT = 50
const JOURNAL_LIST_LIMIT_MAX = 200

const clampJournalLimit = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) {
    return JOURNAL_LIST_LIMIT_DEFAULT
  }
  return Math.min(Math.floor(value), JOURNAL_LIST_LIMIT_MAX)
}

const KNOWN_DECISION_KINDS: ReadonlySet<DashboardAdvisorDecisionKind> = new Set([
  'accepted',
  'rejected',
  'deferred',
  'ignored',
])

const KNOWN_OUTCOME_KINDS: ReadonlySet<DashboardAdvisorDecisionOutcomeKind> = new Set([
  'positive',
  'negative',
  'neutral',
  'mixed',
  'unknown',
])

const KNOWN_REASON_CODES: ReadonlySet<DashboardAdvisorDecisionReasonCode> = new Set([
  'accepted',
  'rejected_low_confidence',
  'rejected_disagree_thesis',
  'rejected_risk_mismatch',
  'deferred_need_more_data',
  'ignored_no_action',
  'other',
])

const normalizeDecisionKind = (raw: string): DashboardAdvisorDecisionKind =>
  KNOWN_DECISION_KINDS.has(raw as DashboardAdvisorDecisionKind)
    ? (raw as DashboardAdvisorDecisionKind)
    : 'ignored'

const normalizeReasonCode = (raw: string): DashboardAdvisorDecisionReasonCode =>
  KNOWN_REASON_CODES.has(raw as DashboardAdvisorDecisionReasonCode)
    ? (raw as DashboardAdvisorDecisionReasonCode)
    : 'other'

const normalizeOutcomeKind = (raw: string): DashboardAdvisorDecisionOutcomeKind =>
  KNOWN_OUTCOME_KINDS.has(raw as DashboardAdvisorDecisionOutcomeKind)
    ? (raw as DashboardAdvisorDecisionOutcomeKind)
    : 'unknown'

interface AdvisorDecisionJournalRow {
  id: number
  recommendationId: number | null
  runId: number | null
  recommendationKey: string | null
  decision: string
  reasonCode: string
  freeNote: string | null
  decidedBy: string
  decidedAt: Date
  expectedOutcomeAt: Date | null
  scope: string
  metadata: Record<string, unknown> | null
  createdAt: Date
  updatedAt: Date
}

interface AdvisorDecisionOutcomeRow {
  id: number
  decisionId: number
  observedAt: Date
  outcomeKind: string
  deltaMetrics: Record<string, unknown> | null
  learningTags: string[]
  freeNote: string | null
  createdAt: Date
  updatedAt: Date
}

const mapDecisionOutcomeRow = (
  row: AdvisorDecisionOutcomeRow
): DashboardAdvisorDecisionOutcomeResponse => ({
  id: row.id,
  decisionId: row.decisionId,
  observedAt: row.observedAt.toISOString(),
  outcomeKind: normalizeOutcomeKind(row.outcomeKind),
  deltaMetrics: row.deltaMetrics ?? null,
  learningTags: row.learningTags ?? [],
  freeNote: row.freeNote ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})

const mapDecisionJournalRow = (
  row: AdvisorDecisionJournalRow,
  outcomes: DashboardAdvisorDecisionOutcomeResponse[]
): DashboardAdvisorDecisionJournalEntryResponse => ({
  id: row.id,
  recommendationId: row.recommendationId ?? null,
  runId: row.runId ?? null,
  recommendationKey: row.recommendationKey ?? null,
  decision: normalizeDecisionKind(row.decision),
  reasonCode: normalizeReasonCode(row.reasonCode),
  freeNote: row.freeNote ?? null,
  decidedBy: row.decidedBy,
  decidedAt: row.decidedAt.toISOString(),
  expectedOutcomeAt: toIsoString(row.expectedOutcomeAt),
  scope: row.scope,
  metadata: row.metadata ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  outcomes,
})

const startOfToday = () => {
  const now = new Date()
  now.setUTCHours(0, 0, 0, 0)
  return now
}

const startOfMonth = () => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
}

const formatDateOnly = (value: Date) => value.toISOString().slice(0, 10)

const buildUsageSummary = async ({
  db,
  runId,
}: {
  db: ApiDb
  runId: number
}): Promise<DashboardAdvisorUsageSummaryResponse> => {
  const [row] = await db
    .select({
      totalCalls: sql<number>`count(*)::int`,
      totalInputTokens: sql<number>`coalesce(sum(${schema.aiModelUsage.inputTokens}), 0)::int`,
      totalOutputTokens: sql<number>`coalesce(sum(${schema.aiModelUsage.outputTokens}), 0)::int`,
      totalCostUsd: sql<string>`coalesce(sum(${schema.aiModelUsage.estimatedCostUsd}), 0)::text`,
      totalCostEur: sql<string>`coalesce(sum(${schema.aiModelUsage.estimatedCostEur}), 0)::text`,
    })
    .from(schema.aiModelUsage)
    .where(eq(schema.aiModelUsage.runId, runId))

  return {
    totalCalls: row?.totalCalls ?? 0,
    totalInputTokens: row?.totalInputTokens ?? 0,
    totalOutputTokens: row?.totalOutputTokens ?? 0,
    totalCostUsd: toNumber(row?.totalCostUsd),
    totalCostEur: toNumber(row?.totalCostEur),
  }
}

const getBudgetState = async ({
  db,
  dailyBudgetUsd,
  monthlyBudgetUsd,
  challengerDisableRatio,
  deepAnalysisDisableRatio,
}: {
  db: ApiDb
  dailyBudgetUsd: number
  monthlyBudgetUsd: number
  challengerDisableRatio: number
  deepAnalysisDisableRatio: number
}) => {
  const [dailyRow, monthlyRow] = await Promise.all([
    db
      .select({
        amountUsd: sql<string>`coalesce(sum(${schema.aiCostLedger.amountUsd}), 0)::text`,
      })
      .from(schema.aiCostLedger)
      .where(eq(schema.aiCostLedger.ledgerDate, formatDateOnly(startOfToday()))),
    db
      .select({
        amountUsd: sql<string>`coalesce(sum(${schema.aiCostLedger.amountUsd}), 0)::text`,
      })
      .from(schema.aiCostLedger)
      .where(gte(schema.aiCostLedger.createdAt, startOfMonth())),
  ])

  return computeAiBudgetState({
    dailyUsdSpent: toNumber(dailyRow[0]?.amountUsd),
    monthlyUsdSpent: toNumber(monthlyRow[0]?.amountUsd),
    dailyBudgetUsd,
    monthlyBudgetUsd,
    challengerDisableRatio,
    deepAnalysisDisableRatio,
  })
}

const mapRunSummary = async ({
  db,
  row,
}: {
  db: ApiDb
  row: {
    id: number
    runType: 'daily' | 'chat' | 'relabel' | 'eval'
    status: 'queued' | 'running' | 'completed' | 'failed' | 'degraded' | 'skipped'
    triggerSource: string
    requestId: string
    startedAt: Date
    finishedAt: Date | null
    durationMs: number | null
    degraded: boolean
    fallbackReason: string | null
    errorCode: string | null
    errorMessage: string | null
    budgetState: Record<string, unknown> | null
  }
}): Promise<DashboardAdvisorRunSummaryResponse> => ({
  id: row.id,
  runType: row.runType,
  status: row.status,
  triggerSource: row.triggerSource,
  requestId: row.requestId,
  startedAt: row.startedAt.toISOString(),
  finishedAt: toIsoString(row.finishedAt),
  durationMs: row.durationMs,
  degraded: row.degraded,
  fallbackReason: row.fallbackReason,
  errorCode: row.errorCode,
  errorMessage: row.errorMessage,
  budgetState: row.budgetState as DashboardAdvisorRunSummaryResponse['budgetState'],
  usageSummary: await buildUsageSummary({
    db,
    runId: row.id,
  }),
})

const mapManualOperationStepRows = (
  rows: Array<{
    id: number
    stepKey: string
    label: string
    status: 'queued' | 'running' | 'completed' | 'failed' | 'degraded' | 'skipped'
    startedAt: Date | null
    finishedAt: Date | null
    durationMs: number | null
    errorCode: string | null
    errorMessage: string | null
    details: Record<string, unknown> | null
  }>
) =>
  rows.map(row => ({
    id: row.id,
    stepKey: row.stepKey as DashboardAdvisorManualOperationResponse['steps'][number]['stepKey'],
    label: row.label,
    status: row.status,
    startedAt: toIsoString(row.startedAt),
    finishedAt: toIsoString(row.finishedAt),
    durationMs: row.durationMs,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    details: row.details,
  }))

const getManualOperationByPredicate = async ({
  db,
  whereClause,
}: {
  db: ApiDb
  whereClause: SQL
}) => {
  const [row] = await db
    .select({
      id: schema.aiManualOperation.id,
      status: schema.aiManualOperation.status,
      requestId: schema.aiManualOperation.requestId,
      currentStage: schema.aiManualOperation.currentStage,
      statusMessage: schema.aiManualOperation.statusMessage,
      triggerSource: schema.aiManualOperation.triggerSource,
      startedAt: schema.aiManualOperation.startedAt,
      finishedAt: schema.aiManualOperation.finishedAt,
      durationMs: schema.aiManualOperation.durationMs,
      degraded: schema.aiManualOperation.degraded,
      errorCode: schema.aiManualOperation.errorCode,
      errorMessage: schema.aiManualOperation.errorMessage,
      advisorRunId: schema.aiManualOperation.advisorRunId,
      outputDigest: schema.aiManualOperation.outputDigest,
    })
    .from(schema.aiManualOperation)
    .where(whereClause)
    .orderBy(desc(schema.aiManualOperation.startedAt), desc(schema.aiManualOperation.id))
    .limit(1)

  if (!row) {
    return null
  }

  const [stepRows, advisorRunRow] = await Promise.all([
    db
      .select({
        id: schema.aiManualOperationStep.id,
        stepKey: schema.aiManualOperationStep.stepKey,
        label: schema.aiManualOperationStep.label,
        status: schema.aiManualOperationStep.status,
        startedAt: schema.aiManualOperationStep.startedAt,
        finishedAt: schema.aiManualOperationStep.finishedAt,
        durationMs: schema.aiManualOperationStep.durationMs,
        errorCode: schema.aiManualOperationStep.errorCode,
        errorMessage: schema.aiManualOperationStep.errorMessage,
        details: schema.aiManualOperationStep.details,
      })
      .from(schema.aiManualOperationStep)
      .where(eq(schema.aiManualOperationStep.operationId, row.id))
      .orderBy(schema.aiManualOperationStep.id),
    row.advisorRunId === null
      ? Promise.resolve(null)
      : db
          .select({
            id: schema.aiRun.id,
            runType: schema.aiRun.runType,
            status: schema.aiRun.status,
            triggerSource: schema.aiRun.triggerSource,
            requestId: schema.aiRun.requestId,
            startedAt: schema.aiRun.startedAt,
            finishedAt: schema.aiRun.finishedAt,
            durationMs: schema.aiRun.durationMs,
            degraded: schema.aiRun.degraded,
            fallbackReason: schema.aiRun.fallbackReason,
            errorCode: schema.aiRun.errorCode,
            errorMessage: schema.aiRun.errorMessage,
            budgetState: schema.aiRun.budgetState,
          })
          .from(schema.aiRun)
          .where(eq(schema.aiRun.id, row.advisorRunId))
          .limit(1)
          .then(rows => rows[0] ?? null),
  ])

  return {
    operationId: row.id,
    requestId: row.requestId,
    status: row.status,
    currentStage: row.currentStage as DashboardAdvisorManualOperationResponse['currentStage'],
    statusMessage: row.statusMessage,
    triggerSource: row.triggerSource,
    startedAt: row.startedAt.toISOString(),
    finishedAt: toIsoString(row.finishedAt),
    durationMs: row.durationMs,
    degraded: row.degraded,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    advisorRunId: row.advisorRunId,
    advisorRun: advisorRunRow
      ? await mapRunSummary({
          db,
          row: advisorRunRow,
        })
      : null,
    // Defensive display reconciliation: a terminal operation must never expose
    // a still-active child step (it would render as a phantom "en cours"). The
    // write-side cascade keeps the DB clean going forward; this guards any
    // legacy/in-flight row at read time without mutating storage.
    steps: mapManualOperationStepRows(stepRows).map(step =>
      reconcileManualOperationStepForDisplay(step, row.status)
    ),
    outputDigest: row.outputDigest,
  } satisfies DashboardAdvisorManualOperationResponse
}

const getLatestDailyRunRow = async (db: ApiDb) => {
  const [row] = await db
    .select({
      id: schema.aiRun.id,
      runType: schema.aiRun.runType,
      status: schema.aiRun.status,
      triggerSource: schema.aiRun.triggerSource,
      requestId: schema.aiRun.requestId,
      startedAt: schema.aiRun.startedAt,
      finishedAt: schema.aiRun.finishedAt,
      durationMs: schema.aiRun.durationMs,
      degraded: schema.aiRun.degraded,
      fallbackReason: schema.aiRun.fallbackReason,
      errorCode: schema.aiRun.errorCode,
      errorMessage: schema.aiRun.errorMessage,
      budgetState: schema.aiRun.budgetState,
    })
    .from(schema.aiRun)
    .where(eq(schema.aiRun.runType, 'daily'))
    .orderBy(desc(schema.aiRun.startedAt), desc(schema.aiRun.id))
    .limit(1)

  return row ?? null
}

const getSnapshotByRunId = async ({
  db,
  runId,
}: {
  db: ApiDb
  runId: number
}): Promise<DashboardAdvisorSnapshotResponse | null> => {
  const [row] = await db
    .select()
    .from(schema.aiPortfolioSnapshot)
    .where(eq(schema.aiPortfolioSnapshot.runId, runId))
    .limit(1)

  if (!row) {
    return null
  }

  return {
    id: row.id,
    runId: row.runId,
    asOfDate: row.asOfDate,
    range: row.range as DashboardAdvisorSnapshotResponse['range'],
    currency: row.currency,
    riskProfile: row.riskProfile,
    metrics: row.metrics,
    allocationBuckets: row.allocationBuckets,
    assetClassAllocations: row.assetClassAllocations,
    driftSignals: row.driftSignals,
    scenarios: row.scenarios,
    diagnostics: row.diagnostics,
  }
}

const getDailyBriefByRunId = async ({
  db,
  runId,
}: {
  db: ApiDb
  runId: number
}): Promise<DashboardAdvisorDailyBriefResponse | null> => {
  const [row] = await db
    .select()
    .from(schema.aiDailyBrief)
    .where(eq(schema.aiDailyBrief.runId, runId))
    .orderBy(desc(schema.aiDailyBrief.createdAt), desc(schema.aiDailyBrief.id))
    .limit(1)

  if (!row) {
    return null
  }

  return {
    id: row.id,
    runId: row.runId,
    title: row.title,
    summary: row.summary,
    keyFacts: row.keyFacts,
    opportunities: row.opportunities,
    risks: row.risks,
    watchItems: row.watchItems,
    recommendationNotes: row.recommendationNotes,
    provider: row.provider ?? null,
    model: row.model ?? null,
    createdAt: row.createdAt.toISOString(),
  }
}

const getChallengesByRecommendationIds = async ({
  db,
  recommendationIds,
}: {
  db: ApiDb
  recommendationIds: number[]
}) => {
  if (recommendationIds.length === 0) {
    return new Map<number, DashboardAdvisorRecommendationChallengeResponse>()
  }

  const rows = await db
    .select()
    .from(schema.aiRecommendationChallenge)
    .where(inArray(schema.aiRecommendationChallenge.recommendationId, recommendationIds))

  return new Map(
    rows.map(row => [
      row.recommendationId,
      {
        id: row.id,
        status: row.status,
        summary: row.summary,
        contradictions: row.contradictions,
        missingSignals: row.missingSignals,
        confidenceAdjustment: toNumber(row.confidenceAdjustment),
        provider: row.provider ?? null,
        model: row.model ?? null,
        createdAt: row.createdAt.toISOString(),
      } satisfies DashboardAdvisorRecommendationChallengeResponse,
    ])
  )
}

const getRecommendationsByRunId = async ({
  db,
  runId,
  limit,
}: {
  db: ApiDb
  runId: number
  limit: number
}): Promise<DashboardAdvisorRecommendationsResponse> => {
  const rows = await db
    .select()
    .from(schema.aiRecommendation)
    .where(eq(schema.aiRecommendation.runId, runId))
    .orderBy(desc(schema.aiRecommendation.priorityScore), desc(schema.aiRecommendation.id))
    .limit(limit)

  const challengesByRecommendationId = await getChallengesByRecommendationIds({
    db,
    recommendationIds: rows.map(row => row.id),
  })

  return {
    items: rows.map(row => ({
      id: row.id,
      runId: row.runId,
      recommendationKey: row.recommendationKey,
      type: row.type,
      category: row.category,
      title: row.title,
      description: row.description,
      whyNow: row.whyNow,
      evidence: row.evidence,
      assumptions: row.assumptions,
      confidence: toNumber(row.confidence),
      riskLevel: row.riskLevel,
      expectedImpact: row.expectedImpact,
      effort: row.effort,
      reversibility: row.reversibility,
      blockingFactors: row.blockingFactors,
      alternatives: row.alternatives,
      deterministicMetricsUsed: row.deterministicMetricsUsed,
      llmModelsUsed: row.llmModelsUsed,
      challengerStatus: row.challengerStatus,
      priorityScore: row.priorityScore,
      expiresAt: toIsoString(row.expiresAt),
      createdAt: row.createdAt.toISOString(),
      challenge: challengesByRecommendationId.get(row.id) ?? null,
    })),
  }
}

const getAssumptionsByRunId = async ({
  db,
  runId,
  limit,
}: {
  db: ApiDb
  runId: number
  limit: number
}) => {
  const rows = await db
    .select()
    .from(schema.aiAssumptionLog)
    .where(eq(schema.aiAssumptionLog.runId, runId))
    .orderBy(desc(schema.aiAssumptionLog.id))
    .limit(limit)

  return {
    items: rows.map(row => ({
      id: row.id,
      runId: row.runId,
      assumptionKey: row.assumptionKey,
      source: row.source,
      value: row.value,
      justification: row.justification,
      createdAt: row.createdAt.toISOString(),
    })),
  } satisfies DashboardAdvisorAssumptionsResponse
}

const getSignalsByRunId = async ({
  db,
  runId,
  limit,
}: {
  db: ApiDb
  runId: number
  limit: number
}): Promise<DashboardAdvisorSignalsResponse> => {
  const [macroRows, newsRows] = await Promise.all([
    db
      .select()
      .from(schema.aiMacroSignal)
      .where(eq(schema.aiMacroSignal.runId, runId))
      .orderBy(desc(schema.aiMacroSignal.severity), desc(schema.aiMacroSignal.id))
      .limit(limit),
    db
      .select()
      .from(schema.aiNewsSignal)
      .where(eq(schema.aiNewsSignal.runId, runId))
      .orderBy(desc(schema.aiNewsSignal.severity), desc(schema.aiNewsSignal.id))
      .limit(limit),
  ])

  return {
    macroSignals: macroRows.map(row => ({
      id: row.id,
      runId: row.runId,
      signalKey: row.signalKey,
      title: row.title,
      direction: row.direction,
      severity: row.severity,
      confidence: row.confidence,
      facts: row.facts,
      hypotheses: row.hypotheses,
      implications: row.implications,
      sourceRefs: row.sourceRefs,
      createdAt: row.createdAt.toISOString(),
    })),
    newsSignals: newsRows.map(row => ({
      id: row.id,
      runId: row.runId,
      signalKey: row.signalKey,
      title: row.title,
      eventType: row.eventType,
      direction: row.direction,
      severity: row.severity,
      confidence: row.confidence,
      publishedAt: toIsoString(row.publishedAt),
      supportingUrls: row.supportingUrls,
      affectedEntities: row.affectedEntities,
      affectedSectors: row.affectedSectors,
      whyItMatters: row.whyItMatters,
      createdAt: row.createdAt.toISOString(),
    })),
    socialSignals: {
      mode: 'off',
      usedInAdvisorContext: false,
      droppedReason: 'policy_off',
      freshnessState: 'empty',
      deterministicFactsPriority: true,
      maxSignalsPerRun: 0,
      maxExternalSharePct: 0,
      included: [],
      excluded: [],
      exclusionSummary: {},
      decisionLedger: {
        xSignalCandidates: 0,
        xSignalIncluded: 0,
        xSignalExcluded: 0,
        advisorSocialSharePct: 0,
        xSignalCapHit: false,
        trustTierContribution: {},
        freshnessHistogram: {},
        inclusionScoreBreakdown: {
          total: 0,
          trust: 0,
          recency: 0,
          convergence: 0,
          novelty: 0,
          curation: 0,
        },
        exclusionReasonBreakdown: {},
      },
    },
  }
}

const buildAnomalies = ({
  budgetState,
  dailySeries,
}: {
  budgetState: DashboardAdvisorSpendAnalyticsResponse['summary']
  dailySeries: DashboardAdvisorSpendAnalyticsResponse['daily']
}) => {
  const anomalies: DashboardAdvisorSpendAnalyticsResponse['anomalies'] = []

  if (budgetState.dailyUsdSpent >= budgetState.dailyBudgetUsd && budgetState.dailyBudgetUsd > 0) {
    anomalies.push({
      severity: 'critical',
      kind: 'daily_budget',
      message: 'Le budget IA journalier est depasse. Les runs profonds doivent se degrader.',
    })
  } else if (
    budgetState.dailyBudgetUsd > 0 &&
    budgetState.dailyUsdSpent / budgetState.dailyBudgetUsd >= 0.8
  ) {
    anomalies.push({
      severity: 'warning',
      kind: 'daily_budget',
      message: 'Le budget IA journalier approche du seuil d alerte.',
    })
  }

  if (
    budgetState.monthlyUsdSpent >= budgetState.monthlyBudgetUsd &&
    budgetState.monthlyBudgetUsd > 0
  ) {
    anomalies.push({
      severity: 'critical',
      kind: 'monthly_budget',
      message: 'Le budget IA mensuel est depasse. Les features IA doivent se degrader.',
    })
  } else if (
    budgetState.monthlyBudgetUsd > 0 &&
    budgetState.monthlyUsdSpent / budgetState.monthlyBudgetUsd >= 0.8
  ) {
    anomalies.push({
      severity: 'warning',
      kind: 'monthly_budget',
      message: 'Le budget IA mensuel approche du seuil d alerte.',
    })
  }

  if (dailySeries.length >= 7) {
    const today = dailySeries[dailySeries.length - 1]?.usd ?? 0
    const history = dailySeries.slice(-8, -1)
    const average = history.reduce((sum, item) => sum + item.usd, 0) / Math.max(history.length, 1)
    if (average > 0 && today > average * 1.8) {
      anomalies.push({
        severity: 'warning',
        kind: 'usage_spike',
        message: 'Le spend IA du jour est nettement au-dessus de la moyenne recente.',
      })
    }
  }

  return anomalies
}

export const createDashboardAdvisorRepository = ({
  db,
}: {
  db: ApiDb
}): DashboardAdvisorRepository => {
  return {
    async createRun(input) {
      const [created] = await db
        .insert(schema.aiRun)
        .values({
          runType: input.runType,
          status: input.status,
          mode: input.mode,
          triggerSource: input.triggerSource,
          requestId: input.requestId,
          degraded: input.degraded,
          ...(input.fallbackReason !== undefined ? { fallbackReason: input.fallbackReason } : {}),
          ...(input.inputDigest !== undefined ? { inputDigest: input.inputDigest } : {}),
          ...(input.budgetState !== undefined ? { budgetState: input.budgetState } : {}),
          ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
        })
        .returning({ id: schema.aiRun.id })

      if (!created) {
        throw new Error('Failed to create AI run')
      }

      return created.id
    },

    async updateRun(input) {
      await db
        .update(schema.aiRun)
        .set({
          status: input.status,
          degraded: input.degraded,
          ...(input.finishedAt !== undefined ? { finishedAt: input.finishedAt } : {}),
          ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
          ...(input.fallbackReason !== undefined ? { fallbackReason: input.fallbackReason } : {}),
          ...(input.errorCode !== undefined ? { errorCode: input.errorCode } : {}),
          ...(input.errorMessage !== undefined ? { errorMessage: input.errorMessage } : {}),
          ...(input.outputDigest !== undefined ? { outputDigest: input.outputDigest } : {}),
          ...(input.budgetState !== undefined ? { budgetState: input.budgetState } : {}),
          ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.aiRun.id, input.runId))
    },

    async upsertPromptTemplate(input) {
      await db
        .insert(schema.aiPromptTemplate)
        .values({
          templateKey: input.templateKey,
          version: input.version,
          description: input.description,
          schemaName: input.schemaName,
          systemPrompt: input.systemPrompt,
          userPromptTemplate: input.userPromptTemplate,
          schema: input.schema,
        })
        .onConflictDoUpdate({
          target: [schema.aiPromptTemplate.templateKey, schema.aiPromptTemplate.version],
          set: {
            description: sql`excluded.description`,
            schemaName: sql`excluded.schema_name`,
            systemPrompt: sql`excluded.system_prompt`,
            userPromptTemplate: sql`excluded.user_prompt_template`,
            schema: sql`excluded.schema`,
            active: true,
            updatedAt: new Date(),
          },
        })
    },

    async upsertEvalCases(cases) {
      if (cases.length === 0) {
        return
      }

      for (const item of cases) {
        await db
          .insert(schema.aiEvalCase)
          .values({
            caseKey: item.caseKey,
            category: item.category,
            description: item.description,
            input: item.input,
            expectation: item.expectation,
          })
          .onConflictDoUpdate({
            target: schema.aiEvalCase.caseKey,
            set: {
              category: sql`excluded.category`,
              description: sql`excluded.description`,
              input: sql`excluded.input`,
              expectation: sql`excluded.expectation`,
              active: true,
              updatedAt: new Date(),
            },
          })
      }
    },

    async createRunStep(input) {
      const [created] = await db
        .insert(schema.aiRunStep)
        .values({
          runId: input.runId,
          stepKey: input.stepKey,
          status: input.status,
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          ...(input.promptTemplateKey ? { promptTemplateKey: input.promptTemplateKey } : {}),
          ...(input.promptTemplateVersion
            ? { promptTemplateVersion: input.promptTemplateVersion }
            : {}),
          ...(input.startedAt ? { startedAt: input.startedAt } : {}),
          ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
        })
        .returning({ id: schema.aiRunStep.id })

      if (!created) {
        throw new Error('Failed to create AI run step')
      }

      return created.id
    },

    async updateRunStep(input) {
      await db
        .update(schema.aiRunStep)
        .set({
          status: input.status,
          ...(input.finishedAt !== undefined ? { finishedAt: input.finishedAt } : {}),
          ...(input.latencyMs !== undefined ? { latencyMs: input.latencyMs } : {}),
          ...(input.errorCode !== undefined ? { errorCode: input.errorCode } : {}),
          ...(input.errorMessage !== undefined ? { errorMessage: input.errorMessage } : {}),
          ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
        })
        .where(eq(schema.aiRunStep.id, input.stepId))
    },

    async insertModelUsage(input) {
      const createdAt = input.createdAt ?? new Date()
      const [created] = await db
        .insert(schema.aiModelUsage)
        .values({
          ...(input.runId !== undefined ? { runId: input.runId } : {}),
          ...(input.runStepId !== undefined ? { runStepId: input.runStepId } : {}),
          provider: input.provider,
          model: input.model,
          endpointType: input.endpointType,
          feature: input.feature,
          status: input.status,
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
          cachedInputTokens: input.cachedInputTokens,
          cacheWriteTokens: input.cacheWriteTokens,
          ...(input.cacheDuration ? { cacheDuration: input.cacheDuration } : {}),
          batch: input.batch,
          latencyMs: input.latencyMs,
          ...(input.requestId ? { requestId: input.requestId } : {}),
          ...(input.responseId ? { responseId: input.responseId } : {}),
          pricingVersion: input.pricingVersion,
          estimatedCostUsd: toNumericString(input.estimatedCostUsd),
          estimatedCostEur: toNumericString(input.estimatedCostEur),
          usdToEurRate: toNumericString(input.usdToEurRate),
          ...(input.rawUsage !== undefined ? { rawUsage: input.rawUsage } : {}),
          createdAt,
        })
        .returning({ id: schema.aiModelUsage.id })

      await db.insert(schema.aiCostLedger).values({
        ...(input.runId !== undefined ? { runId: input.runId } : {}),
        ...(created ? { modelUsageId: created.id } : {}),
        ledgerDate: formatDateOnly(createdAt),
        provider: input.provider,
        model: input.model,
        feature: input.feature,
        amountUsd: toNumericString(input.estimatedCostUsd),
        amountEur: toNumericString(input.estimatedCostEur),
        pricingVersion: input.pricingVersion,
        createdAt,
      })
    },

    async saveDailyArtifacts(input) {
      await db.transaction(async tx => {
        const [snapshotRow] = await tx
          .insert(schema.aiPortfolioSnapshot)
          .values({
            runId: input.runId,
            asOfDate: input.snapshot.asOfDate,
            range: input.snapshot.range,
            currency: input.snapshot.currency,
            riskProfile: input.snapshot.riskProfile,
            metrics: input.snapshot.metrics,
            allocationBuckets: input.snapshot.allocationBuckets,
            assetClassAllocations: input.snapshot.assetClassAllocations,
            driftSignals: input.snapshot.driftSignals,
            scenarios: input.snapshot.scenarios,
            diagnostics: input.snapshot.diagnostics,
          })
          .returning({ id: schema.aiPortfolioSnapshot.id })

        if (!snapshotRow) {
          throw new Error('Failed to persist AI snapshot')
        }

        if (input.assumptions.length > 0) {
          await tx.insert(schema.aiAssumptionLog).values(
            input.assumptions.map(item => ({
              runId: input.runId,
              snapshotId: snapshotRow.id,
              assumptionKey: item.assumptionKey,
              source: item.source,
              value: item.value,
              justification: item.justification,
            }))
          )
        }

        if (input.brief) {
          await tx.insert(schema.aiDailyBrief).values({
            runId: input.runId,
            snapshotId: snapshotRow.id,
            title: input.brief.title,
            summary: input.brief.summary,
            keyFacts: input.brief.keyFacts,
            opportunities: input.brief.opportunities,
            risks: input.brief.risks,
            watchItems: input.brief.watchItems,
            recommendationNotes: input.brief.recommendationNotes,
            ...(input.brief.provider ? { provider: input.brief.provider } : {}),
            ...(input.brief.model ? { model: input.brief.model } : {}),
            ...(input.brief.promptTemplateKey
              ? { promptTemplateKey: input.brief.promptTemplateKey }
              : {}),
            ...(input.brief.promptTemplateVersion
              ? { promptTemplateVersion: input.brief.promptTemplateVersion }
              : {}),
          })
        }

        for (const item of input.recommendations) {
          const [created] = await tx
            .insert(schema.aiRecommendation)
            .values({
              runId: input.runId,
              snapshotId: snapshotRow.id,
              recommendationKey: item.recommendationKey,
              type: item.type,
              category: item.category,
              title: item.title,
              description: item.description,
              whyNow: item.whyNow,
              evidence: item.evidence,
              assumptions: item.assumptions,
              confidence: toNumericString(item.confidence, 4),
              riskLevel: item.riskLevel,
              expectedImpact: item.expectedImpact,
              effort: item.effort,
              reversibility: item.reversibility,
              blockingFactors: item.blockingFactors,
              alternatives: item.alternatives,
              deterministicMetricsUsed: item.deterministicMetricsUsed,
              llmModelsUsed: item.llmModelsUsed,
              challengerStatus: item.challengerStatus,
              priorityScore: item.priorityScore,
              ...(item.expiresAt ? { expiresAt: item.expiresAt } : {}),
            })
            .returning({ id: schema.aiRecommendation.id })

          if (created && item.challenge) {
            await tx.insert(schema.aiRecommendationChallenge).values({
              recommendationId: created.id,
              runId: input.runId,
              status: item.challenge.status,
              summary: item.challenge.summary,
              contradictions: item.challenge.contradictions,
              missingSignals: item.challenge.missingSignals,
              confidenceAdjustment: toNumericString(item.challenge.confidenceAdjustment, 4),
              ...(item.challenge.provider ? { provider: item.challenge.provider } : {}),
              ...(item.challenge.model ? { model: item.challenge.model } : {}),
            })
          }
        }

        if (input.macroSignals.length > 0) {
          await tx.insert(schema.aiMacroSignal).values(
            input.macroSignals.map(item => ({
              runId: input.runId,
              signalKey: item.signalKey,
              title: item.title,
              direction: item.direction,
              severity: item.severity,
              confidence: item.confidence,
              facts: item.facts,
              hypotheses: item.hypotheses,
              implications: item.implications,
              sourceRefs: item.sourceRefs,
            }))
          )
        }

        if (input.newsSignals.length > 0) {
          await tx.insert(schema.aiNewsSignal).values(
            input.newsSignals.map(item => ({
              runId: input.runId,
              ...(item.newsArticleId ? { newsArticleId: item.newsArticleId } : {}),
              signalKey: item.signalKey,
              title: item.title,
              eventType: item.eventType,
              direction: item.direction,
              severity: item.severity,
              confidence: item.confidence,
              ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
              supportingUrls: item.supportingUrls,
              affectedEntities: item.affectedEntities,
              affectedSectors: item.affectedSectors,
              whyItMatters: item.whyItMatters,
            }))
          )
        }

        if (input.transactionSuggestions.length > 0) {
          await tx.insert(schema.aiTransactionLabelSuggestion).values(
            input.transactionSuggestions.map(item => ({
              runId: input.runId,
              ...(item.transactionId ? { transactionId: item.transactionId } : {}),
              suggestionKey: item.suggestionKey,
              status: item.status,
              suggestionSource: item.suggestionSource,
              suggestedKind: item.suggestedKind,
              suggestedCategory: item.suggestedCategory,
              ...(item.suggestedSubcategory
                ? { suggestedSubcategory: item.suggestedSubcategory }
                : {}),
              suggestedTags: item.suggestedTags,
              confidence: toNumericString(item.confidence, 4),
              rationale: item.rationale,
              ...(item.provider ? { provider: item.provider } : {}),
              ...(item.model ? { model: item.model } : {}),
            }))
          )
        }

        if (input.evalRun) {
          await tx.insert(schema.aiEvalRun).values({
            runId: input.runId,
            status: input.evalRun.status,
            totalCases: input.evalRun.totalCases,
            passedCases: input.evalRun.passedCases,
            failedCases: input.evalRun.failedCases,
            summary: input.evalRun.summary,
          })
        }
      })
    },

    async getAdvisorOverview(input) {
      const latestRunRow = await getLatestDailyRunRow(db)
      if (!latestRunRow) {
        return null
      }

      const [latestRun, brief, recommendations, snapshot, assumptions, signals, spend] =
        await Promise.all([
          mapRunSummary({
            db,
            row: latestRunRow,
          }),
          getDailyBriefByRunId({
            db,
            runId: latestRunRow.id,
          }),
          getRecommendationsByRunId({
            db,
            runId: latestRunRow.id,
            limit: 5,
          }),
          getSnapshotByRunId({
            db,
            runId: latestRunRow.id,
          }),
          getAssumptionsByRunId({
            db,
            runId: latestRunRow.id,
            limit: 100,
          }),
          getSignalsByRunId({
            db,
            runId: latestRunRow.id,
            limit: 20,
          }),
          this.getSpendAnalytics({
            dailyBudgetUsd: input.dailyBudgetUsd,
            monthlyBudgetUsd: input.monthlyBudgetUsd,
            challengerDisableRatio: input.challengerDisableRatio,
            deepAnalysisDisableRatio: input.deepAnalysisDisableRatio,
          }),
        ])

      return {
        mode: 'admin',
        source: 'persisted',
        requestId: latestRun.requestId,
        generatedAt: new Date().toISOString(),
        status:
          latestRun.status === 'failed'
            ? 'degraded'
            : latestRun.status === 'completed' || latestRun.status === 'degraded'
              ? 'ready'
              : 'needs_run',
        degradedMessage:
          latestRun.degraded || latestRun.status === 'failed'
            ? (latestRun.errorMessage ?? latestRun.fallbackReason ?? 'Dernier run degrade.')
            : null,
        latestRun,
        brief,
        topRecommendations: recommendations.items,
        snapshot,
        spend: spend.summary,
        signalCounts: {
          macro: signals.macroSignals.length,
          news: signals.newsSignals.length,
          social: 0,
        },
        assumptionCount: assumptions.items.length,
        chatEnabled: input.chatEnabled,
      }
    },

    async getLatestDailyBrief() {
      const latestRunRow = await getLatestDailyRunRow(db)
      if (!latestRunRow) {
        return null
      }

      return getDailyBriefByRunId({
        db,
        runId: latestRunRow.id,
      })
    },

    async listRecommendations(limit) {
      const latestRunRow = await getLatestDailyRunRow(db)
      if (!latestRunRow) {
        return { items: [] }
      }

      return getRecommendationsByRunId({
        db,
        runId: latestRunRow.id,
        limit,
      })
    },

    async listRuns(limit) {
      const rows = await db
        .select({
          id: schema.aiRun.id,
          runType: schema.aiRun.runType,
          status: schema.aiRun.status,
          triggerSource: schema.aiRun.triggerSource,
          requestId: schema.aiRun.requestId,
          startedAt: schema.aiRun.startedAt,
          finishedAt: schema.aiRun.finishedAt,
          durationMs: schema.aiRun.durationMs,
          degraded: schema.aiRun.degraded,
          fallbackReason: schema.aiRun.fallbackReason,
          errorCode: schema.aiRun.errorCode,
          errorMessage: schema.aiRun.errorMessage,
          budgetState: schema.aiRun.budgetState,
        })
        .from(schema.aiRun)
        .orderBy(desc(schema.aiRun.startedAt), desc(schema.aiRun.id))
        .limit(limit)

      return {
        items: await Promise.all(
          rows.map(row =>
            mapRunSummary({
              db,
              row,
            })
          )
        ),
      }
    },

    async createManualOperation(input) {
      await db.insert(schema.aiManualOperation).values({
        id: input.operationId,
        status: input.status,
        mode: input.mode,
        triggerSource: input.triggerSource,
        requestId: input.requestId,
        ...(input.currentStage !== undefined ? { currentStage: input.currentStage } : {}),
        ...(input.statusMessage !== undefined ? { statusMessage: input.statusMessage } : {}),
        degraded: input.degraded,
        ...(input.advisorRunId !== undefined ? { advisorRunId: input.advisorRunId } : {}),
        ...(input.inputDigest !== undefined ? { inputDigest: input.inputDigest } : {}),
        ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
      })
    },

    async updateManualOperation(input) {
      const closedAt = input.finishedAt ?? new Date()
      await db
        .update(schema.aiManualOperation)
        .set({
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.currentStage !== undefined ? { currentStage: input.currentStage } : {}),
          ...(input.statusMessage !== undefined ? { statusMessage: input.statusMessage } : {}),
          ...(input.degraded !== undefined ? { degraded: input.degraded } : {}),
          ...(input.errorCode !== undefined ? { errorCode: input.errorCode } : {}),
          ...(input.errorMessage !== undefined ? { errorMessage: input.errorMessage } : {}),
          ...(input.advisorRunId !== undefined ? { advisorRunId: input.advisorRunId } : {}),
          ...(input.finishedAt !== undefined ? { finishedAt: input.finishedAt } : {}),
          ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
          ...(input.outputDigest !== undefined ? { outputDigest: input.outputDigest } : {}),
          ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.aiManualOperation.id, input.operationId))

      // Invariant: an operation that reaches a terminal status must not leave
      // any active child step behind. On the happy path every step is already
      // terminal by the time we finalize, so this matches zero rows. On the
      // failure path (e.g. a step threw before being marked terminal — the prod
      // `advisor_run` stuck-`running` incident), this closes the orphan so the
      // Ops UI never shows a phantom "en cours" under a failed operation.
      if (input.status !== undefined && isManualOperationTerminalStatus(input.status)) {
        const closure = resolveOrphanStepClosure(input.status)
        await db
          .update(schema.aiManualOperationStep)
          .set({
            status: closure.status,
            errorCode: closure.errorCode,
            errorMessage: closure.errorMessage,
            finishedAt: closedAt,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(schema.aiManualOperationStep.operationId, input.operationId),
              inArray(schema.aiManualOperationStep.status, ['queued', 'running'])
            )
          )
      }
    },

    async upsertManualOperationStep(input) {
      await db
        .insert(schema.aiManualOperationStep)
        .values({
          operationId: input.operationId,
          stepKey: input.stepKey,
          label: input.label,
          status: input.status,
          ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
          ...(input.finishedAt !== undefined ? { finishedAt: input.finishedAt } : {}),
          ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
          ...(input.errorCode !== undefined ? { errorCode: input.errorCode } : {}),
          ...(input.errorMessage !== undefined ? { errorMessage: input.errorMessage } : {}),
          ...(input.details !== undefined ? { details: input.details } : {}),
        })
        .onConflictDoUpdate({
          target: [schema.aiManualOperationStep.operationId, schema.aiManualOperationStep.stepKey],
          set: {
            label: sql`excluded.label`,
            status: sql`excluded.status`,
            startedAt: sql`excluded.started_at`,
            finishedAt: sql`excluded.finished_at`,
            durationMs: sql`excluded.duration_ms`,
            errorCode: sql`excluded.error_code`,
            errorMessage: sql`excluded.error_message`,
            details: sql`excluded.details`,
            updatedAt: new Date(),
          },
        })
    },

    async getManualOperation(operationId) {
      return getManualOperationByPredicate({
        db,
        whereClause: eq(schema.aiManualOperation.id, operationId),
      })
    },

    async getLatestManualOperation() {
      return getManualOperationByPredicate({
        db,
        whereClause: sql`true`,
      })
    },

    async listManualOperations(limit) {
      const rows = await db
        .select({
          id: schema.aiManualOperation.id,
        })
        .from(schema.aiManualOperation)
        .orderBy(desc(schema.aiManualOperation.startedAt), desc(schema.aiManualOperation.id))
        .limit(Math.min(Math.max(limit, 1), 20))

      const operations = await Promise.all(rows.map(row => this.getManualOperation(row.id)))
      return operations.filter(operation => operation !== null)
    },

    async getLatestActiveManualOperation() {
      const rows = await db
        .select({
          id: schema.aiManualOperation.id,
        })
        .from(schema.aiManualOperation)
        .where(inArray(schema.aiManualOperation.status, ['queued', 'running']))
        .orderBy(desc(schema.aiManualOperation.startedAt), desc(schema.aiManualOperation.id))
        .limit(10)

      for (const row of rows) {
        const operation = await getManualOperationByPredicate({
          db,
          whereClause: eq(schema.aiManualOperation.id, row.id),
        })
        if (!operation?.advisorRun || !isAiRunTerminalStatus(operation.advisorRun.status)) {
          return operation
        }
      }

      return null
    },

    async recoverStaleManualOperations({ staleAfterMs }) {
      // Heal already-terminal operations that still carry an active child step
      // (parent failed/degraded/completed + child stuck running). This is
      // independent of the stale-age cutoff below: the parent is already
      // terminal, so the orphan must close immediately, not after 30 minutes.
      await recoverOrphanedManualOperationSteps({ db })

      const cutoff = new Date(Date.now() - staleAfterMs)
      // Two-phase: 1) read ids of candidates BEFORE the update so we can
      // hydrate the post-recovery shape with full step/run details. The
      // status_started_at_idx makes this scan trivially cheap. 2) UPDATE in
      // a single statement (atomic), 3) re-read each operation by id.
      const candidates = await db
        .select({
          id: schema.aiManualOperation.id,
          status: schema.aiManualOperation.status,
          startedAt: schema.aiManualOperation.startedAt,
        })
        .from(schema.aiManualOperation)
        .where(
          and(
            inArray(schema.aiManualOperation.status, ['queued', 'running']),
            // Typed comparison: the column maps the Date. A raw Date inside a
            // sql`` template reaches postgres-js unserialized and throws
            // ERR_INVALID_ARG_TYPE before the query is even sent.
            lt(schema.aiManualOperation.startedAt, cutoff)
          )
        )
        .orderBy(desc(schema.aiManualOperation.startedAt), desc(schema.aiManualOperation.id))
        .limit(50)

      if (candidates.length === 0) {
        return { recovered: [], skipped: [] }
      }

      const candidateIds = candidates.map(row => row.id)
      const recoveredAt = new Date()
      await db
        .update(schema.aiManualOperation)
        .set({
          status: 'failed',
          errorCode: 'STALE_TIMED_OUT',
          errorMessage: `Run did not finalize within ${Math.round(staleAfterMs / 60_000)} minutes; marked stale by recovery sweeper.`,
          finishedAt: recoveredAt,
          degraded: true,
          updatedAt: recoveredAt,
        })
        .where(
          and(
            inArray(schema.aiManualOperation.id, candidateIds),
            // Defensive: race-safe — only flip rows that are still active.
            inArray(schema.aiManualOperation.status, ['queued', 'running'])
          )
        )

      await db
        .update(schema.aiManualOperationStep)
        .set({
          status: 'failed',
          errorCode: 'STALE_TIMED_OUT',
          errorMessage: 'Parent operation exceeded the stale recovery threshold.',
          finishedAt: recoveredAt,
          updatedAt: recoveredAt,
        })
        .where(
          and(
            inArray(schema.aiManualOperationStep.operationId, candidateIds),
            inArray(schema.aiManualOperationStep.status, ['queued', 'running'])
          )
        )

      const hydrated = await Promise.all(
        candidateIds.map(id =>
          getManualOperationByPredicate({
            db,
            whereClause: eq(schema.aiManualOperation.id, id),
          })
        )
      )
      const recovered = hydrated.filter(
        (op): op is NonNullable<typeof op> => op !== null && op.status === 'failed'
      )
      const skipped = hydrated.filter(
        (op): op is NonNullable<typeof op> => op !== null && op.status !== 'failed'
      )
      return { recovered, skipped }
    },

    async cancelManualOperation({ operationId }) {
      // Single atomic UPDATE … WHERE status IN (queued, running) so a
      // concurrent finalize wins gracefully (the cancel becomes a no-op,
      // we return the already-final operation).
      const cancelledAt = new Date()
      await db
        .update(schema.aiManualOperation)
        .set({
          status: 'failed',
          errorCode: 'CANCELLED',
          errorMessage: 'Cancelled via /ops/refresh/runs/:runId/cancel.',
          finishedAt: cancelledAt,
          degraded: true,
          updatedAt: cancelledAt,
        })
        .where(
          and(
            eq(schema.aiManualOperation.id, operationId),
            inArray(schema.aiManualOperation.status, ['queued', 'running'])
          )
        )

      await db
        .update(schema.aiManualOperationStep)
        .set({
          status: 'failed',
          errorCode: 'CANCELLED',
          errorMessage: 'Parent operation was cancelled.',
          finishedAt: cancelledAt,
          updatedAt: cancelledAt,
        })
        .where(
          and(
            eq(schema.aiManualOperationStep.operationId, operationId),
            inArray(schema.aiManualOperationStep.status, ['queued', 'running'])
          )
        )

      return getManualOperationByPredicate({
        db,
        whereClause: eq(schema.aiManualOperation.id, operationId),
      })
    },

    async listAssumptions(limit) {
      const latestRunRow = await getLatestDailyRunRow(db)
      if (!latestRunRow) {
        return { items: [] }
      }

      return getAssumptionsByRunId({
        db,
        runId: latestRunRow.id,
        limit,
      })
    },

    async listSignals(limit) {
      const latestRunRow = await getLatestDailyRunRow(db)
      if (!latestRunRow) {
        return {
          macroSignals: [],
          newsSignals: [],
          socialSignals: {
            mode: 'off',
            usedInAdvisorContext: false,
            droppedReason: 'policy_off',
            freshnessState: 'empty',
            deterministicFactsPriority: true,
            maxSignalsPerRun: 0,
            maxExternalSharePct: 0,
            included: [],
            excluded: [],
            exclusionSummary: {},
            decisionLedger: {
              xSignalCandidates: 0,
              xSignalIncluded: 0,
              xSignalExcluded: 0,
              advisorSocialSharePct: 0,
              xSignalCapHit: false,
              trustTierContribution: {},
              freshnessHistogram: {},
              inclusionScoreBreakdown: {
                total: 0,
                trust: 0,
                recency: 0,
                convergence: 0,
                novelty: 0,
                curation: 0,
              },
              exclusionReasonBreakdown: {},
            },
          },
        }
      }

      const persisted = await getSignalsByRunId({
        db,
        runId: latestRunRow.id,
        limit,
      })

      return {
        ...persisted,
        socialSignals: {
          mode: 'off',
          usedInAdvisorContext: false,
          droppedReason: 'policy_off',
          freshnessState: 'empty',
          deterministicFactsPriority: true,
          maxSignalsPerRun: 0,
          maxExternalSharePct: 0,
          included: [],
          excluded: [],
          exclusionSummary: {},
          decisionLedger: {
            xSignalCandidates: 0,
            xSignalIncluded: 0,
            xSignalExcluded: 0,
            advisorSocialSharePct: 0,
            xSignalCapHit: false,
            trustTierContribution: {},
            freshnessHistogram: {},
            inclusionScoreBreakdown: {
              total: 0,
              trust: 0,
              recency: 0,
              convergence: 0,
              novelty: 0,
              curation: 0,
            },
            exclusionReasonBreakdown: {},
          },
        },
      }
    },

    async getSpendAnalytics(input) {
      const budgetState = await getBudgetState({
        db,
        dailyBudgetUsd: input.dailyBudgetUsd,
        monthlyBudgetUsd: input.monthlyBudgetUsd,
        challengerDisableRatio: input.challengerDisableRatio,
        deepAnalysisDisableRatio: input.deepAnalysisDisableRatio,
      })

      const dailyRows = await db
        .select({
          date: schema.aiCostLedger.ledgerDate,
          usd: sql<string>`coalesce(sum(${schema.aiCostLedger.amountUsd}), 0)::text`,
          eur: sql<string>`coalesce(sum(${schema.aiCostLedger.amountEur}), 0)::text`,
        })
        .from(schema.aiCostLedger)
        .groupBy(schema.aiCostLedger.ledgerDate)
        .orderBy(schema.aiCostLedger.ledgerDate)

      const byFeatureRows = await db
        .select({
          key: schema.aiCostLedger.feature,
          usd: sql<string>`coalesce(sum(${schema.aiCostLedger.amountUsd}), 0)::text`,
          eur: sql<string>`coalesce(sum(${schema.aiCostLedger.amountEur}), 0)::text`,
        })
        .from(schema.aiCostLedger)
        .groupBy(schema.aiCostLedger.feature)
        .orderBy(desc(sql`sum(${schema.aiCostLedger.amountUsd})`))

      const byModelRows = await db
        .select({
          provider: schema.aiCostLedger.provider,
          model: schema.aiCostLedger.model,
          usd: sql<string>`coalesce(sum(${schema.aiCostLedger.amountUsd}), 0)::text`,
          eur: sql<string>`coalesce(sum(${schema.aiCostLedger.amountEur}), 0)::text`,
        })
        .from(schema.aiCostLedger)
        .groupBy(schema.aiCostLedger.provider, schema.aiCostLedger.model)
        .orderBy(desc(sql`sum(${schema.aiCostLedger.amountUsd})`))

      const daily = dailyRows.map(row => ({
        date: row.date,
        usd: toNumber(row.usd),
        eur: toNumber(row.eur),
      }))

      return {
        summary: budgetState,
        daily,
        byFeature: byFeatureRows.map(row => ({
          key: row.key,
          label: row.key,
          usd: toNumber(row.usd),
          eur: toNumber(row.eur),
        })),
        byModel: byModelRows.map(row => ({
          key: `${row.provider}:${row.model}`,
          label: `${row.provider}:${row.model}`,
          usd: toNumber(row.usd),
          eur: toNumber(row.eur),
        })),
        anomalies: buildAnomalies({
          budgetState,
          dailySeries: daily,
        }),
      }
    },

    async listTransactionSuggestions(runId, limit) {
      const rows = await db
        .select()
        .from(schema.aiTransactionLabelSuggestion)
        .where(eq(schema.aiTransactionLabelSuggestion.runId, runId))
        .orderBy(
          desc(schema.aiTransactionLabelSuggestion.confidence),
          desc(schema.aiTransactionLabelSuggestion.id)
        )
        .limit(limit)

      return rows.map(row => ({
        id: row.id,
        runId: row.runId,
        transactionId: row.transactionId ?? null,
        suggestionKey: row.suggestionKey,
        status: row.status,
        suggestionSource: row.suggestionSource,
        suggestedKind: row.suggestedKind,
        suggestedCategory: row.suggestedCategory,
        suggestedSubcategory: row.suggestedSubcategory ?? null,
        suggestedTags: row.suggestedTags,
        confidence: toNumber(row.confidence),
        rationale: row.rationale,
        provider: row.provider ?? null,
        model: row.model ?? null,
        createdAt: row.createdAt.toISOString(),
        reviewedAt: toIsoString(row.reviewedAt),
      })) satisfies DashboardAdvisorTransactionLabelSuggestionResponse[]
    },

    async getOrCreateChatThread(input) {
      await db
        .insert(schema.aiChatThread)
        .values({
          threadKey: input.threadKey,
          mode: input.mode,
        })
        .onConflictDoNothing({
          target: schema.aiChatThread.threadKey,
        })

      const [row] = await db
        .select({
          threadKey: schema.aiChatThread.threadKey,
        })
        .from(schema.aiChatThread)
        .where(eq(schema.aiChatThread.threadKey, input.threadKey))
        .limit(1)

      if (!row) {
        throw new Error('Failed to load AI chat thread')
      }

      return row.threadKey
    },

    async listChatMessages(threadKey, limit) {
      const [thread] = await db
        .select()
        .from(schema.aiChatThread)
        .where(eq(schema.aiChatThread.threadKey, threadKey))
        .limit(1)

      if (!thread) {
        return null
      }

      const messageRows = await db
        .select()
        .from(schema.aiChatMessage)
        .where(eq(schema.aiChatMessage.threadId, thread.id))
        .orderBy(desc(schema.aiChatMessage.id))
        .limit(limit)

      return {
        threadId: thread.threadKey,
        title: thread.title,
        messages: [...messageRows].reverse().map(row => ({
          id: row.id,
          role: row.role,
          content: row.content,
          citations: row.citations,
          assumptions: row.assumptions,
          caveats: row.caveats,
          simulations: row.simulations,
          provider: row.provider ?? null,
          model: row.model ?? null,
          createdAt: row.createdAt.toISOString(),
        })),
      }
    },

    async appendChatMessages(input) {
      await this.getOrCreateChatThread({
        threadKey: input.threadKey,
        mode: input.mode,
      })

      const [thread] = await db
        .select()
        .from(schema.aiChatThread)
        .where(eq(schema.aiChatThread.threadKey, input.threadKey))
        .limit(1)

      if (!thread) {
        throw new Error('Failed to reload AI chat thread')
      }

      await db.transaction(async tx => {
        await tx
          .update(schema.aiChatThread)
          .set({
            title: input.title,
            updatedAt: new Date(),
          })
          .where(eq(schema.aiChatThread.id, thread.id))

        await tx.insert(schema.aiChatMessage).values([
          {
            threadId: thread.id,
            ...(input.runId !== undefined ? { runId: input.runId } : {}),
            role: 'user',
            content: input.userMessage.content,
          },
          {
            threadId: thread.id,
            ...(input.runId !== undefined ? { runId: input.runId } : {}),
            role: 'assistant',
            content: input.assistantMessage.content,
            citations: input.assistantMessage.citations,
            assumptions: input.assistantMessage.assumptions,
            caveats: input.assistantMessage.caveats,
            simulations: input.assistantMessage.simulations,
            ...(input.assistantMessage.provider
              ? { provider: input.assistantMessage.provider }
              : {}),
            ...(input.assistantMessage.model ? { model: input.assistantMessage.model } : {}),
          },
        ])
      })

      const threadWithMessages = await this.listChatMessages(thread.threadKey, 24)
      if (!threadWithMessages) {
        throw new Error('Failed to load AI chat messages')
      }

      return {
        ok: true,
        requestId: `chat-${Date.now().toString(36)}`,
        thread: threadWithMessages,
      } satisfies DashboardAdvisorChatPostResponse
    },

    async getEvals() {
      const [cases, latestRun] = await Promise.all([
        db
          .select()
          .from(schema.aiEvalCase)
          .where(eq(schema.aiEvalCase.active, true))
          .orderBy(schema.aiEvalCase.category, schema.aiEvalCase.caseKey),
        this.getLatestEvalRun(),
      ])

      return {
        cases: cases.map(item => ({
          id: item.id,
          caseKey: item.caseKey,
          category: item.category,
          description: item.description,
          input: item.input,
          expectation: item.expectation,
          active: item.active,
        })),
        latestRun,
      } satisfies DashboardAdvisorEvalsResponse
    },

    async listAdvisorEvalTrendRuns({ windowDays, limit }) {
      // Window start is `now − windowDays`. Bounded above by `limit` to protect against
      // pathological history sizes; the use-case clamps both before calling here.
      const cutoff = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000)
      const rows = await db
        .select()
        .from(schema.aiEvalRun)
        .where(gte(schema.aiEvalRun.createdAt, cutoff))
        .orderBy(desc(schema.aiEvalRun.createdAt), desc(schema.aiEvalRun.id))
        .limit(Math.max(1, limit))

      return rows.map(row => ({
        id: row.id,
        runId: row.runId ?? null,
        status: row.status,
        totalCases: row.totalCases,
        passedCases: row.passedCases,
        failedCases: row.failedCases,
        summary: row.summary,
        createdAt: row.createdAt.toISOString(),
      }))
    },

    // PR15A — narrow read for behavior analytics. Selects ONLY the columns the analytics
    // layer needs and EXPLICITLY EXCLUDES `free_note` columns from both the journal and the
    // outcome tables — defense-in-depth on the "no raw freeNote in analytics responses or
    // logs" rule. The two-step query is intentional (no JOIN spread): we fetch decisions in
    // the window, then their outcomes by id IN (...).
    async listDecisionsForBehaviorAnalytics({ windowDays, limit }) {
      const cutoff = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000)
      const decisions = await db
        .select({
          id: schema.advisorDecisionJournal.id,
          decision: schema.advisorDecisionJournal.decision,
          reasonCode: schema.advisorDecisionJournal.reasonCode,
          decidedAt: schema.advisorDecisionJournal.decidedAt,
          scope: schema.advisorDecisionJournal.scope,
          recommendationId: schema.advisorDecisionJournal.recommendationId,
          runId: schema.advisorDecisionJournal.runId,
        })
        .from(schema.advisorDecisionJournal)
        .where(gte(schema.advisorDecisionJournal.decidedAt, cutoff))
        .orderBy(
          desc(schema.advisorDecisionJournal.decidedAt),
          desc(schema.advisorDecisionJournal.id)
        )
        .limit(Math.max(1, Math.min(limit, 5000)))

      if (decisions.length === 0) return { decisions: [], outcomes: [] }

      const ids = decisions.map(d => d.id)
      const outcomes = await db
        .select({
          decisionId: schema.advisorDecisionOutcome.decisionId,
          outcomeKind: schema.advisorDecisionOutcome.outcomeKind,
          observedAt: schema.advisorDecisionOutcome.observedAt,
        })
        .from(schema.advisorDecisionOutcome)
        .where(inArray(schema.advisorDecisionOutcome.decisionId, ids))

      return {
        decisions: decisions.map(d => ({
          id: d.id,
          decision: d.decision,
          reasonCode: d.reasonCode,
          decidedAt: d.decidedAt.toISOString(),
          scope: d.scope,
          recommendationId: d.recommendationId ?? null,
          runId: d.runId ?? null,
        })),
        outcomes: outcomes.map(o => ({
          decisionId: o.decisionId,
          outcomeKind: o.outcomeKind,
          observedAt: o.observedAt.toISOString(),
        })),
      }
    },

    async getLatestEvalRun() {
      const [row] = await db
        .select()
        .from(schema.aiEvalRun)
        .orderBy(desc(schema.aiEvalRun.createdAt), desc(schema.aiEvalRun.id))
        .limit(1)

      if (!row) {
        return null
      }

      return {
        id: row.id,
        runId: row.runId ?? null,
        status: row.status,
        totalCases: row.totalCases,
        passedCases: row.passedCases,
        failedCases: row.failedCases,
        summary: row.summary,
        createdAt: row.createdAt.toISOString(),
      } satisfies DashboardAdvisorEvalRunResponse
    },

    async createDecisionJournalEntry(input) {
      const [created] = await db
        .insert(schema.advisorDecisionJournal)
        .values({
          ...(input.recommendationId !== undefined && input.recommendationId !== null
            ? { recommendationId: input.recommendationId }
            : {}),
          ...(input.runId !== undefined && input.runId !== null ? { runId: input.runId } : {}),
          ...(input.recommendationKey !== undefined && input.recommendationKey !== null
            ? { recommendationKey: input.recommendationKey }
            : {}),
          decision: input.decision,
          reasonCode: input.reasonCode,
          ...(input.freeNote !== undefined && input.freeNote !== null
            ? { freeNote: input.freeNote }
            : {}),
          decidedBy: input.decidedBy,
          ...(input.expectedOutcomeAt !== undefined && input.expectedOutcomeAt !== null
            ? { expectedOutcomeAt: input.expectedOutcomeAt }
            : {}),
          scope: input.scope,
          ...(input.metadata !== undefined && input.metadata !== null
            ? { metadata: input.metadata }
            : {}),
        })
        .returning()

      if (!created) {
        throw new Error('Failed to create advisor decision journal entry')
      }

      return mapDecisionJournalRow(created, [])
    },

    async listDecisionJournalEntries(input) {
      const limit = clampJournalLimit(input.limit)
      const conditions: SQL[] = []
      if (typeof input.recommendationId === 'number') {
        conditions.push(eq(schema.advisorDecisionJournal.recommendationId, input.recommendationId))
      }
      if (typeof input.runId === 'number') {
        conditions.push(eq(schema.advisorDecisionJournal.runId, input.runId))
      }
      if (input.decision) {
        conditions.push(eq(schema.advisorDecisionJournal.decision, input.decision))
      }
      if (input.scope) {
        conditions.push(eq(schema.advisorDecisionJournal.scope, input.scope))
      }

      const baseQuery = db.select().from(schema.advisorDecisionJournal).$dynamic()
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined
      const rows: AdvisorDecisionJournalRow[] = await (
        whereClause ? baseQuery.where(whereClause) : baseQuery
      )
        .orderBy(
          desc(schema.advisorDecisionJournal.decidedAt),
          desc(schema.advisorDecisionJournal.id)
        )
        .limit(limit)

      if (rows.length === 0) {
        return { items: [] } satisfies DashboardAdvisorDecisionJournalListResponse
      }

      const decisionIds = rows.map(row => row.id)
      const outcomeRows = await db
        .select()
        .from(schema.advisorDecisionOutcome)
        .where(inArray(schema.advisorDecisionOutcome.decisionId, decisionIds))
        .orderBy(
          asc(schema.advisorDecisionOutcome.decisionId),
          asc(schema.advisorDecisionOutcome.observedAt),
          asc(schema.advisorDecisionOutcome.id)
        )

      const outcomesByDecision = new Map<number, DashboardAdvisorDecisionOutcomeResponse[]>()
      for (const outcome of outcomeRows) {
        const mapped = mapDecisionOutcomeRow(outcome)
        const list = outcomesByDecision.get(mapped.decisionId)
        if (list) {
          list.push(mapped)
        } else {
          outcomesByDecision.set(mapped.decisionId, [mapped])
        }
      }

      return {
        items: rows.map(row => mapDecisionJournalRow(row, outcomesByDecision.get(row.id) ?? [])),
      } satisfies DashboardAdvisorDecisionJournalListResponse
    },

    async getDecisionJournalEntryById(decisionId) {
      const [row] = await db
        .select()
        .from(schema.advisorDecisionJournal)
        .where(eq(schema.advisorDecisionJournal.id, decisionId))
        .limit(1)

      if (!row) {
        return null
      }

      const outcomeRows = await db
        .select()
        .from(schema.advisorDecisionOutcome)
        .where(eq(schema.advisorDecisionOutcome.decisionId, decisionId))
        .orderBy(
          asc(schema.advisorDecisionOutcome.observedAt),
          asc(schema.advisorDecisionOutcome.id)
        )

      return mapDecisionJournalRow(row, outcomeRows.map(mapDecisionOutcomeRow))
    },

    async createDecisionOutcome(input) {
      const [created] = await db
        .insert(schema.advisorDecisionOutcome)
        .values({
          decisionId: input.decisionId,
          outcomeKind: input.outcomeKind,
          ...(input.deltaMetrics !== undefined && input.deltaMetrics !== null
            ? { deltaMetrics: input.deltaMetrics }
            : {}),
          ...(input.learningTags !== undefined ? { learningTags: input.learningTags } : {}),
          ...(input.freeNote !== undefined && input.freeNote !== null
            ? { freeNote: input.freeNote }
            : {}),
        })
        .returning()

      if (!created) {
        throw new Error('Failed to create advisor decision outcome')
      }

      return mapDecisionOutcomeRow(created)
    },

    async listDecisionOutcomesByDecisionId(decisionId) {
      const rows = await db
        .select()
        .from(schema.advisorDecisionOutcome)
        .where(eq(schema.advisorDecisionOutcome.decisionId, decisionId))
        .orderBy(
          asc(schema.advisorDecisionOutcome.observedAt),
          asc(schema.advisorDecisionOutcome.id)
        )

      return rows.map(mapDecisionOutcomeRow)
    },
  }
}
