import { createAnthropicMessagesClient } from '@finance-os/ai/providers'
import { createAlphaRepository } from '@finance-os/db/alpha'
import { createDecisionRepository } from '@finance-os/db/decision'
import { createPaperExecutionRepository } from '@finance-os/db/execution'
import {
  createGraphProjector,
  createGraphQueries,
  createNeo4jHttpClient,
} from '@finance-os/db/graph-projection'
import { createLedgerRepository } from '@finance-os/db/ledger'
import { createMarketDataRepository, createProviderCallBudget } from '@finance-os/db/market-data'
import { createProductionHealthRepository } from '@finance-os/db/ops'
import {
  createExecutionRepository,
  createGraphJournalRepository,
  createResearchRepository,
} from '@finance-os/db/research'
import { Elysia } from 'elysia'
import { createOpsEnvDiagnosticsRoute } from '../ops/env-diagnostics'
import { createOpsKnowledgeEnrichmentStatusRoute } from '../ops/knowledge-enrichment-status'
import { createOpsProductionHealthRoute } from '../ops/production-health'
import { createOpsRefreshRoute } from '../ops/refresh'
import { createOpsSchedulerRoute } from '../ops/scheduler'
import { createPaperBoundaryUseCases } from './domain/execution'
import type { FailsoftSource } from './domain/failsoft-policy'
import { toDecisionGoals } from './domain/intelligence/build-decision-input'
import { createIntelligenceUseCases } from './domain/intelligence/create-intelligence-use-cases'
import { createGraphExplorer } from './domain/intelligence/graph-explorer'
import { createLabUseCases } from './domain/intelligence/lab'
import { createMarketIntelligence } from './domain/intelligence/market-intelligence'
import type { NARRATIVE_SCHEMA, NarrativeOutput } from './domain/intelligence/narrative'
import { createRegulatoryStatusEvaluator } from './domain/intelligence/regulatory-status'
import { createSimulationUseCases } from './domain/simulation/create-simulation-use-cases'
import { createDashboardOpsRefreshConfig } from './ops-refresh-config'
import { createDashboardRuntimePlugin } from './plugin'
import { createAdvisorRoute } from './routes/advisor'
import { createAdvisorFineTuningReadinessRoute } from './routes/advisor-fine-tuning-readiness'
import { createAdvisorKnowledgeRoute } from './routes/advisor-knowledge'
import { createAdvisorReplayRoute } from './routes/advisor-replay'
import { createAdvisorV2Route } from './routes/advisor-v2'
import { createAnalyticsRoute } from './routes/analytics'
import { createCostsOverviewRoute } from './routes/costs-overview'
import { createDataQualityRoute } from './routes/data-quality'
import { createDerivedRecomputeRoute } from './routes/derived-recompute'
import { createExternalInvestmentsDashboardRoute } from './routes/external-investments'
import { createFreeFirehoseAdminRoute } from './routes/free-firehose'
import { createGoalsRoute } from './routes/goals'
import { createGraphRoute } from './routes/graph'
import { createIntelligenceRoute } from './routes/intelligence'
import { createInvestmentStrategyRoute } from './routes/investment-strategy'
import { createManualAssetsRoute } from './routes/manual-assets'
import { createMarketsRoute } from './routes/markets'
import { createNewsRoute } from './routes/news'
import { createPaperExecutionRoute } from './routes/paper-execution'
import { createProvidersDiagnosticsRoute } from './routes/providers-diagnostics'
import { createSignalSourcesRoute } from './routes/signal-sources'
import { createSimulationRoute } from './routes/simulation'
import { createSummaryRoute } from './routes/summary'
import { createTradingLabRoute } from './routes/trading-lab'
import { createTransactionCategorizationBackfillRoute } from './routes/transaction-categorization-backfill'
import { createTransactionClassificationRoute } from './routes/transaction-classification'
import { createTransactionsRoute } from './routes/transactions'
import { createUserCategorizationRulesRoute } from './routes/user-categorization-rules'
import { createValuationRoute } from './routes/valuation'
import { createXTwitterDailySyncRoute } from './routes/x-twitter-daily-sync-route'
import { createXTwitterHealthRoute } from './routes/x-twitter-health'
import { createXTwitterLookupRoute } from './routes/x-twitter-lookup'
import { createDashboardRouteRuntime } from './runtime'
import type { ApiDb, RedisClient } from './types'

