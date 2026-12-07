import { LLM_TASKS } from './tasks'
import type {
  ExtractionCacheStore,
  ExtractionDocument,
  ExtractionOutcome,
  ExtractionTaskName,
  ExtractionTaskSpec,
  ExtractionTier,
  LlmTier,
  TierBinding,
} from './types'

/**
 * Model router of the extraction pipeline. For each (task, document) it picks
 * the cheapest tier that can do the job: a deterministic extractor when the
 * document carries the structured fields it reads, otherwise a model tier
 * chosen by task and document size. Every call goes through the extraction
 * cache (document hash, task, extractor version, schema version, model) and
 * is logged with tokens, latency, cost estimate and cache hit. A tier without
 * a configured model returns `not_configured`: nothing is produced and
 * nothing is invented.
 */

export const DETERMINISTIC_MODEL_ID = 'deterministic'

export type DeterministicExtractor = {
  readonly extractorVersion: string
  readonly schemaVersion: string
  /** Whether the document carries the structured fields this extractor reads. */
  readonly applies: (document: ExtractionDocument) => boolean
  readonly run: (document: ExtractionDocument) => unknown
}

export type BudgetGate = () => Promise<{ blocked: boolean; reasons: readonly string[] }>

/**
 * Tier per task and document. Short news claims go to the cheap tier; long
 * documents and supply-chain relations (where direction errors are the
 * typical failure, 02_RESEARCH K5-13) to the medium tier; contradiction
 * judgements, few and consequential, to the frontier tier.
 */
export const chooseLlmTier = (task: ExtractionTaskName, document: ExtractionDocument): LlmTier => {
  const length = document.text.length
  switch (task) {
    case 'sec_8k_events':
      return 'cheap'
    case 'claims':
      return length <= 6_000 ? 'cheap' : 'medium'
    case 'guidance_change':
      return document.kind === 'news' && length <= 6_000 ? 'cheap' : 'medium'
    case 'supply_chain':
      return length <= 30_000 ? 'medium' : 'frontier'
    case 'contradiction':
      return 'frontier'
    case 'market_return_quantiles':
      return 'medium'
    case 'graph_query_plan':
      return 'medium'
  }
}

/** Default models per tier, all priced in the pricing registry. */
export const DEFAULT_TIER_MODELS: Readonly<
  Record<'anthropic' | 'openai', Readonly<Record<LlmTier, string>>>
> = {
  anthropic: {
    cheap: 'claude-haiku-4-5',
    medium: 'claude-sonnet-4-6',
    frontier: 'claude-sonnet-4-6',
  },
  openai: { cheap: 'gpt-5.4-nano', medium: 'gpt-5.4-mini', frontier: 'gpt-5.4' },
}

const SAFE_ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/

const errorCodeOf = (error: unknown) =>
  error instanceof Error && SAFE_ERROR_CODE.test(error.message) ? error.message : 'CALL_FAILED'

type CachedOk = { value: unknown; rejected: string[] }
type CachedInvalid = { errors: string[] }

