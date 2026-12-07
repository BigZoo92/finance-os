import { sql } from 'drizzle-orm'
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

/**
 * Point-in-time evidence ledger (docs/finance-os-intelligence/06 §1, 03 TDR-01).
 *
 * Every fact carries up to three clocks:
 * - world time (`occurred_at`, `observed_at`, `valid_from`/`valid_to`): when it is true;
 * - `available_at`: when the source made it available;
 * - `recorded_at`: when Finance-OS stored it.
 * A query "as known at K about time T" filters world time ≤ T and
 * `recorded_at` ≤ K (and `available_at` ≤ K). Fact tables are append-only:
 * a database trigger rejects UPDATE and DELETE (migration 0039); a correction
 * is a new row with a higher `version` that supersedes the previous one.
 */

export type LedgerWrapper =
  | 'PEA'
  | 'PEA_PME'
  | 'CTO'
  | 'CRYPTO'
  | 'LIVRET_A'
  | 'LDDS'
  | 'LEP'
  | 'ASSURANCE_VIE'
  | 'PER'
  | 'CURRENT'
  | 'SAVINGS_OTHER'
  | 'OTHER'

export type LedgerInstrumentKind =
  | 'equity'
  | 'etf'
  | 'fund'
  | 'bond'
  | 'crypto'
  | 'stablecoin'
  | 'cash'
  | 'euro_fund'
  | 'other'

export type LedgerAliasScheme =
  | 'ISIN'
  | 'FIGI'
  | 'COMPOSITE_FIGI'
  | 'SHARE_CLASS_FIGI'
  | 'LEI'
  | 'TICKER_MIC'
  | 'IBKR_CONID'
  | 'BINANCE_ASSET'
  | 'BINANCE_SYMBOL'
  | 'CAIP19'
  | 'PROVIDER_KEY'

export type LedgerTransactionKind =
  | 'BUY'
  | 'SELL'
  | 'DIVIDEND'
  | 'INTEREST'
  | 'FEE'
  | 'TAX'
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'CRYPTO_EXCHANGE'
  | 'BANK_INCOME'
  | 'BANK_EXPENSE'
  | 'CORPORATE_ACTION'
  | 'OTHER'

export type LedgerSource =
  | 'powens'
  | 'ibkr'
  | 'binance'
  | 'trade_republic_import'
  | 'manual'
  | 'ecb'
  | 'eodhd'
  | 'backfill_legacy'
  | (string & {})

const quantity = (name: string) => numeric(name, { precision: 30, scale: 12 })
const amount = (name: string) => numeric(name, { precision: 28, scale: 10 })
const price = (name: string) => numeric(name, { precision: 24, scale: 10 })
const recordedAt = () => timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow()

export const ingestRun = pgTable(
  'ingest_run',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    source: text('source').notNull().$type<LedgerSource>(),
    kind: text('kind').notNull(),
    requestId: text('request_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    status: text('status').notNull().$type<'running' | 'succeeded' | 'failed' | 'partial'>(),
    stats: jsonb('stats').$type<Record<string, number> | null>(),
    errorCode: text('error_code'),
  },
  table => [
    index('ingest_run_source_started_idx').on(table.source, table.startedAt),
    index('ingest_run_status_idx').on(table.status),
  ]
)

export const rawArtifact = pgTable(
  'raw_artifact',
  {
    sha256: text('sha256').primaryKey(),
    provider: text('provider').notNull(),
    kind: text('kind').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    storageUri: text('storage_uri').notNull(),
    retrievedAt: timestamp('retrieved_at', { withTimezone: true }).notNull(),
    ingestRunId: integer('ingest_run_id').references(() => ingestRun.id),
    // Never secrets: request parameters are stored without credentials.
    metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
    recordedAt: recordedAt(),
  },
  table => [
    index('raw_artifact_provider_kind_idx').on(table.provider, table.kind, table.retrievedAt),
  ]
)

export const ledgerAccount = pgTable(
  'ledger_account',
  {
    id: text('id').primaryKey(),
    wrapper: text('wrapper').notNull().$type<LedgerWrapper>(),
    displayName: text('display_name').notNull(),
    institution: text('institution'),
    venueId: text('venue_id'),
    country: text('country'),
    currency: text('currency').notNull(),
    openedAt: date('opened_at'),
    closedAt: date('closed_at'),
    source: text('source').notNull().$type<LedgerSource>(),
    sourceRef: text('source_ref'),
    ownerDeclared: boolean('owner_declared').notNull().default(false),
    metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    uniqueIndex('ledger_account_source_ref_unique')
      .on(table.source, table.sourceRef)
      .where(sql`${table.sourceRef} is not null`),
    index('ledger_account_wrapper_idx').on(table.wrapper),
  ]
)

