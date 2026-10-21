import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

/**
 * Research and evaluation (docs/finance-os-intelligence/06): the immutable
 * forecast registry and its resolutions, the model registry with its status
 * history, the registry of every trial (for deflated statistics), and the
 * shadow research lab (hypotheses, versioned theses, logged opportunities).
 * Every table here is append-only (trigger installed by migration 0041).
 */

const recordedAt = () => timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow()

export type ForecastFamily =
  | 'household_flows'
  | 'monthly_letter'
  | 'realized_volatility'
  | 'regulated_rates'
  | 'regulatory_events'
  | 'wide_universe'
  | 'market_returns'
  | 'canary'

/** Quantile forecast or event probability, in the units declared by `target`. */
export type ForecastDistribution =
  | { kind: 'quantiles'; levels: number[]; values: number[] }
  | { kind: 'probability'; probability: number }
  | { kind: 'point_variance'; variance: number }
  | {
      /** Simple total return over the horizon (market Forecast Engine). */
      kind: 'return_quantiles'
      levels: number[]
      quantiles: number[]
      mean: number
      stdev: number
      probPositive: number
      probExcessPositive: number
      expectedShortfall95: number
      riskFree: number
      meanExcess: number
    }

export type ForecastResolutionRule = {
  source: string
  method: string
  /** When the outcome becomes knowable (resolution can only run after). */
  resolvableAt: string
}

export const forecast = pgTable(
  'forecast',
  {
    id: text('id').primaryKey(),
    family: text('family').notNull().$type<ForecastFamily>(),
    target: jsonb('target').$type<Record<string, unknown>>().notNull(),
    horizonDays: integer('horizon_days').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
    knowledgeWatermark: timestamp('knowledge_watermark', { withTimezone: true }).notNull(),
    resolvesAt: timestamp('resolves_at', { withTimezone: true }).notNull(),
    distribution: jsonb('distribution').$type<ForecastDistribution>().notNull(),
    // The reference forecast this one is scored against (null for a reference).
    baselineForecastId: text('baseline_forecast_id'),
    modelId: text('model_id').notNull(),
    modelVersion: text('model_version').notNull(),
    resolutionRule: jsonb('resolution_rule').$type<ForecastResolutionRule>().notNull(),
    status: text('status').notNull().$type<'issued' | 'abstained'>(),
    abstentionCode: text('abstention_code'),
    // Canary forecasts are scored but never reach a decision.
    isCanary: boolean('is_canary').notNull().default(false),
    hash: text('hash').notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    index('forecast_family_issued_idx').on(table.family, table.issuedAt),
    index('forecast_model_idx').on(table.modelId, table.modelVersion),
    index('forecast_resolves_idx').on(table.resolvesAt),
  ]
)

export const forecastResolution = pgTable(
  'forecast_resolution',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    forecastId: text('forecast_id')
      .notNull()
      .references(() => forecast.id),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }).notNull(),
    outcome: jsonb('outcome').$type<{ value: number } | { occurred: boolean }>().notNull(),
    scores: jsonb('scores').$type<Record<string, number>>().notNull(),
    resolverVersion: text('resolver_version').notNull(),
    recordedAt: recordedAt(),
  },
  table => [uniqueIndex('forecast_resolution_forecast_unique').on(table.forecastId)]
)

export type ModelStatus =
  | 'proposed'
  | 'research'
  | 'shadow'
  | 'champion'
  | 'rolled_back'
  | 'rejected'
  | 'retired'

