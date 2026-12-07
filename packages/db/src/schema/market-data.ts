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
import { ingestRun, ledgerInstrument, rawArtifact } from './ledger'

/**
 * Market data plane of the world model (docs/finance-os-intelligence/
 * alphafabric/01_DESIGN.md AF-02, AF-03). Same clocks as the ledger: world
 * time (`session`, `period`, `as_of`), `available_at` (public) and
 * `recorded_at` (stored by Finance-OS). Facts are append-only (trigger from
 * migration 0047): a price correction is a higher `version`, a macro revision
 * is another observation of the same period with a later `available_at`.
 * FX reuses `ledger_fx_rate` and corporate actions reuse
 * `ledger_corporate_action`.
 */

const recordedAt = () => timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow()
const marketPrice = (name: string) => numeric(name, { precision: 24, scale: 10 })

export type MarketCalendarCode =
  | 'XPAR'
  | 'XAMS'
  | 'XETR'
  | 'XLON'
  | 'XMIL'
  | 'XSWX'
  | 'XNYS'
  | 'XNAS'
  | 'XTKS'
  | 'CRYPTO'

export type MarketInstrumentKindCode = 'etf' | 'index' | 'equity' | 'fund' | 'crypto'

/** Same values as the finance engine's `AssetClass`. */
export type MarketAssetClassCode =
  | 'equity'
  | 'bond'
  | 'money_market'
  | 'euro_fund'
  | 'cash'
  | 'crypto'
  | 'stablecoin'
  | 'real_estate'
  | 'other'
  | 'unclassified'

/** Market description of a ledger instrument (reference data, not a fact). */
export const marketInstrumentProfile = pgTable('market_instrument_profile', {
  instrumentId: text('instrument_id')
    .primaryKey()
    .references(() => ledgerInstrument.id),
  marketKind: text('market_kind').notNull().$type<MarketInstrumentKindCode>(),
  assetClass: text('asset_class').notNull().$type<MarketAssetClassCode>(),
  calendar: text('calendar').notNull().$type<MarketCalendarCode>(),
  distribution: text('distribution')
    .notNull()
    .$type<'accumulating' | 'distributing' | 'none' | 'unknown'>(),
  isBroadIndex: boolean('is_broad_index').notNull().default(false),
  tradable: boolean('tradable').notNull(),
  listedFrom: date('listed_from'),
  // Provider symbols, e.g. { yahoo_chart: 'CW8.PA', binance_public: 'BTCEUR' }.
  providerSymbols: jsonb('provider_symbols').$type<Record<string, string>>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const marketBarDaily = pgTable(
  'market_bar_daily',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    instrumentId: text('instrument_id')
      .notNull()
      .references(() => ledgerInstrument.id),
    session: date('session').notNull(),
    open: marketPrice('open'),
    high: marketPrice('high'),
    low: marketPrice('low'),
    close: marketPrice('close').notNull(),
    volume: numeric('volume', { precision: 30, scale: 4 }),
    currency: text('currency').notNull(),
    priceBasis: text('price_basis').notNull().$type<'raw' | 'split_adjusted'>(),
    source: text('source').notNull(),
    version: integer('version').notNull().default(1),
    // SHA-256 of the canonical material fields: an identical re-delivery is a
    // no-op, a different one becomes the next version.
    contentHash: text('content_hash').notNull(),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
    rawArtifactSha256: text('raw_artifact_sha256').references(() => rawArtifact.sha256),
    ingestRunId: integer('ingest_run_id').references(() => ingestRun.id),
  },
  table => [
    uniqueIndex('market_bar_daily_unique').on(
      table.instrumentId,
      table.session,
      table.source,
      table.version
    ),
    index('market_bar_daily_instrument_session_idx').on(table.instrumentId, table.session),
    index('market_bar_daily_recorded_idx').on(table.recordedAt),
  ]
)

/** A dated numeric series (rate, yield, macro statistic, spread, implied volatility). */
export const marketSeries = pgTable('market_series', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  unit: text('unit').notNull(),
  frequency: text('frequency').notNull().$type<'daily' | 'weekly' | 'monthly' | 'quarterly'>(),
  source: text('source').notNull(),
  sourceRef: text('source_ref').notNull(),
  // How `available_at` is derived, with its documentary source.
  publicationRule: jsonb('publication_rule').$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const marketSeriesObservation = pgTable(
  'market_series_observation',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    seriesId: text('series_id')
      .notNull()
      .references(() => marketSeries.id),
    period: date('period').notNull(),
    value: numeric('value', { precision: 24, scale: 10 }).notNull(),
    vintageQuality: text('vintage_quality')
      .notNull()
      .$type<'true_vintage' | 'assumed_lag' | 'first_seen'>(),
    source: text('source').notNull(),
    contentHash: text('content_hash').notNull(),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
    rawArtifactSha256: text('raw_artifact_sha256').references(() => rawArtifact.sha256),
    ingestRunId: integer('ingest_run_id').references(() => ingestRun.id),
  },
  table => [
    uniqueIndex('market_series_observation_unique').on(
      table.seriesId,
      table.period,
      table.source,
      table.contentHash
    ),
    index('market_series_observation_lookup_idx').on(table.seriesId, table.period),
  ]
)

/** Look-through holdings of a fund at a date, as published by its issuer. */
export const marketFundComposition = pgTable(
  'market_fund_composition',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    fundInstrumentId: text('fund_instrument_id')
      .notNull()
      .references(() => ledgerInstrument.id),
    asOf: date('as_of').notNull(),
    holdings: jsonb('holdings')
      .$type<Array<{ entityId: string; weight: number; name?: string }>>()
      .notNull(),
    holdingCount: integer('holding_count').notNull(),
    source: text('source').notNull(),
    contentHash: text('content_hash').notNull(),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
    rawArtifactSha256: text('raw_artifact_sha256').references(() => rawArtifact.sha256),
  },
  table => [
    uniqueIndex('market_fund_composition_unique').on(
      table.fundInstrumentId,
      table.asOf,
      table.source,
      table.contentHash
    ),
    index('market_fund_composition_lookup_idx').on(table.fundInstrumentId, table.asOf),
  ]
)

/**
 * Daily call ledger of a metered market-data provider (EODHD's free plan
 * allows 20 calls a day). Every caller reserves its calls here BEFORE sending
 * them, in one conditional upsert, so the history fetch, the dashboard quote
 * refresh and the trading lab share one hard cap. A call that fails still
 * counts: the provider bills it.
 */
export const providerCallBudget = pgTable(
  'provider_call_budget',
  {
    provider: text('provider').notNull(),
    /** UTC day the provider counts calls on. */
    day: date('day').notNull(),
    calls: integer('calls').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [uniqueIndex('provider_call_budget_provider_day_unique').on(table.provider, table.day)]
)