export const createDashboardRoutes = ({
  db,
  redisClient,
  featureEnabled,
  liveNewsIngestionEnabled,
  transactionsSnapshotStaleAfterMinutes,
  transactionsCategorizationMigrationEnabled,
  transactionsCategorizationRolloutPercent,
  transactionsCategorizationDisagreementAlertRate,
  transactionsCategorizationShadowLatencyBudgetMs,
  failsoftPolicyEnabled,
  failsoftSourceOrder,
  failsoftNewsEnabled,
  aiContextBundleEnabled,
  maxNewsItemsPerProvider,
  metadataFetchEnabled,
  metadataFetchTimeoutMs,
  metadataFetchMaxBytes,
  metadataFetchUserAgent,
  newsProviderHnEnabled,
  newsProviderHnQuery,
  newsProviderGdeltEnabled,
  newsProviderGdeltQuery,
  newsProviderEcbRssEnabled,
  newsProviderEcbRssFeedUrls,
  newsProviderEcbDataEnabled,
  newsProviderEcbDataSeriesKeys,
  newsProviderFedEnabled,
  newsProviderFedFeedUrls,
  newsProviderSecEnabled,
  newsProviderSecUserAgent,
  newsProviderSecTickers,
  newsProviderFredEnabled,
  newsProviderFredApiKey,
  newsProviderFredSeriesIds,
  newsProviderXTwitterEnabled,
  newsProviderXTwitterQuery,
  newsProviderXTwitterBearerToken,
  xMaxUserReadsPerDay,
  xMaxPostReadsPerDay,
  xDailyBudgetUsd,
  xMonthlyBudgetUsd,
  xMaxTweetsPerAuthorPerDay,
  xMaxPagesPerUserPerDay,
  xRequireManualConfirmationOverEstimateUsd,
  xAdvisorRelevanceThreshold,
  xAdvisorMaxTweetsPerDay,
  xDailyPreviousDaySyncEnabled,
  xDailyPreviousDayTimezone,
  freeFirehoseEnabled,
  freeFirehoseMaxRunsPerWeek,
  freeFirehoseMaxGdeltRecords,
  freeFirehoseMaxHnRecords,
  freeFirehoseMaxSecFilings,
  freeFirehoseMaxFredSeries,
  freeFirehoseMaxEcbSeries,
  signalsSocialPollingEnabled,
  dailyIntelligenceEnabled,
  dailyIntelligenceCron,
  dailyIntelligenceNightCron,
  dailyIntelligenceMorningCron,
  dailyIntelligenceTimezone,
  dailyIntelligenceDryRunDefault,
  dailyIntelligenceManualTriggerEnabled,
  marketDataEnabled,
  marketDataRefreshEnabled,
  marketDataForceFixtureFallback,
  marketDataStaleAfterMinutes,
  marketDataEodhdEnabled,
  marketDataTwelveDataEnabled,
  marketDataFredEnabled,
  marketDataUsFreshOverlayEnabled,
  marketDataDefaultWatchlistIds,
  marketDataFredSeriesIds,
  eodhdApiKey,
  eodhdDailyCallBudget,
  twelveDataApiKey,
  aiAdvisorEnabled,
  aiAdvisorAdminOnly,
  aiAdvisorForceLocalOnly,
  aiAdvisorV2Enabled,
  aiKnowledgeQaRetrievalEnabled,
  aiChatEnabled,
  aiChallengerEnabled,
  aiRelabelEnabled,
  aiOpenAiApiKey,
  aiOpenAiBaseUrl,
  aiOpenAiClassifierModel,
  aiOpenAiDailyModel,
  aiOpenAiDeepModel,
  aiAnthropicApiKey,
  aiAnthropicBaseUrl,
  aiAnthropicChallengerModel,
  aiBudgetDailyUsd,
  aiBudgetMonthlyUsd,
  aiBudgetDisableChallengerRatio,
  aiBudgetDisableDeepAnalysisRatio,
  aiMaxChatMessagesContext,
  aiUsdToEurRate,
  aiPostMortemEnabled,
  aiPostMortemHorizonDays,
  aiPostMortemBatchLimit,
  aiPostMortemModel,
  advisorXSignalsMode,
  knowledgeServiceEnabled,
  knowledgeServiceUrl,
  knowledgeServiceTimeoutMs,
  knowledgeGraphMaxContextTokens,
  knowledgeGraphRetrievalMode,
  knowledgeGraphMaxPathDepth,
  knowledgeGraphMinConfidence,
  internalServiceToken,
  quantServiceEnabled,
  quantServiceUrl,
  quantServiceTimeoutMs,
  tradingLabGraphIngestEnabled,
  advisorGraphIngestEnabled,
  externalInvestmentsEnabled,
  externalInvestmentsSafeMode,
  externalInvestmentsStaleAfterMinutes,
  ibkrFlexEnabled,
  binanceSpotEnabled,
  externalInvestmentProviderConfigured,
  assetValuationEnabled,
  fxRatesEnabled,
  fxRatesEcbUrl,
  fxRatesStaleAfterSeconds,
  appCommitSha,
  decisionNarrativeEnabled,
  graphProjection,
  legacyAdvisorRecommendationsEnabled,
  brokerEnv,
  decisionMetaEngineEnabled = true,
}: {
  db: ApiDb
  redisClient: RedisClient
  featureEnabled: boolean
  liveNewsIngestionEnabled: boolean
  transactionsSnapshotStaleAfterMinutes: number
  transactionsCategorizationMigrationEnabled: boolean
  transactionsCategorizationRolloutPercent: number
  transactionsCategorizationDisagreementAlertRate: number
  transactionsCategorizationShadowLatencyBudgetMs: number
  failsoftPolicyEnabled: boolean
  failsoftSourceOrder: FailsoftSource[]
  failsoftNewsEnabled: boolean
  aiContextBundleEnabled: boolean
  maxNewsItemsPerProvider: number
  metadataFetchEnabled: boolean
  metadataFetchTimeoutMs: number
  metadataFetchMaxBytes: number
  metadataFetchUserAgent: string
  newsProviderHnEnabled: boolean
  newsProviderHnQuery: string
  newsProviderGdeltEnabled: boolean
  newsProviderGdeltQuery: string
  newsProviderEcbRssEnabled: boolean
  newsProviderEcbRssFeedUrls: string[]
  newsProviderEcbDataEnabled: boolean
  newsProviderEcbDataSeriesKeys: string[]
  newsProviderFedEnabled: boolean
  newsProviderFedFeedUrls: string[]
  newsProviderSecEnabled: boolean
  newsProviderSecUserAgent: string
  newsProviderSecTickers: string[]
  newsProviderFredEnabled: boolean
  newsProviderFredApiKey: string | undefined
  newsProviderFredSeriesIds: string[]
  newsProviderXTwitterEnabled: boolean
  newsProviderXTwitterQuery: string
  newsProviderXTwitterBearerToken: string | undefined
  xMaxUserReadsPerDay: number
  xMaxPostReadsPerDay: number
  xDailyBudgetUsd: number
  xMonthlyBudgetUsd: number
  xMaxTweetsPerAuthorPerDay: number
  xMaxPagesPerUserPerDay: number
  xRequireManualConfirmationOverEstimateUsd: number
  xAdvisorRelevanceThreshold: number
  xAdvisorMaxTweetsPerDay: number
  xDailyPreviousDaySyncEnabled: boolean
  xDailyPreviousDayTimezone: string
  freeFirehoseEnabled: boolean
  freeFirehoseMaxRunsPerWeek: number
  freeFirehoseMaxGdeltRecords: number
  freeFirehoseMaxHnRecords: number
  freeFirehoseMaxSecFilings: number
  freeFirehoseMaxFredSeries: number
  freeFirehoseMaxEcbSeries: number
  signalsSocialPollingEnabled: boolean
  dailyIntelligenceEnabled: boolean
  dailyIntelligenceCron: string
  dailyIntelligenceNightCron: string
  dailyIntelligenceMorningCron: string
  dailyIntelligenceTimezone: string
  dailyIntelligenceDryRunDefault: boolean
  dailyIntelligenceManualTriggerEnabled: boolean
  marketDataEnabled: boolean
  marketDataRefreshEnabled: boolean
  marketDataForceFixtureFallback: boolean
  marketDataStaleAfterMinutes: number
  marketDataEodhdEnabled: boolean
  marketDataTwelveDataEnabled: boolean
  marketDataFredEnabled: boolean
  marketDataUsFreshOverlayEnabled: boolean
  marketDataDefaultWatchlistIds: string[]
  marketDataFredSeriesIds: string[]
  eodhdApiKey: string | undefined
  /** Hard daily cap on EODHD calls, shared through `provider_call_budget` (default 20). */
  eodhdDailyCallBudget?: number | undefined
  twelveDataApiKey: string | undefined
  aiAdvisorEnabled: boolean
  aiAdvisorAdminOnly: boolean
  aiAdvisorForceLocalOnly: boolean
  aiAdvisorV2Enabled: boolean
  aiKnowledgeQaRetrievalEnabled: boolean
  aiChatEnabled: boolean
  aiChallengerEnabled: boolean
  aiRelabelEnabled: boolean
  aiOpenAiApiKey: string | undefined
  aiOpenAiBaseUrl: string | undefined
  aiOpenAiClassifierModel: string
  aiOpenAiDailyModel: string
  aiOpenAiDeepModel: string
  aiAnthropicApiKey: string | undefined
  aiAnthropicBaseUrl: string | undefined
  aiAnthropicChallengerModel: string
  aiBudgetDailyUsd: number
  aiBudgetMonthlyUsd: number
  aiBudgetDisableChallengerRatio: number
  aiBudgetDisableDeepAnalysisRatio: number
  aiMaxChatMessagesContext: number
  aiUsdToEurRate: number
  aiPostMortemEnabled: boolean
  aiPostMortemHorizonDays: number
  aiPostMortemBatchLimit: number
  aiPostMortemModel: string
  advisorXSignalsMode: 'off' | 'shadow' | 'enforced'
  knowledgeServiceEnabled: boolean
  knowledgeServiceUrl: string
  knowledgeServiceTimeoutMs: number
  knowledgeGraphMaxContextTokens: number
  knowledgeGraphRetrievalMode: 'hybrid' | 'graph' | 'vector' | 'fulltext'
  knowledgeGraphMaxPathDepth: number
  knowledgeGraphMinConfidence: number
  internalServiceToken: string | undefined
  quantServiceEnabled: boolean
  quantServiceUrl: string
  quantServiceTimeoutMs: number
  tradingLabGraphIngestEnabled: boolean
  advisorGraphIngestEnabled: boolean
  externalInvestmentsEnabled: boolean
  externalInvestmentsSafeMode: boolean
  externalInvestmentsStaleAfterMinutes: number
  ibkrFlexEnabled: boolean
  binanceSpotEnabled: boolean
  externalInvestmentProviderConfigured: Record<'ibkr' | 'binance', boolean>
  assetValuationEnabled: boolean
  fxRatesEnabled: boolean
  fxRatesEcbUrl: string
  fxRatesStaleAfterSeconds: number
  appCommitSha: string | undefined
  decisionNarrativeEnabled: boolean
  legacyAdvisorRecommendationsEnabled: boolean
  /** Meta decision engine over the Wealth Core; `false` lets the core decide alone (rollback). */
  decisionMetaEngineEnabled?: boolean
  /** Serving graph (Neo4j HTTP API); the explorer answers only when enabled and authenticated. */
  graphProjection: { enabled: boolean; httpUrl: string; username?: string; password?: string }
  /** `BROKER_ENVIRONMENT`, `IBKR_PAPER_*`, `PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY` (server only). */
  brokerEnv: Readonly<Record<string, string | undefined>>
}) => {
  const knowledgeConfig = {
    enabled: knowledgeServiceEnabled,
    url: knowledgeServiceUrl,
    timeoutMs: knowledgeServiceTimeoutMs,
    maxContextTokens: knowledgeGraphMaxContextTokens,
    retrievalMode: knowledgeGraphRetrievalMode,
    maxPathDepth: knowledgeGraphMaxPathDepth,
    minConfidence: knowledgeGraphMinConfidence,
    ...(internalServiceToken !== undefined ? { internalServiceToken } : {}),
  }

  const runtime = createDashboardRouteRuntime({
    db,
    redisClient,
    featureEnabled,
    liveNewsIngestionEnabled,
    transactionsSnapshotStaleAfterMinutes,
    transactionsCategorizationMigrationEnabled,
    transactionsCategorizationRolloutPercent,
    transactionsCategorizationDisagreementAlertRate,
    transactionsCategorizationShadowLatencyBudgetMs,
    failsoftPolicyEnabled,
    failsoftSourceOrder,
    failsoftNewsEnabled,
    aiContextBundleEnabled,
    maxNewsItemsPerProvider,
    metadataFetchEnabled,
    metadataFetchTimeoutMs,
    metadataFetchMaxBytes,
    metadataFetchUserAgent,
    newsProviderHnEnabled,
    newsProviderHnQuery,
    newsProviderGdeltEnabled,
    newsProviderGdeltQuery,
    newsProviderEcbRssEnabled,
    newsProviderEcbRssFeedUrls,
    newsProviderEcbDataEnabled,
    newsProviderEcbDataSeriesKeys,
    newsProviderFedEnabled,
    newsProviderFedFeedUrls,
    newsProviderSecEnabled,
    newsProviderSecUserAgent,
    newsProviderSecTickers,
    newsProviderFredEnabled,
    newsProviderFredApiKey,
    newsProviderFredSeriesIds,
    newsProviderXTwitterEnabled,
    newsProviderXTwitterQuery,
    newsProviderXTwitterBearerToken,
    marketDataEnabled,
    marketDataRefreshEnabled,
    marketDataStaleAfterMinutes,
    marketDataEodhdEnabled,
    marketDataTwelveDataEnabled,
    marketDataFredEnabled,
    marketDataUsFreshOverlayEnabled,
    marketDataDefaultWatchlistIds,
    marketDataFredSeriesIds,
    eodhdApiKey,
    eodhdDailyCallBudget,
    twelveDataApiKey,
    aiAdvisorEnabled,
    aiAdvisorAdminOnly,
    aiAdvisorForceLocalOnly,
    aiAdvisorV2Enabled,
    aiKnowledgeQaRetrievalEnabled,
    aiChatEnabled,
    aiChallengerEnabled,
    aiRelabelEnabled,
    aiOpenAiApiKey,
    aiOpenAiBaseUrl,
    aiOpenAiClassifierModel,
    aiOpenAiDailyModel,
    aiOpenAiDeepModel,
    aiAnthropicApiKey,
    aiAnthropicBaseUrl,
    aiAnthropicChallengerModel,
    aiBudgetDailyUsd,
    aiBudgetMonthlyUsd,
    aiBudgetDisableChallengerRatio,
    aiBudgetDisableDeepAnalysisRatio,
    aiMaxChatMessagesContext,
    aiUsdToEurRate,
    aiPostMortemEnabled,
    aiPostMortemHorizonDays,
    aiPostMortemBatchLimit,
    aiPostMortemModel,
    advisorXSignalsMode,
    knowledgeConfig,
    internalServiceToken,
    quantServiceEnabled,
    quantServiceUrl,
    quantServiceTimeoutMs,
    advisorGraphIngestEnabled,
    externalInvestmentsEnabled,
    externalInvestmentsSafeMode,
    externalInvestmentsStaleAfterMinutes,
    ibkrFlexEnabled,
    binanceSpotEnabled,
    externalInvestmentProviderConfigured,
    assetValuationEnabled,
    fxRatesEnabled,
    fxRatesEcbUrl,
    fxRatesStaleAfterSeconds,
    legacyAdvisorRecommendationsEnabled,
    // The advisor chat reads the latest stored decision episode through the
    // decision system's own use case (declared below; called per request only).
    getLatestDecisionView: () => intelligenceUseCases.getInvestmentsView(),
  })

  const ledger = createLedgerRepository(db)
  const decision = createDecisionRepository(db)
  const research = createResearchRepository(db)
  const regulatoryStatus = createRegulatoryStatusEvaluator({ decision, ledger })
  const execution = createExecutionRepository(db)
  // Paper execution stays disabled: status and the signed authorization only (no submission route).
  const paperBoundary = createPaperBoundaryUseCases({
    env: brokerEnv,
    paper: createPaperExecutionRepository(db),
    killSwitch: {
      state: async () => (await execution.killSwitchState())?.state ?? null,
      trip: reason => execution.recordKillSwitch({ state: 'TRIPPED', reason, actor: 'system' }),
    },
    now: () => new Date(),
  })
  const graphJournal = createGraphJournalRepository(db)
  const graphServing =
    graphProjection.enabled && graphProjection.username && graphProjection.password
      ? (() => {
          const neo4j = createNeo4jHttpClient({
            url: graphProjection.httpUrl,
            username: graphProjection.username,
            password: graphProjection.password,
            timeoutMs: 10_000,
          })
          const projector = createGraphProjector({
            neo4j,
            journal: graphJournal,
            now: () => new Date(),
            newId: () => crypto.randomUUID(),
          })
          return { neo4j, projector }
        })()
      : null
  const graphExplorer = graphServing
    ? (() => {
        const { neo4j, projector } = graphServing
        return createGraphExplorer({
          mode: 'admin',
          engine: 'neo4j',
          reader: createGraphQueries(neo4j),
          sources: ids => graphJournal.episodesByIds(ids),
          projectionStatus: () => projector.status(),
          latestSnapshot: () => graphJournal.latestReadySnapshot(),
          now: () => new Date(),
        })
      })()
    : null
  const alpha = createAlphaRepository(db)
  const intelligenceUseCases = createIntelligenceUseCases({
    ledger,
    decision,
    research,
    graph: graphJournal,
    alpha,
    ...(decisionMetaEngineEnabled
      ? {
          marketIntelligence: createMarketIntelligence({
            market: createMarketDataRepository(db),
            alpha,
          }),
        }
      : {}),
    listGoals: async () => toDecisionGoals(await runtime.repositories.readModel.listGoals()),
    // Register snapshots recorded by the worker; a missing or stale register
    // reports "unknown", never "authorized".
    evaluateRegulatoryStatus: regulatoryStatus,
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
    codeCommit: appCommitSha ?? null,
    // The language model only explains stored decisions, and only when enabled.
    ...(decisionNarrativeEnabled && aiAnthropicApiKey
      ? {
          narrator: async (input: {
            systemPrompt: string
            userPrompt: string
            schema: typeof NARRATIVE_SCHEMA
          }) => {
            const client = createAnthropicMessagesClient({
              apiKey: aiAnthropicApiKey,
              ...(aiAnthropicBaseUrl ? { baseUrl: aiAnthropicBaseUrl } : {}),
              usdToEurRate: aiUsdToEurRate,
            })
            const result = await client.runStructured<NarrativeOutput>({
              model: aiAnthropicChallengerModel,
              feature: 'decision_narrative',
              systemPrompt: input.systemPrompt,
              userPrompt: input.userPrompt,
              schemaName: 'decision_narrative',
              schema: input.schema,
              maxOutputTokens: 800,
            })
            return { output: result.output, model: aiAnthropicChallengerModel }
          },
        }
      : {}),
  })

  return new Elysia()
    .use(
      new Elysia({ prefix: '/dashboard' })
        .use(createDashboardRuntimePlugin(runtime))
        .use(
          createIntelligenceRoute({
            useCases: intelligenceUseCases,
            lab: createLabUseCases({
              research,
              now: () => new Date(),
              newId: () => crypto.randomUUID(),
            }),
          })
        )
        .use(createGraphRoute({ explorer: graphExplorer }))
        .use(
          createSimulationRoute({
            useCases: createSimulationUseCases({
              execution,
              decision,
              ledger,
              evaluateRegulatoryStatus: regulatoryStatus,
              now: () => new Date(),
              newId: () => crypto.randomUUID(),
            }),
          })
        )
        .use(createPaperExecutionRoute({ useCases: paperBoundary }))
        .use(createSummaryRoute())
        .use(createNewsRoute())
        .use(
          createMarketsRoute({
            marketDataForceFixtureFallback,
          })
        )
        .use(createAnalyticsRoute())
        .use(createManualAssetsRoute())
        .use(
          createAdvisorRoute({
            advisorEnabled: aiAdvisorEnabled,
            adminOnly: aiAdvisorAdminOnly,
            chatEnabled: aiChatEnabled,
            relabelEnabled: aiRelabelEnabled,
            legacyRecommendationsEnabled: legacyAdvisorRecommendationsEnabled,
          })
        )
        .use(
          createInvestmentStrategyRoute({
            advisorEnabled: aiAdvisorEnabled,
            legacyRecommendationsEnabled: legacyAdvisorRecommendationsEnabled,
          })
        )
        .use(
          createAdvisorKnowledgeRoute({
            advisorEnabled: aiAdvisorEnabled,
            adminOnly: aiAdvisorAdminOnly,
            knowledgeConfig,
          })
        )
        .use(createDerivedRecomputeRoute())
        .use(createValuationRoute())
        .use(createGoalsRoute())
        .use(createExternalInvestmentsDashboardRoute())
        .use(createTransactionsRoute())
        .use(createTransactionClassificationRoute())
        .use(
          createUserCategorizationRulesRoute({
            repository: runtime.repositories.userCategorizationRules,
          })
        )
        .use(
          createTransactionCategorizationBackfillRoute({
            db,
            userCategorizationRules: runtime.repositories.userCategorizationRules,
          })
        )
        .use(createCostsOverviewRoute({ db }))
        .use(
          createXTwitterLookupRoute({
            db,
            redisClient,
            env: {
              NEWS_PROVIDER_X_TWITTER_BEARER_TOKEN: newsProviderXTwitterBearerToken,
              X_MAX_USER_READS_PER_DAY: xMaxUserReadsPerDay,
            },
          })
        )
        .use(
          createXTwitterDailySyncRoute({
            db,
            env: {
              NEWS_PROVIDER_X_TWITTER_BEARER_TOKEN: newsProviderXTwitterBearerToken,
              X_DAILY_BUDGET_USD: xDailyBudgetUsd,
              X_MONTHLY_BUDGET_USD: xMonthlyBudgetUsd,
              X_MAX_POST_READS_PER_DAY: xMaxPostReadsPerDay,
              X_MAX_USER_READS_PER_DAY: xMaxUserReadsPerDay,
              X_MAX_PAGES_PER_USER_PER_DAY: xMaxPagesPerUserPerDay,
              X_MAX_TWEETS_PER_AUTHOR_PER_DAY: xMaxTweetsPerAuthorPerDay,
              X_REQUIRE_MANUAL_CONFIRMATION_OVER_ESTIMATE_USD:
                xRequireManualConfirmationOverEstimateUsd,
              X_ADVISOR_RELEVANCE_THRESHOLD: xAdvisorRelevanceThreshold,
              X_ADVISOR_MAX_TWEETS_PER_DAY: xAdvisorMaxTweetsPerDay,
              X_DAILY_PREVIOUS_DAY_TIMEZONE: xDailyPreviousDayTimezone,
            },
          })
        )
        .use(
          createXTwitterHealthRoute({
            db,
            env: {
              NEWS_PROVIDER_X_TWITTER_ENABLED: newsProviderXTwitterEnabled,
              NEWS_PROVIDER_X_TWITTER_BEARER_TOKEN: newsProviderXTwitterBearerToken,
              X_DAILY_BUDGET_USD: xDailyBudgetUsd,
              X_MONTHLY_BUDGET_USD: xMonthlyBudgetUsd,
              X_DAILY_PREVIOUS_DAY_SYNC_ENABLED: xDailyPreviousDaySyncEnabled,
            },
          })
        )
        .use(
          createFreeFirehoseAdminRoute({
            db,
            env: {
              FREE_FIREHOSE_ENABLED: freeFirehoseEnabled,
              FREE_FIREHOSE_MAX_RUNS_PER_WEEK: freeFirehoseMaxRunsPerWeek,
              FREE_FIREHOSE_MAX_GDELT_RECORDS: freeFirehoseMaxGdeltRecords,
              FREE_FIREHOSE_MAX_HN_RECORDS: freeFirehoseMaxHnRecords,
              FREE_FIREHOSE_MAX_SEC_FILINGS: freeFirehoseMaxSecFilings,
              FREE_FIREHOSE_MAX_FRED_SERIES: freeFirehoseMaxFredSeries,
              FREE_FIREHOSE_MAX_ECB_SERIES: freeFirehoseMaxEcbSeries,
              NEWS_PROVIDER_HN_QUERY: newsProviderHnQuery,
              NEWS_PROVIDER_GDELT_QUERY: newsProviderGdeltQuery,
              NEWS_PROVIDER_ECB_RSS_FEED_URLS: newsProviderEcbRssFeedUrls,
              NEWS_PROVIDER_FED_FEED_URLS: newsProviderFedFeedUrls,
              NEWS_PROVIDER_SEC_TICKERS: newsProviderSecTickers,
              NEWS_PROVIDER_FRED_SERIES_IDS: newsProviderFredSeriesIds,
              FRED_API_KEY: newsProviderFredApiKey,
              SEC_USER_AGENT: newsProviderSecUserAgent,
            },
          })
        )
        .use(createSignalSourcesRoute({ repositories: runtime.repositories, internalServiceToken }))
        .use(createProvidersDiagnosticsRoute())
        .use(createDataQualityRoute())
        .use(createAdvisorV2Route({ v2Enabled: aiAdvisorV2Enabled }))
        .use(createAdvisorReplayRoute())
        .use(createAdvisorFineTuningReadinessRoute())
        .use(
          createTradingLabRoute({
            db,
            repositories: runtime.repositories,
            quantServiceEnabled,
            quantServiceUrl,
            quantServiceTimeoutMs,
            knowledgeServiceEnabled,
            knowledgeServiceUrl,
            internalServiceToken,
            graphIngestEnabled: tradingLabGraphIngestEnabled,
            marketDataDeps: {
              eodhdApiKey,
              twelveDataApiKey,
              marketDataEodhdEnabled,
              marketDataTwelveDataEnabled,
              forceFixtureFallback: marketDataForceFixtureFallback,
              eodhdCallBudget: createProviderCallBudget(db, {
                provider: 'eodhd',
                dailyLimit: eodhdDailyCallBudget ?? 20,
              }),
            },
          })
        )
    )
    .use(
      createOpsRefreshRoute({
        runtime,
        config: createDashboardOpsRefreshConfig({
          externalInvestmentsEnabled,
          ibkrFlexEnabled,
          binanceSpotEnabled,
          liveNewsIngestionEnabled,
          marketDataEnabled,
          marketDataRefreshEnabled,
          aiAdvisorEnabled,
          signalsSocialPollingEnabled,
          assetValuationEnabled,
          legacyAdvisorRecommendationsEnabled,
        }),
      })
    )
    .use(
      createOpsSchedulerRoute({
        config: {
          dailyIntelligenceEnabled,
          dailyIntelligenceTimezone,
          dailyIntelligenceNightCron,
          dailyIntelligenceMorningCron,
          dailyIntelligenceLegacyCron: dailyIntelligenceCron,
          dailyIntelligenceDryRunDefault,
          dailyIntelligenceManualTriggerEnabled,
          marketDataAutoRefreshEnabled: marketDataRefreshEnabled,
          signalsSocialPollingEnabled,
        },
      })
    )
    .use(
      createOpsKnowledgeEnrichmentStatusRoute({
        db,
        knowledgeServiceEnabled,
        knowledgeServiceUrl,
        knowledgeServiceTimeoutMs,
        internalServiceToken,
        advisorGraphIngestEnabled,
      })
    )
    .use(createOpsEnvDiagnosticsRoute())
    .use(
      createOpsProductionHealthRoute({
        health: createProductionHealthRepository(db),
        projectorStatus: graphServing ? () => graphServing.projector.status() : null,
      })
    )
}
