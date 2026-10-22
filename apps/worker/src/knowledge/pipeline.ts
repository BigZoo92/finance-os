import { randomUUID } from 'node:crypto'
import { computeAiBudgetState } from '@finance-os/ai'
import {
  classify8kItems,
  createModelRouter,
  DEFAULT_TIER_MODELS,
  DETERMINISTIC_EXTRACTORS,
  extractorQualityOf,
  runGoldSet,
  SEC_8K_EXTRACTOR_VERSION,
  SEC_8K_GOLD_SET,
  type ExtractionCacheStore,
  type LlmTier,
  type ModelRouter,
  type TierBinding,
} from '@finance-os/ai/extraction'
import {
  createAnthropicMessagesClient,
  createOpenAiResponsesClient,
} from '@finance-os/ai/providers'
import { createDecisionRepository } from '@finance-os/db/decision'
import {
  createKnowledgeRepository,
  extractionCacheKey,
  type KnowledgeRepository,
} from '@finance-os/db/knowledge'
import { createLedgerRepository, type LedgerDb } from '@finance-os/db/ledger'
import { createGraphJournalRepository } from '@finance-os/db/research'
import type { ExtractorQuality } from '@finance-os/finance-engine/knowledge'
import type { HttpClient } from '@finance-os/market-data'
import { SEC_WATCHLIST } from '@finance-os/market-data/universe'
import type { RawArtifactStore } from '../registers/raw-store'
import { captureNewsEpisodes, captureSecFilings } from './capture'
import { extractFilingEvents, extractNewsClaims, type NewsExtractionTask } from './extract'
import { runPromotion } from './promotion'
import { applyWorldSeed } from './world-seed/apply'
import { buildWorldSeed } from './world-seed/build'

/**
 * The knowledge pipeline, one run: world seed (idempotent) → capture (SEC
 * filings of the watchlist, stored news) → extraction (deterministic, then the
 * model tiers) → resolution, promotion and retraction cascade. It runs on the
 * durable job queue behind `KNOWLEDGE_PIPELINE_ENABLED`; each stage is
 * isolated, so a provider failure or a missing model degrades the run instead
 * of stopping it. The projection job projects what it writes.
 */

export const KNOWLEDGE_PIPELINE_QUEUE = 'knowledge.pipeline'
const LEASE_SECONDS = 30 * 60
const NEWS_TASKS: readonly NewsExtractionTask[] = ['claims', 'supply_chain', 'guidance_change']

type PipelineLogger = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

/** The extraction cache and call log of the router, on `extraction_cache` and `extraction_call`. */
export const createExtractionCacheStore = (
  knowledge: Pick<KnowledgeRepository, 'cachedExtraction' | 'storeExtraction' | 'logExtractionCall'>
): ExtractionCacheStore => ({
  keyOf: extractionCacheKey,
  get: async cacheKey => {
    const row = await knowledge.cachedExtraction(cacheKey)
    return row ? { output: row.output, status: row.status } : null
  },
  put: async input => {
    await knowledge.storeExtraction(input)
  },
  logCall: async input => {
    await knowledge.logExtractionCall({ ...input, costUsd: input.costUsd.toFixed(6) })
  },
})

/** Model tiers from the configured key (Anthropic first, else OpenAI); none without a key. */
export const llmTierBindings = (config: {
  anthropicApiKey?: string | undefined
  openAiApiKey?: string | undefined
  usdToEurRate: number
}): Partial<Record<LlmTier, TierBinding>> => {
  const provider = config.anthropicApiKey ? 'anthropic' : config.openAiApiKey ? 'openai' : null
  if (!provider) return {}
  const client =
    provider === 'anthropic'
      ? createAnthropicMessagesClient({
          apiKey: config.anthropicApiKey ?? '',
          usdToEurRate: config.usdToEurRate,
        })
      : createOpenAiResponsesClient({
          apiKey: config.openAiApiKey ?? '',
          usdToEurRate: config.usdToEurRate,
        })
  const models = DEFAULT_TIER_MODELS[provider]
  return {
    cheap: { provider, model: models.cheap, client },
    medium: { provider, model: models.medium, client },
    frontier: { provider, model: models.frontier, client },
  }
}

