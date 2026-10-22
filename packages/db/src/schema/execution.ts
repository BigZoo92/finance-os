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
 * Automation foundations (docs/finance-os-intelligence/07 §9-12,
 * alphafabric/01_DESIGN.md AF-08). A CHECK constraint allows `simulation` and
 * `paper` only: no table here can describe a live order. Paper submission is
 * further gated in `@finance-os/broker` by an owner-signed authorization
 * (Ed25519, stored below), the kill switch and an approval bound to the
 * intent hash; a live environment would need a new migration and a new,
 * distinct written authorization.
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
    environment: text('environment')
      .notNull()
      .default('simulation')
      .$type<'simulation' | 'paper'>(),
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
    // Broker identifiers of a paper order (null in simulation).
    clientOrderId: text('client_order_id'),
    brokerOrderId: text('broker_order_id'),
    state: text('state').notNull().$type<IntentState>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    check('exec_intent_no_live', sql`${table.environment} in ('simulation', 'paper')`),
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
    // The executor's clock when the transition happened (paper journal); null for
    // simulation rows, whose instant is `recorded_at`.
    occurredAt: timestamp('occurred_at', { withTimezone: true }),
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

/**
 * Owner-signed paper-trading authorizations (Ed25519 over a canonical
 * document). Finance-OS never holds the private key; a row is only usable
 * after `@finance-os/broker` verified its signature against the configured
 * public key. Revocation is an event, never an edit.
 */
export const execPaperAuthorization = pgTable(
  'exec_paper_authorization',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    document: jsonb('document').$type<Record<string, unknown>>().notNull(),
    signature: text('signature').notNull(),
    digest: text('digest').notNull(),
    nonce: text('nonce').notNull(),
    accountId: text('account_id').notNull(),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull(),
    validTo: timestamp('valid_to', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('exec_paper_authorization_digest_unique').on(table.digest),
    uniqueIndex('exec_paper_authorization_nonce_unique').on(table.nonce),
  ]
)

export const execPaperAuthorizationEvent = pgTable(
  'exec_paper_authorization_event',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    nonce: text('nonce').notNull(),
    kind: text('kind').notNull().$type<'REVOKED'>(),
    reason: text('reason').notNull(),
    recordedAt: recordedAt(),
  },
  table => [index('exec_paper_authorization_event_nonce_idx').on(table.nonce)]
)

/**
 * Executions reported by the paper broker, one row per broker execution id
 * (an order can fill in several parts). Append-only; a duplicated callback or
 * reconciliation pass inserts nothing.
 */
export const execPaperFill = pgTable(
  'exec_paper_fill',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    intentId: text('intent_id')
      .notNull()
      .references(() => execIntent.id),
    executionId: text('execution_id').notNull(),
    quantity: numeric('quantity', { precision: 30, scale: 12 }).notNull(),
    price: numeric('price', { precision: 24, scale: 10 }).notNull(),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('exec_paper_fill_execution_unique').on(table.executionId),
    index('exec_paper_fill_intent_idx').on(table.intentId),
  ]
)

/** One authorization consumed once per intent hash. */
export const execPaperAuthorizationUse = pgTable(
  'exec_paper_authorization_use',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    nonce: text('nonce').notNull(),
    intentHash: text('intent_hash').notNull(),
    recordedAt: recordedAt(),
  },
  table => [uniqueIndex('exec_paper_authorization_use_unique').on(table.nonce, table.intentHash)]
)