export const modelRegistry = pgTable(
  'model_registry',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    modelId: text('model_id').notNull(),
    version: text('version').notNull(),
    family: text('family').notNull().$type<ForecastFamily>(),
    kind: text('kind').notNull().$type<'reference' | 'challenger' | 'canary'>(),
    hypothesis: text('hypothesis').notNull(),
    // Pre-registered before evaluation: minimum effect, test, decision time.
    preRegistration: jsonb('pre_registration')
      .$type<{ minEffect: number; scoreRule: string; alpha: number; maxDurationDays: number }>()
      .notNull(),
    artifactHash: text('artifact_hash'),
    codeCommit: text('code_commit'),
    registeredAt: timestamp('registered_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [uniqueIndex('model_registry_model_version_unique').on(table.modelId, table.version)]
)

export const modelStatusEvent = pgTable(
  'model_status_event',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    modelId: text('model_id').notNull(),
    version: text('version').notNull(),
    fromStatus: text('from_status').$type<ModelStatus | null>(),
    toStatus: text('to_status').notNull().$type<ModelStatus>(),
    evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull(),
    reason: text('reason').notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [index('model_status_event_model_idx').on(table.modelId, table.version, table.decidedAt)]
)

/** Every backtest, shadow run or experiment: the N of deflated statistics. */
export const trialRegistry = pgTable(
  'trial_registry',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    modelId: text('model_id').notNull(),
    version: text('version'),
    kind: text('kind').notNull().$type<'backtest' | 'shadow' | 'experiment' | 'calibration'>(),
    parameters: jsonb('parameters').$type<Record<string, unknown>>().notNull(),
    dataWindow: jsonb('data_window').$type<{ from: string; to: string }>().notNull(),
    metrics: jsonb('metrics').$type<Record<string, number>>().notNull(),
    sealedHoldout: boolean('sealed_holdout').notNull().default(false),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [index('trial_registry_model_idx').on(table.modelId, table.startedAt)]
)

// ---------------------------------------------------------------------------
// Shadow research lab: never influences the core.
// ---------------------------------------------------------------------------

export type LabOrigin = 'owner' | 'rule' | 'graph' | 'llm' | 'scanner'

export const labHypothesis = pgTable(
  'lab_hypothesis',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    hypothesisId: text('hypothesis_id').notNull(),
    version: integer('version').notNull(),
    title: text('title').notNull(),
    statement: text('statement').notNull(),
    // How the hypothesis could be shown wrong, written before any evaluation.
    falsification: text('falsification').notNull(),
    horizonDays: integer('horizon_days').notNull(),
    origin: text('origin').notNull().$type<LabOrigin>(),
    status: text('status')
      .notNull()
      .$type<'open' | 'testing' | 'supported' | 'refuted' | 'abandoned'>(),
    evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull(),
    recordedAt: recordedAt(),
  },
  table => [uniqueIndex('lab_hypothesis_version_unique').on(table.hypothesisId, table.version)]
)

export type ThesisStatus = 'ACTIVE' | 'WEAKENED' | 'INVALIDATED' | 'EXPIRED' | 'RESOLVED'

export const labThesis = pgTable(
  'lab_thesis',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    thesisId: text('thesis_id').notNull(),
    version: integer('version').notNull(),
    book: text('book').notNull().$type<'core' | 'satellite' | 'research'>(),
    subject: jsonb('subject').$type<Record<string, unknown>>().notNull(),
    claim: text('claim').notNull(),
    assumptions: jsonb('assumptions').$type<string[]>().notNull(),
    // Machine predicates evaluated daily, e.g. { kind: 'venue_authorized', venueId }.
    invalidation: jsonb('invalidation').$type<Array<Record<string, unknown>>>().notNull(),
    catalysts: jsonb('catalysts').$type<Array<{ date: string; label: string }>>().notNull(),
    evidenceFor: jsonb('evidence_for').$type<unknown[]>().notNull(),
    evidenceAgainst: jsonb('evidence_against').$type<unknown[]>().notNull(),
    status: text('status').notNull().$type<ThesisStatus>(),
    reviewBy: date('review_by').notNull(),
    origin: text('origin').notNull().$type<LabOrigin>(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('lab_thesis_version_unique').on(table.thesisId, table.version),
    index('lab_thesis_status_idx').on(table.status),
  ]
)

/** Opportunities seen by the lab, kept or discarded, so rejections are scored too. */
export const labOpportunity = pgTable(
  'lab_opportunity',
  {
    id: text('id').primaryKey(),
    detectedAt: timestamp('detected_at', { withTimezone: true }).notNull(),
    knowledgeWatermark: timestamp('knowledge_watermark', { withTimezone: true }).notNull(),
    scanner: text('scanner').notNull(),
    subject: jsonb('subject').$type<Record<string, unknown>>().notNull(),
    rationale: jsonb('rationale').$type<Record<string, unknown>>().notNull(),
    disposition: text('disposition').notNull().$type<'discarded' | 'watch' | 'shadow_position'>(),
    forecastIds: jsonb('forecast_ids').$type<string[]>().notNull(),
    thesisId: text('thesis_id'),
    recordedAt: recordedAt(),
  },
  table => [index('lab_opportunity_detected_idx').on(table.detectedAt)]
)
