import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { graphEpisode } from './graph'

/**
 * World knowledge graph around the assertion journal (alphafabric/01_DESIGN.md
 * AF-07): canonical entities and their dated aliases, evidence spans inside
 * raw episodes, dependencies used to cascade retractions, invalidations and
 * contradictions, and the extraction cache and call log of the model router.
 * Everything here is append-only (migration 0048): a state change is a new
 * row, never an edit.
 */

const recordedAt = () => timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow()

export const kgEntity = pgTable(
  'kg_entity',
  {
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    name: text('name').notNull(),
    attributes: jsonb('attributes').$type<Record<string, unknown> | null>(),
    source: text('source').notNull(),
    recordedAt: recordedAt(),
  },
  table => [index('kg_entity_type_idx').on(table.type)]
)

export const kgEntityAlias = pgTable(
  'kg_entity_alias',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    entityId: text('entity_id')
      .notNull()
      .references(() => kgEntity.id),
    scheme: text('scheme').notNull(),
    value: text('value').notNull(),
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    source: text('source').notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('kg_entity_alias_unique').on(
      table.scheme,
      table.value,
      table.entityId,
      table.validFrom
    ),
    index('kg_entity_alias_lookup_idx').on(table.scheme, table.value),
    index('kg_entity_alias_entity_idx').on(table.entityId),
  ]
)

/** A quoted span of a raw episode that supports a statement. */
export const kgEvidence = pgTable(
  'kg_evidence',
  {
    id: text('id').primaryKey(),
    episodeId: text('episode_id')
      .notNull()
      .references(() => graphEpisode.id),
    locator: text('locator'),
    spanStart: integer('span_start'),
    spanEnd: integer('span_end'),
    quote: text('quote'),
    quoteSha256: text('quote_sha256'),
    recordedAt: recordedAt(),
  },
  table => [index('kg_evidence_episode_idx').on(table.episodeId)]
)

export type KgDependentKind =
  | 'thesis'
  | 'assumption'
  | 'forecast'
  | 'decision_episode'
  | 'analysis'
  | 'assertion'

/** "This dependent relies on that statement": walked to cascade a retraction. */
export const kgDependency = pgTable(
  'kg_dependency',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    dependentKind: text('dependent_kind').notNull().$type<KgDependentKind>(),
    dependentId: text('dependent_id').notNull(),
    assertionKey: text('assertion_key').notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('kg_dependency_unique').on(
      table.dependentKind,
      table.dependentId,
      table.assertionKey
    ),
    index('kg_dependency_assertion_idx').on(table.assertionKey),
  ]
)

export const kgInvalidation = pgTable(
  'kg_invalidation',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    dependentKind: text('dependent_kind').notNull().$type<KgDependentKind>(),
    dependentId: text('dependent_id').notNull(),
    causeAssertionKey: text('cause_assertion_key').notNull(),
    causeVersion: integer('cause_version').notNull(),
    path: jsonb('path').$type<string[]>().notNull(),
    reason: text('reason').notNull(),
    invalidatedAt: timestamp('invalidated_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('kg_invalidation_unique').on(
      table.dependentKind,
      table.dependentId,
      table.causeAssertionKey,
      table.causeVersion
    ),
    index('kg_invalidation_dependent_idx').on(table.dependentKind, table.dependentId),
  ]
)

export const kgContradiction = pgTable(
  'kg_contradiction',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    leftKey: text('left_key').notNull(),
    rightKey: text('right_key').notNull(),
    subject: text('subject').notNull(),
    predicate: text('predicate').notNull(),
    rule: text('rule').notNull().$type<'functional_conflict' | 'measure_conflict'>(),
    detail: text('detail').notNull(),
    state: text('state').notNull().$type<'open' | 'resolved'>(),
    resolution: text('resolution'),
    detectedAt: timestamp('detected_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [index('kg_contradiction_pair_idx').on(table.leftKey, table.rightKey, table.recordedAt)]
)

export type KgMentionResolution = 'matched' | 'new' | 'ambiguous' | 'conflict'

/**
 * Resolution of an extracted mention to a canonical entity. `ambiguous` and
 * `conflict` are the quarantine: no statement is written about them until a
 * later resolution (new alias, owner review) matches them. Only state changes
 * are new rows (`mention_key` hashes the mention and its outcome).
 */
export const kgMention = pgTable(
  'kg_mention',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    mentionKey: text('mention_key').notNull(),
    episodeId: text('episode_id')
      .notNull()
      .references(() => graphEpisode.id),
    evidenceId: text('evidence_id'),
    mentionType: text('mention_type').notNull(),
    mentionName: text('mention_name').notNull(),
    identifiers: jsonb('identifiers').$type<Array<{ scheme: string; value: string }>>().notNull(),
    resolution: text('resolution').notNull().$type<KgMentionResolution>(),
    entityId: text('entity_id'),
    candidates: jsonb('candidates').$type<Array<{ entityId: string; score: number }>>().notNull(),
    reason: text('reason'),
    extractorVersion: text('extractor_version').notNull(),
    resolverVersion: text('resolver_version').notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('kg_mention_key_unique').on(table.mentionKey),
    index('kg_mention_episode_idx').on(table.episodeId),
    index('kg_mention_resolution_idx').on(table.resolution, table.recordedAt),
  ]
)

export type ExtractionTier = 'deterministic' | 'cheap' | 'medium' | 'frontier'

/**
 * Extraction cache: one output per (document hash, task, extractor version,
 * schema version, model). An identical document is never processed twice.
 */
export const extractionCache = pgTable(
  'extraction_cache',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    cacheKey: text('cache_key').notNull(),
    documentSha256: text('document_sha256').notNull(),
    task: text('task').notNull(),
    extractorVersion: text('extractor_version').notNull(),
    schemaVersion: text('schema_version').notNull(),
    modelId: text('model_id').notNull(),
    tier: text('tier').notNull().$type<ExtractionTier>(),
    output: jsonb('output').$type<unknown>().notNull(),
    status: text('status').notNull().$type<'ok' | 'invalid' | 'refused'>(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('extraction_cache_key_unique').on(table.cacheKey),
    index('extraction_cache_document_idx').on(table.documentSha256),
  ]
)

export const extractionCall = pgTable(
  'extraction_call',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    cacheKey: text('cache_key').notNull(),
    task: text('task').notNull(),
    tier: text('tier').notNull().$type<ExtractionTier>(),
    modelId: text('model_id').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    latencyMs: integer('latency_ms').notNull(),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6 }).notNull(),
    cacheHit: boolean('cache_hit').notNull(),
    outcome: text('outcome').notNull(),
    requestId: text('request_id'),
    recordedAt: recordedAt(),
  },
  table => [index('extraction_call_task_idx').on(table.task, table.recordedAt)]
)