export const ledgerInstrument = pgTable(
  'ledger_instrument',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull().$type<LedgerInstrumentKind>(),
    name: text('name').notNull(),
    currency: text('currency'),
    isin: text('isin'),
    issuerLei: text('issuer_lei'),
    country: text('country'),
    peaEligible: boolean('pea_eligible'),
    peaEligibilitySource: text('pea_eligibility_source'),
    metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    uniqueIndex('ledger_instrument_isin_unique')
      .on(table.isin)
      .where(sql`${table.isin} is not null`),
    index('ledger_instrument_kind_idx').on(table.kind),
  ]
)

export const ledgerInstrumentAlias = pgTable(
  'ledger_instrument_alias',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    instrumentId: text('instrument_id')
      .notNull()
      .references(() => ledgerInstrument.id),
    scheme: text('scheme').notNull().$type<LedgerAliasScheme>(),
    value: text('value').notNull(),
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    source: text('source').notNull().$type<LedgerSource>(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('ledger_instrument_alias_unique').on(
      table.scheme,
      table.value,
      table.instrumentId,
      table.validFrom
    ),
    index('ledger_instrument_alias_lookup_idx').on(table.scheme, table.value),
    index('ledger_instrument_alias_instrument_idx').on(table.instrumentId),
  ]
)

export const ledgerTransaction = pgTable(
  'ledger_transaction',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    sourceKey: text('source_key').notNull(),
    version: integer('version').notNull().default(1),
    supersedesId: integer('supersedes_id'),
    // SHA-256 of the canonical material fields: an unchanged re-delivery is a
    // no-op, a changed one becomes the next version.
    contentHash: text('content_hash').notNull(),
    accountId: text('account_id')
      .notNull()
      .references(() => ledgerAccount.id),
    instrumentId: text('instrument_id').references(() => ledgerInstrument.id),
    kind: text('kind').notNull().$type<LedgerTransactionKind>(),
    quantity: quantity('quantity'),
    unitPrice: price('unit_price'),
    grossAmount: amount('gross_amount'),
    fees: amount('fees'),
    taxes: amount('taxes'),
    currency: text('currency').notNull(),
    // Counter-asset of a crypto exchange (CRYPTO_EXCHANGE): what was received.
    counterInstrumentId: text('counter_instrument_id').references(() => ledgerInstrument.id),
    counterQuantity: quantity('counter_quantity'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    label: text('label'),
    category: text('category'),
    source: text('source').notNull().$type<LedgerSource>(),
    externalId: text('external_id'),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
    rawArtifactSha256: text('raw_artifact_sha256').references(() => rawArtifact.sha256),
    ingestRunId: integer('ingest_run_id').references(() => ingestRun.id),
    isVoid: boolean('is_void').notNull().default(false),
  },
  table => [
    uniqueIndex('ledger_transaction_source_key_version_unique').on(table.sourceKey, table.version),
    index('ledger_transaction_account_occurred_idx').on(table.accountId, table.occurredAt),
    index('ledger_transaction_instrument_occurred_idx').on(table.instrumentId, table.occurredAt),
    index('ledger_transaction_recorded_idx').on(table.recordedAt),
  ]
)

export const ledgerHoldingSnapshot = pgTable(
  'ledger_holding_snapshot',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    accountId: text('account_id')
      .notNull()
      .references(() => ledgerAccount.id),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    source: text('source').notNull().$type<LedgerSource>(),
    // A complete snapshot lists every holding of the account at observed_at:
    // an instrument absent from it is not held (no ghost positions).
    isComplete: boolean('is_complete').notNull(),
    includesCash: boolean('includes_cash').notNull().default(false),
    lineCount: integer('line_count').notNull(),
    contentHash: text('content_hash').notNull(),
    recordedAt: recordedAt(),
    rawArtifactSha256: text('raw_artifact_sha256').references(() => rawArtifact.sha256),
    ingestRunId: integer('ingest_run_id').references(() => ingestRun.id),
  },
  table => [
    uniqueIndex('ledger_holding_snapshot_unique').on(
      table.accountId,
      table.source,
      table.observedAt,
      table.contentHash
    ),
    index('ledger_holding_snapshot_account_observed_idx').on(table.accountId, table.observedAt),
  ]
)

