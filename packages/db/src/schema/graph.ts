import {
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

/**
 * Assertion journal of the temporal knowledge graph
 * (docs/finance-os-intelligence/04 §3). PostgreSQL is the source of truth;
 * the graph database is a rebuildable projection of these rows. Episodes and
 * assertions are append-only (trigger installed by migration 0042): a
 * retraction or a promotion is a new assertion version.
 */

const recordedAt = () => timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow()

export type GraphPartition = 'household' | 'world' | 'research'

export type EpistemicStatus =
  | 'AUTHORITATIVE_FACT'
  | 'VERIFIED_FACT'
  | 'REPORTED_CLAIM'
  | 'HYPOTHESIS'
  | 'RETRACTED'
  | 'OUTDATED'

export type GraphAssertionMethod =
  | 'registry'
  | 'ledger'
  | 'owner'
  | 'curated'
  | 'rule'
  | 'issuer_file'
  | 'parser'
  | 'llm_extraction'

export const graphEpisode = pgTable(
  'graph_episode',
  {
    id: text('id').primaryKey(),
    sourceKind: text('source_kind')
      .notNull()
      .$type<'register' | 'document' | 'news' | 'owner' | 'rule' | 'ledger' | 'curated'>(),
    sourceRef: text('source_ref').notNull(),
    title: text('title').notNull(),
    url: text('url'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull(),
    rawArtifactSha256: text('raw_artifact_sha256'),
    independenceGroup: text('independence_group').notNull(),
    reliability: jsonb('reliability').$type<{ source: string; grade?: string } | null>(),
    // Independence fingerprint (finance-engine `knowledge/independence.ts`): publisher, origins
    // and near-duplicate signatures, so syndicated copies are never counted as corroboration.
    independence: jsonb('independence').$type<Record<string, unknown> | null>(),
    partition: text('partition').notNull().$type<GraphPartition>(),
    recordedAt: recordedAt(),
  },
  table => [index('graph_episode_available_idx').on(table.availableAt)]
)

export const graphAssertion = pgTable(
  'graph_assertion',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    // Stable identity of the statement (subject, predicate, object); versions
    // record status changes such as promotion or retraction.
    assertionKey: text('assertion_key').notNull(),
    version: integer('version').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    predicate: text('predicate').notNull(),
    objectType: text('object_type').notNull(),
    objectId: text('object_id'),
    objectValue: jsonb('object_value').$type<unknown>(),
    properties: jsonb('properties').$type<Record<string, unknown> | null>(),
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    status: text('status').notNull().$type<EpistemicStatus>(),
    partition: text('partition').notNull().$type<GraphPartition>(),
    episodeId: text('episode_id')
      .notNull()
      .references(() => graphEpisode.id),
    method: text('method').notNull().$type<GraphAssertionMethod>(),
    confidence: numeric('confidence', { precision: 5, scale: 4 }),
    reviewBy: date('review_by'),
    supersedesId: integer('supersedes_id'),
    // When the statement became public (defaults to its episode's available_at).
    availableAt: timestamp('available_at', { withTimezone: true }),
    // Extractor that produced the statement and how its confidence was obtained.
    extractorVersion: text('extractor_version'),
    confidenceMethod: text('confidence_method'),
    evidenceId: text('evidence_id'),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('graph_assertion_key_version_unique').on(table.assertionKey, table.version),
    index('graph_assertion_subject_idx').on(table.subjectType, table.subjectId),
    index('graph_assertion_object_idx').on(table.objectType, table.objectId),
    index('graph_assertion_recorded_idx').on(table.recordedAt),
  ]
)

/** One build of the projection: what the graph contained, and its fingerprint. */
export const graphSnapshot = pgTable(
  'graph_snapshot',
  {
    id: text('id').primaryKey(),
    engine: text('engine').notNull(),
    recordedAsOf: timestamp('recorded_as_of', { withTimezone: true }).notNull(),
    ontologyVersion: text('ontology_version').notNull(),
    projectorVersion: text('projector_version').notNull(),
    nodeCount: integer('node_count').notNull(),
    edgeCount: integer('edge_count').notNull(),
    fingerprint: text('fingerprint').notNull(),
    location: text('location').notNull(),
    status: text('status').notNull().$type<'ready' | 'failed' | 'retired'>(),
    buildMs: integer('build_ms').notNull(),
    builtAt: timestamp('built_at', { withTimezone: true }).notNull(),
  },
  table => [index('graph_snapshot_built_idx').on(table.builtAt)]
)