/** Blocks model tiers once the extraction spend of the day or the month reaches its budget. */
export const extractionBudgetGate =
  (
    knowledge: Pick<KnowledgeRepository, 'extractionCostSummary'>,
    budget: { dailyUsd: number; monthlyUsd: number },
    now: () => Date
  ) =>
  async () => {
    const at = now()
    const dayStart = new Date(`${at.toISOString().slice(0, 10)}T00:00:00.000Z`)
    const monthStart = new Date(`${at.toISOString().slice(0, 7)}-01T00:00:00.000Z`)
    const spent = async (since: Date) =>
      (await knowledge.extractionCostSummary(since)).reduce((sum, row) => sum + row.costUsd, 0)
    const state = computeAiBudgetState({
      dailyUsdSpent: await spent(dayStart),
      monthlyUsdSpent: await spent(monthStart),
      dailyBudgetUsd: budget.dailyUsd,
      monthlyBudgetUsd: budget.monthlyUsd,
    })
    return { blocked: state.blocked, reasons: state.reasons }
  }

/**
 * Measured extractor quality promotion reads. The deterministic 8-K
 * classifier is scored on its gold set at each run (it is pure and cheap);
 * no model tier has a measured precision yet (no key in this environment), so
 * model claims cannot be promoted, by design.
 */
export const measuredExtractorQualities = async (): Promise<ExtractorQuality[]> => {
  const score = await runGoldSet(SEC_8K_GOLD_SET, async example =>
    classify8kItems({ form: example.form, items: example.items }).events.map(event => event.type)
  )
  const quality = extractorQualityOf({
    extractorVersion: SEC_8K_EXTRACTOR_VERSION,
    predicate: 'AFFECTS',
    score,
  })
  return quality ? [quality] : []
}

export type KnowledgePipelineConfig = {
  http: HttpClient | null
  secUserAgent: string | null
  rawStore: RawArtifactStore | null
  secLookbackDays: number
  newsLookbackHours: number
  newsLimit: number
}

export const runKnowledgePipelineOnce = async (input: {
  db: LedgerDb
  router: ModelRouter
  config: KnowledgePipelineConfig
  now: () => Date
  log: PipelineLogger
  requestId?: string
}) => {
  const requestId = input.requestId ?? `wrk-knowledge-${randomUUID()}`
  const knowledge = createKnowledgeRepository(input.db)
  const journal = createGraphJournalRepository(input.db)
  const ledger = createLedgerRepository(input.db)
  const stage = async <T>(name: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run()
    } catch (error) {
      input.log({
        level: 'error',
        msg: 'worker knowledge pipeline stage failed',
        requestId,
        stage: name,
        errName: error instanceof Error ? error.name : typeof error,
      })
      return null
    }
  }

  const seed = await stage('seed', () => applyWorldSeed(buildWorldSeed(), { knowledge, journal }))
  const captureDeps = { knowledge, ledger, rawStore: input.config.rawStore, now: input.now }
  const sec =
    input.config.http && input.config.secUserAgent
      ? await stage('capture_sec', () =>
          captureSecFilings({
            ...captureDeps,
            http: input.config.http as HttpClient,
            userAgent: input.config.secUserAgent as string,
            watchlist: SEC_WATCHLIST,
            lookbackDays: input.config.secLookbackDays,
          })
        )
      : null
  const news = await stage('capture_news', () =>
    captureNewsEpisodes({
      ...captureDeps,
      db: input.db,
      lookbackHours: input.config.newsLookbackHours,
      limit: input.config.newsLimit,
    })
  )
  const extraction = { router: input.router, knowledge, journal, requestId }
  const events = sec
    ? await stage('extract_filings', () => extractFilingEvents(extraction, sec.filings))
    : null
  const claims = news
    ? await stage('extract_news', () =>
        extractNewsClaims({ ...extraction, tasks: NEWS_TASKS }, news.news)
      )
    : null
  const promotion = await stage('promotion', async () =>
    runPromotion({
      knowledge,
      journal,
      now: input.now,
      qualities: await measuredExtractorQualities(),
      router: input.router,
      requestId,
    })
  )
  const summary = {
    requestId,
    seed,
    sec: sec
      ? {
          filings: sec.filings.length,
          newEpisodes: sec.filings.filter(item => item.created).length,
          failures: sec.failures,
        }
      : { skipped: input.config.secUserAgent ? 'no_http_client' : 'SEC_EDGAR_USER_AGENT missing' },
    news: news
      ? { episodes: news.news.length, newEpisodes: news.news.filter(item => item.created).length }
      : null,
    events,
    claims,
    promotion,
  }
  input.log({
    level: 'info',
    msg: 'worker knowledge pipeline run completed',
    requestId,
    seedStatementsCreated: seed?.statementsCreated ?? null,
    secFilings: sec?.filings.length ?? 0,
    secFailures: sec?.failures.length ?? 0,
    newsEpisodes: news?.news.length ?? 0,
    eventsCreated: events?.created ?? 0,
    modelCalls: claims?.calls ?? 0,
    modelNotConfigured: claims?.notConfigured ?? 0,
    claimsWritten: claims?.claimsWritten ?? 0,
    quarantined: claims?.quarantined ?? 0,
    promoted: promotion?.promoted ?? 0,
    retracted: promotion?.retracted ?? 0,
    invalidations: promotion?.invalidations ?? 0,
  })
  return summary
}