export const createModelRouter = ({
  cache,
  tiers = {},
  deterministic = {},
  budget,
  tasks = LLM_TASKS,
  policy = chooseLlmTier,
  now = () => Date.now(),
}: {
  cache: ExtractionCacheStore
  tiers?: Partial<Record<LlmTier, TierBinding>>
  deterministic?: Partial<Record<ExtractionTaskName, DeterministicExtractor>>
  budget?: BudgetGate
  tasks?: Readonly<Record<ExtractionTaskName, ExtractionTaskSpec<unknown>>>
  policy?: (task: ExtractionTaskName, document: ExtractionDocument) => LlmTier
  now?: () => number
}) => {
  const tierFor = (task: ExtractionTaskName, document: ExtractionDocument): ExtractionTier =>
    deterministic[task]?.applies(document) ? 'deterministic' : policy(task, document)

  const runDeterministic = async <T>(
    task: ExtractionTaskName,
    extractor: DeterministicExtractor,
    document: ExtractionDocument,
    requestId: string | null
  ): Promise<ExtractionOutcome<T>> => {
    const keyInput = {
      documentSha256: document.sha256,
      task,
      extractorVersion: extractor.extractorVersion,
      schemaVersion: extractor.schemaVersion,
      modelId: DETERMINISTIC_MODEL_ID,
    }
    const cacheKey = cache.keyOf(keyInput)
    const started = now()
    const cached = await cache.get(cacheKey)
    const output = cached ? (cached.output as T) : (extractor.run(document) as T)
    if (!cached) await cache.put({ ...keyInput, tier: 'deterministic', output, status: 'ok' })
    await cache.logCall({
      cacheKey,
      task,
      tier: 'deterministic',
      modelId: DETERMINISTIC_MODEL_ID,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: Math.max(0, Math.round(now() - started)),
      costUsd: 0,
      cacheHit: cached !== null,
      outcome: 'ok',
      requestId,
    })
    return {
      status: 'ok',
      task,
      tier: 'deterministic',
      modelId: DETERMINISTIC_MODEL_ID,
      extractorVersion: extractor.extractorVersion,
      schemaVersion: extractor.schemaVersion,
      cacheKey,
      cacheHit: cached !== null,
      output,
      rejected: [],
    }
  }

  const extract = async <T>(
    task: ExtractionTaskName,
    document: ExtractionDocument,
    options: { requestId?: string } = {}
  ): Promise<ExtractionOutcome<T>> => {
    const requestId = options.requestId ?? null
    const tier = tierFor(task, document)
    const extractor = deterministic[task]
    if (tier === 'deterministic' && extractor) {
      return runDeterministic<T>(task, extractor, document, requestId)
    }
    const llmTier = tier as LlmTier
    const binding = tiers[llmTier]
    if (!binding) {
      return {
        status: 'not_configured',
        task,
        tier: llmTier,
        reason: `no model configured for the ${llmTier} tier`,
      }
    }
    const spec = tasks[task]
    const modelId = `${binding.provider}:${binding.model}`
    const keyInput = {
      documentSha256: document.sha256,
      task,
      extractorVersion: spec.extractorVersion,
      schemaVersion: spec.schemaVersion,
      modelId,
    }
    const cacheKey = cache.keyOf(keyInput)
    const log = (entry: {
      inputTokens: number
      outputTokens: number
      latencyMs: number
      costUsd: number
      cacheHit: boolean
      outcome: string
    }) => cache.logCall({ cacheKey, task, tier: llmTier, modelId, requestId, ...entry })

    const cached = await cache.get(cacheKey)
    if (cached) {
      await log({
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: 0,
        costUsd: 0,
        cacheHit: true,
        outcome: cached.status,
      })
      if (cached.status === 'ok') {
        const { value, rejected } = cached.output as CachedOk
        return {
          status: 'ok',
          task,
          tier: llmTier,
          modelId,
          extractorVersion: spec.extractorVersion,
          schemaVersion: spec.schemaVersion,
          cacheKey,
          cacheHit: true,
          output: value as T,
          rejected,
        }
      }
      return {
        status: 'invalid',
        task,
        tier: llmTier,
        modelId,
        cacheKey,
        cacheHit: true,
        errors: (cached.output as CachedInvalid).errors ?? [cached.status],
      }
    }

    if (budget) {
      const gate = await budget()
      if (gate.blocked)
        return { status: 'budget_blocked', task, tier: llmTier, reasons: gate.reasons }
    }

    const started = now()
    let result: Awaited<ReturnType<TierBinding['client']['runStructured']>>
    try {
      result = await binding.client.runStructured<unknown>({
        feature: `kg_extraction:${task}`,
        model: binding.model,
        systemPrompt: spec.systemPrompt,
        userPrompt: spec.userPrompt(document),
        schemaName: spec.schemaName,
        schema: spec.schema,
        maxOutputTokens: spec.maxOutputTokens,
      })
    } catch (error) {
      const errorCode = errorCodeOf(error)
      await log({
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: Math.max(0, Math.round(now() - started)),
        costUsd: 0,
        cacheHit: false,
        outcome: `failed:${errorCode}`,
      })
      return { status: 'failed', task, tier: llmTier, modelId, errorCode }
    }
    const latencyMs = Math.max(0, Math.round(now() - started))
    const validated = spec.validate(result.output, document)
    const usage = {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      latencyMs: result.usage.latencyMs > 0 ? result.usage.latencyMs : latencyMs,
      costUsd: result.usage.estimatedCostUsd,
      cacheHit: false,
    }
    if (!validated.ok) {
      await cache.put({
        ...keyInput,
        tier: llmTier,
        output: { errors: [...validated.errors] } satisfies CachedInvalid,
        status: 'invalid',
      })
      await log({ ...usage, outcome: 'invalid' })
      return {
        status: 'invalid',
        task,
        tier: llmTier,
        modelId,
        cacheKey,
        cacheHit: false,
        errors: validated.errors,
      }
    }
    await cache.put({
      ...keyInput,
      tier: llmTier,
      output: { value: validated.value, rejected: [...validated.rejected] } satisfies CachedOk,
      status: 'ok',
    })
    await log({ ...usage, outcome: 'ok' })
    return {
      status: 'ok',
      task,
      tier: llmTier,
      modelId,
      extractorVersion: spec.extractorVersion,
      schemaVersion: spec.schemaVersion,
      cacheKey,
      cacheHit: false,
      output: validated.value as T,
      rejected: validated.rejected,
    }
  }

  return { tierFor, extract }
}

export type ModelRouter = ReturnType<typeof createModelRouter>