export const ledgerHoldingLine = pgTable(
  'ledger_holding_line',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    snapshotId: integer('snapshot_id')
      .notNull()
      .references(() => ledgerHoldingSnapshot.id),
    instrumentId: text('instrument_id')
      .notNull()
      .references(() => ledgerInstrument.id),
    quantity: quantity('quantity').notNull(),
    costBasis: amount('cost_basis'),
    costBasisCurrency: text('cost_basis_currency'),
    marketValue: amount('market_value'),
    marketValueCurrency: text('market_value_currency'),
    unitPrice: price('unit_price'),
    unitPriceCurrency: text('unit_price_currency'),
  },
  table => [
    uniqueIndex('ledger_holding_line_unique').on(table.snapshotId, table.instrumentId),
    index('ledger_holding_line_instrument_idx').on(table.instrumentId),
  ]
)

export const ledgerPrice = pgTable(
  'ledger_price',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    instrumentId: text('instrument_id')
      .notNull()
      .references(() => ledgerInstrument.id),
    priceType: text('price_type').notNull().$type<'CLOSE_RAW' | 'NAV' | 'QUOTE' | 'STATEMENT'>(),
    priceAt: timestamp('price_at', { withTimezone: true }).notNull(),
    value: price('value').notNull(),
    currency: text('currency').notNull(),
    source: text('source').notNull().$type<LedgerSource>(),
    version: integer('version').notNull().default(1),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
    rawArtifactSha256: text('raw_artifact_sha256').references(() => rawArtifact.sha256),
  },
  table => [
    uniqueIndex('ledger_price_unique').on(
      table.instrumentId,
      table.priceType,
      table.priceAt,
      table.source,
      table.version
    ),
    index('ledger_price_instrument_at_idx').on(table.instrumentId, table.priceAt),
  ]
)

export const ledgerCorporateAction = pgTable(
  'ledger_corporate_action',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    instrumentId: text('instrument_id')
      .notNull()
      .references(() => ledgerInstrument.id),
    kind: text('kind')
      .notNull()
      .$type<
        | 'SPLIT'
        | 'REVERSE_SPLIT'
        | 'CASH_DIVIDEND'
        | 'MERGER'
        | 'SYMBOL_CHANGE'
        | 'SPINOFF'
        | 'DELISTING'
      >(),
    exDate: date('ex_date').notNull(),
    ratio: numeric('ratio', { precision: 24, scale: 12 }),
    cashAmount: amount('cash_amount'),
    currency: text('currency'),
    newInstrumentId: text('new_instrument_id').references(() => ledgerInstrument.id),
    source: text('source').notNull().$type<LedgerSource>(),
    sourceKey: text('source_key').notNull(),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('ledger_corporate_action_source_key_unique').on(table.sourceKey),
    index('ledger_corporate_action_instrument_idx').on(table.instrumentId, table.exDate),
  ]
)

export const ledgerFxRate = pgTable(
  'ledger_fx_rate',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    baseCurrency: text('base_currency').notNull(),
    quoteCurrency: text('quote_currency').notNull(),
    // Units of quote currency per one unit of base currency.
    rate: numeric('rate', { precision: 24, scale: 12 }).notNull(),
    rateDate: date('rate_date').notNull(),
    source: text('source').notNull().$type<LedgerSource>(),
    version: integer('version').notNull().default(1),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('ledger_fx_rate_unique').on(
      table.baseCurrency,
      table.quoteCurrency,
      table.rateDate,
      table.source,
      table.version
    ),
    index('ledger_fx_rate_lookup_idx').on(table.baseCurrency, table.quoteCurrency, table.rateDate),
  ]
)

export type InstrumentAssetClass =
  | 'equity'
  | 'bond'
  | 'money_market'
  | 'euro_fund'
  | 'cash'
  | 'crypto'
  | 'stablecoin'
  | 'real_estate'
  | 'other'

// Declared classification of an instrument (asset class, broad index, PEA
// eligibility). Append-only and point in time: a decision reads the
// declaration in force at its knowledge watermark; the owner's word overrides
// provider metadata.
export const ledgerInstrumentClassification = pgTable(
  'ledger_instrument_classification',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    instrumentId: text('instrument_id')
      .notNull()
      .references(() => ledgerInstrument.id),
    assetClass: text('asset_class').notNull().$type<InstrumentAssetClass>(),
    isBroadIndex: boolean('is_broad_index'),
    peaEligible: boolean('pea_eligible'),
    source: text('source').notNull().$type<'owner' | 'provider' | 'seed'>(),
    note: text('note'),
    validFrom: date('valid_from').notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    index('ledger_instrument_classification_lookup_idx').on(table.instrumentId, table.recordedAt),
  ]
)
