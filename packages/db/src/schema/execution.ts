import { sql } from 'drizzle-orm'
import {
  check,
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
 * Automation foundations, SIMULATION ONLY (docs/finance-os-intelligence/07 §9-12).
 * No table here can describe a paper or live order: a CHECK constraint pins
 * `environment` to 'simulation', so connecting a broker requires a deliberate
 * migration and the owner's separate written authorization.
 */

const recordedAt = () => timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow()

export type IntentState =
  | 'PROPOSED'
  | 'RISK_REJECTED'
  | 'AWAITING_APPROVAL'
  | 'EXPIRED'
  | 'APPROVED'
  | 'SUBMITTING'
  | 'SUBMITTED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'UNKNOWN'

export const execIntent = pgTable(
  'exec_intent',
  {
    id: text('id').primaryKey(),
    environment: text('environment').notNull().default('simulation').$type<'simulation'>(),
    recommendationId: text('recommendation_id'),
    episodeId: text('episode_id'),
    venueId: text('venue_id').notNull(),
    accountId: text('account_id').notNull(),
    instrumentId: text('instrument_id').notNull(),
    side: text('side').notNull().$type<'BUY' | 'SELL'>(),
    quantity: numeric('quantity', { precision: 30, scale: 12 }).notNull(),
    limitPrice: numeric('limit_price', { precision: 24, scale: 10 }).notNull(),
    currency: text('currency').notNull(),
    notionalEur: numeric('notional_eur', { precision: 28, scale: 10 }).notNull(),
    timeInForce: text('time_in_force').notNull().$type<'DAY' | 'GTC'>(),
    canonicalHash: text('canonical_hash').notNull(),
    state: text('state').notNull().$type<IntentState>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    check('exec_intent_simulation_only', sql`${table.environment} = 'simulation'`),
    uniqueIndex('exec_intent_canonical_hash_unique').on(table.canonicalHash),
    index('exec_intent_state_idx').on(table.state),
  ]
)

export const execIntentEvent = pgTable(
  'exec_intent_event',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    intentId: text('intent_id')
      .notNull()
      .references(() => execIntent.id),
    fromState: text('from_state').$type<IntentState | null>(),
    toState: text('to_state').notNull().$type<IntentState>(),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull(),
    recordedAt: recordedAt(),
  },
  table => [index('exec_intent_event_intent_idx').on(table.intentId)]
)

export const execApproval = pgTable(
  'exec_approval',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    intentId: text('intent_id')
      .notNull()
      .references(() => execIntent.id),
    // The challenge binds the approval to the canonical hash of the order.
    challengeHash: text('challenge_hash').notNull(),
    method: text('method').notNull().$type<'admin_session' | 'passkey'>(),
    approvedAt: timestamp('approved_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [uniqueIndex('exec_approval_intent_unique').on(table.intentId)]
)

export const execKillSwitchEvent = pgTable('exec_kill_switch_event', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  state: text('state').notNull().$type<'ARMED' | 'TRIPPED' | 'RECOVERY'>(),
  reason: text('reason').notNull(),
  actor: text('actor').notNull().$type<'owner' | 'circuit_breaker' | 'system'>(),
  recordedAt: recordedAt(),
})

export const execSimFill = pgTable(
  'exec_sim_fill',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    intentId: text('intent_id')
      .notNull()
      .references(() => execIntent.id),
    filledAt: timestamp('filled_at', { withTimezone: true }).notNull(),
    quantity: numeric('quantity', { precision: 30, scale: 12 }).notNull(),
    price: numeric('price', { precision: 24, scale: 10 }).notNull(),
    fees: numeric('fees', { precision: 28, scale: 10 }).notNull(),
    recordedAt: recordedAt(),
  },
  // One simulated fill per intent: a retried or concurrent execution cannot fill twice.
  table => [uniqueIndex('exec_sim_fill_intent_unique').on(table.intentId)]
)