/** Builds the router of a run: deterministic extractors, model tiers when a key exists, budget gate. */
export const createPipelineRouter = (input: {
  db: LedgerDb
  tiers: Partial<Record<LlmTier, TierBinding>>
  budget: { dailyUsd: number; monthlyUsd: number }
  now: () => Date
}) => {
  const knowledge = createKnowledgeRepository(input.db)
  return createModelRouter({
    cache: createExtractionCacheStore(knowledge),
    tiers: input.tiers,
    deterministic: DETERMINISTIC_EXTRACTORS,
    budget: extractionBudgetGate(knowledge, input.budget, input.now),
  })
}

/** One run per interval bucket on the durable queue (leased: one worker at a time). */
export const startKnowledgePipeline = (input: {
  enabled: boolean
  safeMode: boolean
  db: LedgerDb
  intervalMs: number
  run: (now: Date) => Promise<unknown>
  log: PipelineLogger
  setIntervalFn?: typeof setInterval
}) => {
  if (!input.enabled || input.safeMode) {
    input.log({
      level: 'info',
      msg: 'worker knowledge pipeline disabled',
      reason: input.enabled ? 'safe_mode' : 'KNOWLEDGE_PIPELINE_ENABLED=false',
    })
    return null
  }
  const jobs = createDecisionRepository(input.db)
  const workerId = `worker-${process.pid}-${randomUUID().slice(0, 8)}`
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try {
      const now = new Date()
      const bucket = Math.floor(now.getTime() / input.intervalMs)
      await jobs.enqueueJob({
        queue: KNOWLEDGE_PIPELINE_QUEUE,
        payload: { bucket },
        idempotencyKey: `knowledge:${input.intervalMs}:${bucket}`,
      })
      const job = await jobs.claimJob({
        queue: KNOWLEDGE_PIPELINE_QUEUE,
        workerId,
        leaseSeconds: LEASE_SECONDS,
        now,
      })
      if (!job) return
      try {
        await input.run(now)
        await jobs.completeJob({ id: job.id, workerId, now: new Date() })
      } catch (error) {
        input.log({
          level: 'error',
          msg: 'worker knowledge pipeline run failed',
          errName: error instanceof Error ? error.name : typeof error,
        })
        await jobs.failJob({ id: job.id, workerId, errorCode: 'run_failed', now: new Date() })
      }
    } catch (error) {
      input.log({
        level: 'error',
        msg: 'worker knowledge pipeline tick failed',
        errName: error instanceof Error ? error.name : typeof error,
      })
    } finally {
      running = false
    }
  }
  const handle = (input.setIntervalFn ?? setInterval)(
    () => void tick(),
    Math.min(input.intervalMs, 60 * 60_000)
  )
  void tick()
  input.log({
    level: 'info',
    msg: 'worker knowledge pipeline started',
    queue: KNOWLEDGE_PIPELINE_QUEUE,
  })
  return { stop: () => clearInterval(handle) }
}
