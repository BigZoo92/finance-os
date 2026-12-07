import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

/**
 * BigZoo-OS Maison (home) electricity storage. Owner data only; the demo path
 * never reads these tables. Exact units: energy in integer Wh, power in
 * integer W, prices in integer micro-euros. Days are Europe/Paris calendar
 * days; load-curve boundaries are UTC instants. The meter is identified by a
 * truncated SHA-256 of the PRM (`meter_key`), never by the PRM itself.
 */

/** One value per meter, source and local day; corrections bump `revision`. */
export const homeEnergyDailyReading = pgTable(
  'home_energy_daily_reading',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    meterKey: text('meter_key').notNull(),
    source: text('source').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    energyWh: integer('energy_wh').notNull(),
    revision: integer('revision').notNull().default(1),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    firstFetchedAt: timestamp('first_fetched_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    uniqueIndex('home_energy_daily_reading_unique').on(table.meterKey, table.source, table.day),
    index('home_energy_daily_reading_day_idx').on(table.day),
    check('home_energy_daily_reading_energy_nonneg', sql`${table.energyWh} >= 0`),
    check('home_energy_daily_reading_revision_pos', sql`${table.revision} >= 1`),
  ]
)

/** Superseded daily values, append-only: one row per replaced revision. */
export const homeEnergyDailyRevision = pgTable(
  'home_energy_daily_revision',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    meterKey: text('meter_key').notNull(),
    source: text('source').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    revision: integer('revision').notNull(),
    energyWh: integer('energy_wh').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    supersededAt: timestamp('superseded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    uniqueIndex('home_energy_daily_revision_unique').on(
      table.meterKey,
      table.source,
      table.day,
      table.revision
    ),
  ]
)

/** Load-curve intervals (average power), DST-safe through UTC boundaries. */
export const homeEnergyLoadCurveInterval = pgTable(
  'home_energy_load_curve_interval',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    meterKey: text('meter_key').notNull(),
    source: text('source').notNull(),
    intervalStart: timestamp('interval_start', { withTimezone: true }).notNull(),
    intervalEnd: timestamp('interval_end', { withTimezone: true }).notNull(),
    intervalMinutes: smallint('interval_minutes').notNull(),
    localDay: date('local_day', { mode: 'string' }).notNull(),
    averagePowerW: integer('average_power_w').notNull(),
    revision: integer('revision').notNull().default(1),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    uniqueIndex('home_energy_load_curve_interval_unique').on(
      table.meterKey,
      table.source,
      table.intervalStart
    ),
    index('home_energy_load_curve_interval_day_idx').on(table.meterKey, table.localDay),
    check(
      'home_energy_load_curve_interval_order',
      sql`${table.intervalEnd} > ${table.intervalStart}`
    ),
    check('home_energy_load_curve_interval_power_nonneg', sql`${table.averagePowerW} >= 0`),
  ]
)

export const homeEnergySyncRun = pgTable(
  'home_energy_sync_run',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    provider: text('provider').notNull(),
    trigger: text('trigger').notNull(),
    status: text('status').notNull(),
    requestId: text('request_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
    rangeStart: date('range_start', { mode: 'string' }),
    rangeEnd: date('range_end', { mode: 'string' }),
    requestCount: integer('request_count').notNull().default(0),
    daysInserted: integer('days_inserted').notNull().default(0),
    daysCorrected: integer('days_corrected').notNull().default(0),
    curveIntervalsUpserted: integer('curve_intervals_upserted').notNull().default(0),
    latestDay: date('latest_day', { mode: 'string' }),
    missingRecentDays: jsonb('missing_recent_days').$type<string[]>().notNull().default([]),
    errorCode: text('error_code'),
  },
  table => [
    index('home_energy_sync_run_provider_started_idx').on(table.provider, table.startedAt),
    check(
      'home_energy_sync_run_status',
      sql`${table.status} in ('succeeded', 'partial', 'failed', 'skipped')`
    ),
  ]
)

/** Current integration state per provider, written by the worker (and the owner refresh request). */
export const homeEnergyProviderState = pgTable('home_energy_provider_state', {
  provider: text('provider').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  configured: boolean('configured').notNull().default(false),
  loadCurveEnabled: boolean('load_curve_enabled').notNull().default(false),
  meterKey: text('meter_key'),
  consentExpiresAt: timestamp('consent_expires_at', { withTimezone: true }),
  backfillCompletedAt: timestamp('backfill_completed_at', { withTimezone: true }),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
  lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
  lastErrorCode: text('last_error_code'),
  lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
  latestDay: date('latest_day', { mode: 'string' }),
  manualRequestedAt: timestamp('manual_requested_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export type HomeTaxLineRow = {
  label: string
  kind: 'per_kwh' | 'per_month' | 'percent'
  value: number
}

/**
 * Owner-configured tariff versions. Rows are immutable: an edit inserts a new
 * version for the same `effective_from` and supersedes the previous one.
 */
export const homeTariffVersion = pgTable(
  'home_tariff_version',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
    version: integer('version').notNull().default(1),
    label: text('label').notNull(),
    option: text('option').notNull(),
    subscribedPowerKva: smallint('subscribed_power_kva').notNull(),
    subscriptionMicroEurPerMonth: bigint('subscription_micro_eur_per_month', {
      mode: 'number',
    }).notNull(),
    basePriceMicroEurPerKwh: integer('base_price_micro_eur_per_kwh'),
    peakPriceMicroEurPerKwh: integer('peak_price_micro_eur_per_kwh'),
    offPeakPriceMicroEurPerKwh: integer('off_peak_price_micro_eur_per_kwh'),
    offPeakWindows: jsonb('off_peak_windows')
      .$type<Array<{ start: string; end: string }>>()
      .notNull()
      .default([]),
    fallbackOffPeakShareBp: integer('fallback_off_peak_share_bp').notNull().default(0),
    taxes: jsonb('taxes').$type<HomeTaxLineRow[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
  },
  table => [
    uniqueIndex('home_tariff_version_unique').on(table.effectiveFrom, table.version),
    uniqueIndex('home_tariff_version_active_unique')
      .on(table.effectiveFrom)
      .where(sql`${table.supersededAt} is null`),
    check('home_tariff_version_option', sql`${table.option} in ('base', 'hphc')`),
  ]
)
