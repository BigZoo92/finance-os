import type {
  AiProviderId,
  StructuredCompletionRequest,
  StructuredCompletionResult,
} from '../types'

/**
 * Contracts of the knowledge-graph extraction router (alphafabric/01_DESIGN.md
 * AF-07). Extraction turns a raw episode (a filing, a news item, a pair of
 * claims) into structured statements. Deterministic extractors run first; the
 * model tiers only produce quarantined claims with verbatim evidence spans,
 * never facts.
 */

export type ExtractionTier = 'deterministic' | 'cheap' | 'medium' | 'frontier'

export type LlmTier = Exclude<ExtractionTier, 'deterministic'>

export type ExtractionTaskName =
  | 'sec_8k_events'
  | 'claims'
  | 'supply_chain'
  | 'guidance_change'
  | 'contradiction'
  /** Not an extraction: a shadow forecast challenger's answer, routed for its cache, budget and log. */
  | 'market_return_quantiles'
  /** Not an extraction: a graph query plan for a question, validated by the ontology before use. */
  | 'graph_query_plan'

export type ExtractionDocumentKind =
  | 'sec_filing'
  | 'news'
  | 'claim_pair'
  | 'market_context'
  | 'question'

/** The document as extracted: its content hash keys the cache, its text bounds every evidence span. */
export type ExtractionDocument = {
  /** SHA-256 of the raw episode content (the cache never sees the same document twice). */
  readonly sha256: string
  readonly kind: ExtractionDocumentKind
  readonly text: string
  /** Structured fields a deterministic extractor reads (form, items, ...). */
  readonly fields?: Readonly<Record<string, string | null>>
}

/** Any client able to return a schema-constrained structured answer (Anthropic, OpenAI, a fake). */
export type StructuredClient = {
  runStructured: <TOutput>(
    request: StructuredCompletionRequest
  ) => Promise<StructuredCompletionResult<TOutput>>
}

export type TierBinding = {
  readonly provider: AiProviderId
  readonly model: string
  readonly client: StructuredClient
}

export type CacheKeyInput = {
  documentSha256: string
  task: string
  extractorVersion: string
  schemaVersion: string
  modelId: string
}

export type CachedExtraction = {
  output: unknown
  status: 'ok' | 'invalid' | 'refused'
}

/**
 * Persistence of the cache and the call log (the worker binds it to
 * `extraction_cache` and `extraction_call`). One cached output per
 * (document hash, task, extractor version, schema version, model).
 */
export type ExtractionCacheStore = {
  keyOf: (input: CacheKeyInput) => string
  get: (cacheKey: string) => Promise<CachedExtraction | null>
  put: (
    input: CacheKeyInput & {
      tier: ExtractionTier
      output: unknown
      status: 'ok' | 'invalid' | 'refused'
    }
  ) => Promise<void>
  logCall: (input: {
    cacheKey: string
    task: string
    tier: ExtractionTier
    modelId: string
    inputTokens: number
    outputTokens: number
    latencyMs: number
    costUsd: number
    cacheHit: boolean
    outcome: string
    requestId: string | null
  }) => Promise<void>
}

export type ValidationResult<T> =
  | { ok: true; value: T; rejected: readonly string[] }
  | { ok: false; errors: readonly string[] }

/** One extraction task: its versioned schema, prompt and validator. */
export type ExtractionTaskSpec<T> = {
  readonly name: ExtractionTaskName
  readonly extractorVersion: string
  readonly schemaVersion: string
  readonly schemaName: string
  readonly schema: Record<string, unknown>
  readonly systemPrompt: string
  readonly userPrompt: (document: ExtractionDocument) => string
  readonly maxOutputTokens: number
  /** Structure and evidence checks against the document; invalid items are dropped and counted. */
  readonly validate: (raw: unknown, document: ExtractionDocument) => ValidationResult<T>
}

type OutcomeBase = {
  readonly task: ExtractionTaskName
  readonly tier: ExtractionTier
}

export type ExtractionOutcome<T> =
  | (OutcomeBase & {
      status: 'ok'
      modelId: string
      extractorVersion: string
      schemaVersion: string
      cacheKey: string
      cacheHit: boolean
      output: T
      /** Items dropped by validation (no verbatim evidence, unknown predicate, ...). */
      rejected: readonly string[]
    })
  | (OutcomeBase & {
      status: 'invalid'
      modelId: string
      cacheKey: string
      cacheHit: boolean
      errors: readonly string[]
    })
  /** No model is configured for the tier: nothing is produced, nothing is invented. */
  | (OutcomeBase & { status: 'not_configured'; reason: string })
  | (OutcomeBase & { status: 'budget_blocked'; reasons: readonly string[] })
  /** The call failed (transport, provider error): not cached, retried on the next run. */
  | (OutcomeBase & { status: 'failed'; modelId: string; errorCode: string })
