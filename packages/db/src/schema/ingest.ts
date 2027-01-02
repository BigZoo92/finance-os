import { sql } from 'drizzle-orm'
import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core'

/**
 * Raw ingestion tables owned by the Go collector (`apps/collector`), contract
 * `docs/bigzoo-os/contract.md` §6 and `contracts/ingest-raw-document.schema.json`.
 * The collector writes documents and cursors; the rift and chess normalizers read
 * documents and set `processed_at`; the rift and chess owner routes write targets.
 */
export type IngestProvider = 'chesscom' | 'riot' | 'ddragon' | 'enedis'

/**
 * One fetched provider document, idempotent on `(provider, resource_key,
 * content_sha256)`: a changed document is a new row, an unchanged one is not.
 * `payload` is minimized (no secret, no token; other Riot players pseudonymized).
 * `id` is a bigserial: serialize it as a string in DTOs (contract §7).
 */
export const ingestRawDocument = pgTable(
  'ingest_raw_document',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    provider: text('provider').notNull().$type<IngestProvider>(),
    resourceKey: text('resource_key').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    httpStatus: integer('http_status').notNull(),
    etag: text('etag'),
    lastModified: text('last_modified'),
    contentSha256: text('content_sha256').notNull(),
    payload: jsonb('payload').$type<unknown>().notNull(),
    schemaVersion: integer('schema_version').notNull().default(1),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  table => [
    unique('ingest_raw_document_provider_resource_sha_uq').on(
      table.provider,
      table.resourceKey,
      table.contentSha256
    ),
    // Normalizer work queue: unprocessed rows of one provider in arrival order.
    index('ingest_raw_document_unprocessed_idx')
      .on(table.provider, table.id)
      .where(sql`${table.processedAt} is null`),
  ]
)

/**
 * Collector state per provider and scope: `res:<resource_key>` (ETag,
 * Last-Modified, freshness), `target:<target_key>` (backfill progress, resolved
 * PUUID), `versions` (Data Dragon) and `run:last` (last run report, read by ops).
 */
export const ingestCursor = pgTable(
  'ingest_cursor',
  {
    provider: text('provider').notNull().$type<IngestProvider>(),
    scopeKey: text('scope_key').notNull(),
    cursor: jsonb('cursor').$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  table => [primaryKey({ columns: [table.provider, table.scopeKey] })]
)

/**
 * Collection targets (`contracts/ingest-target.schema.json`). Public identifiers
 * only; disabled by default.
 */
export const ingestTarget = pgTable(
  'ingest_target',
  {
    provider: text('provider').notNull().$type<'chesscom' | 'riot'>(),
    targetKey: text('target_key').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull(),
    enabled: boolean('enabled').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  table => [primaryKey({ columns: [table.provider, table.targetKey] })]
)
