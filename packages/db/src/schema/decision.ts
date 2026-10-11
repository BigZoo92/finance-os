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
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { ledgerAccount, ledgerInstrument, rawArtifact } from './ledger'

/**
 * Decision layer (docs/finance-os-intelligence/05 and 06): dated rules,
 * regulatory register snapshots, venues, state changes, household profile and
 * policy versions, immutable decision episodes with their recommendations and
 * the owner's responses, Flash events, the notification outbox and the
 * durable job queue. Append-only tables are guarded by the trigger of
 * migration 0039 (installed by migration 0040).
 */

const recordedAt = () => timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow()
const amount = (name: string) => numeric(name, { precision: 28, scale: 10 })

// ---------------------------------------------------------------------------
// Rules, registers, venues, state changes
// ---------------------------------------------------------------------------

export type RuleDomain = 'tax' | 'eligibility' | 'authorization' | 'cap' | 'rate' | 'calendar'
export type RuleStatus = 'active' | 'proposed' | 'superseded' | 'withdrawn'

export const regRule = pgTable(
  'reg_rule',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    ruleKey: text('rule_key').notNull(),
    version: integer('version').notNull(),
    jurisdiction: text('jurisdiction').notNull(),
    domain: text('domain').notNull().$type<RuleDomain>(),
    value: jsonb('value').$type<unknown>().notNull(),
    applicability: jsonb('applicability').$type<Record<string, unknown> | null>(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    timeAxis: text('time_axis').notNull(),
    adoptedAt: date('adopted_at'),
    effectiveAt: date('effective_at'),
    // A proposed rule (bill in discussion) carries its adoption stage and an
    // owner-approved probability; the engine evaluates deadlines under it.
    status: text('status').notNull().$type<RuleStatus>(),
    stage: text('stage').$type<'deposited' | 'committee' | 'voted' | 'promulgated' | null>(),
    probability: numeric('probability', { precision: 5, scale: 4 }),
    sourceUrl: text('source_url').notNull(),
    verbatimQuote: text('verbatim_quote'),
    publishedAt: date('published_at'),
    retrievedAt: timestamp('retrieved_at', { withTimezone: true }).notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull(),
    ttlDays: integer('ttl_days').notNull(),
    approvedBy: text('approved_by').notNull().$type<'seed' | 'owner' | 'llm_proposed'>(),
    contentHash: text('content_hash').notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('reg_rule_key_version_unique').on(table.ruleKey, table.version),
    index('reg_rule_key_valid_idx').on(table.ruleKey, table.validFrom),
  ]
)

// A later check of an unchanged rule against its source. Append-only: staleness
// uses the latest verification known at the decision's watermark, so a
// re-verified rule stops being stale without inventing a new version.
export const regRuleVerification = pgTable(
  'reg_rule_verification',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    ruleKey: text('rule_key').notNull(),
    version: integer('version').notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull(),
    sourceUrl: text('source_url').notNull(),
    verifiedBy: text('verified_by').notNull().$type<'seed' | 'owner' | 'job'>(),
    recordedAt: recordedAt(),
  },
  table => [index('reg_rule_verification_rule_idx').on(table.ruleKey, table.version)]
)

export type RegisterName =
  | 'esma_casp_interim'
  | 'esma_emt'
  | 'esma_art'
  | 'amf_psan_struck_off'
  | 'amf_casp_whitelist'

export const regRegisterSnapshot = pgTable(
  'reg_register_snapshot',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    register: text('register').notNull().$type<RegisterName>(),
    sourceUrl: text('source_url').notNull(),
    retrievedAt: timestamp('retrieved_at', { withTimezone: true }).notNull(),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    contentHash: text('content_hash').notNull(),
    entryCount: integer('entry_count').notNull(),
    parseErrors: jsonb('parse_errors').$type<string[] | null>(),
    rawArtifactSha256: text('raw_artifact_sha256').references(() => rawArtifact.sha256),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('reg_register_snapshot_content_unique').on(table.register, table.contentHash),
    index('reg_register_snapshot_register_retrieved_idx').on(table.register, table.retrievedAt),
  ]
)

export const regRegisterEntry = pgTable(
  'reg_register_entry',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    snapshotId: integer('snapshot_id')
      .notNull()
      .references(() => regRegisterSnapshot.id),
    entityName: text('entity_name').notNull(),
    entityNameNormalized: text('entity_name_normalized').notNull(),
    lei: text('lei'),
    nationalId: text('national_id'),
    country: text('country'),
    status: text('status'),
    services: jsonb('services').$type<string[] | null>(),
    tokenName: text('token_name'),
    tokenSymbol: text('token_symbol'),
    raw: jsonb('raw').$type<Record<string, unknown>>().notNull(),
  },
  table => [
    index('reg_register_entry_snapshot_idx').on(table.snapshotId),
    index('reg_register_entry_name_idx').on(table.entityNameNormalized),
    index('reg_register_entry_lei_idx').on(table.lei),
    index('reg_register_entry_token_idx').on(table.tokenSymbol),
  ]
)

/** Every retrieval attempt, so freshness is known even when content is unchanged. */
export const regRegisterCheck = pgTable(
  'reg_register_check',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    register: text('register').notNull().$type<RegisterName>(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
    status: text('status').notNull().$type<'ok' | 'failed'>(),
    snapshotId: integer('snapshot_id').references(() => regRegisterSnapshot.id),
    errorCode: text('error_code'),
    recordedAt: recordedAt(),
  },
  table => [index('reg_register_check_register_idx').on(table.register, table.checkedAt)]
)

export type VenueKind = 'broker' | 'crypto_platform' | 'bank' | 'insurer'

export const venue = pgTable('venue', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').notNull().$type<VenueKind>(),
  country: text('country'),
  lei: text('lei'),
  // How to recognise the venue in register snapshots (names, LEI, national ids).
  registerMatchers: jsonb('register_matchers')
    .$type<
      Array<{ register: RegisterName; nameIncludes?: string; lei?: string; nationalId?: string }>
    >()
    .notNull(),
  // Platforms that must be checked against a register before any crypto advice.
  requiresCryptoAuthorization: boolean('requires_crypto_authorization').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export type StateChangeKind =
  | 'VENUE_AUTHORIZATION_CHANGED'
  | 'STABLECOIN_STATUS_CHANGED'
  | 'PEA_ELIGIBILITY_CHANGED'
  | 'RULE_CHANGED'
  | 'RULE_EXPIRED'
  | 'DEADLINE_APPROACHING'
  | 'REGISTER_STALE'

export const stateChangeEvent = pgTable(
  'state_change_event',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    kind: text('kind').notNull().$type<StateChangeKind>(),
    subjectType: text('subject_type')
      .notNull()
      .$type<'venue' | 'token' | 'instrument' | 'rule' | 'deadline' | 'register'>(),
    subjectId: text('subject_id').notNull(),
    before: jsonb('before').$type<Record<string, unknown> | null>(),
    after: jsonb('after').$type<Record<string, unknown>>().notNull(),
    detectedAt: timestamp('detected_at', { withTimezone: true }).notNull(),
    sourceRef: text('source_ref').notNull(),
    detector: text('detector').notNull().$type<'sql' | 'graph'>(),
    affected: jsonb('affected')
      .$type<{ accountIds: string[]; instrumentIds: string[] }>()
      .notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    status: text('status').notNull().$type<'open' | 'acknowledged' | 'resolved'>().default('open'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  table => [
    uniqueIndex('state_change_event_dedupe_unique').on(table.dedupeKey),
    index('state_change_event_status_idx').on(table.status, table.detectedAt),
  ]
)

// ---------------------------------------------------------------------------
// Household profile and policy (versioned, append-only)
// ---------------------------------------------------------------------------

export const householdProfileVersion = pgTable(
  'household_profile_version',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    effectiveFrom: date('effective_from').notNull(),
    // Unknown values stay NULL: the engine abstains on what depends on them.
    essentialMonthlySpend: amount('essential_monthly_spend'),
    monthlyNetIncome: amount('monthly_net_income'),
    incomeStability: text('income_stability').$type<'stable' | 'variable' | 'irregular'>(),
    bufferMonthsOverride: numeric('buffer_months_override', { precision: 5, scale: 2 }),
    riskTolerance: text('risk_tolerance').$type<'low' | 'medium' | 'high'>(),
    maxDrawdownTolerance: numeric('max_drawdown_tolerance', { precision: 6, scale: 4 }),
    marginalTaxRate: numeric('marginal_tax_rate', { precision: 6, scale: 4 }),
    taxParts: numeric('tax_parts', { precision: 4, scale: 2 }),
    lepEligible: boolean('lep_eligible'),
    notes: text('notes'),
    declaredBy: text('declared_by').notNull().$type<'owner' | 'seed'>(),
    recordedAt: recordedAt(),
  },
  table => [index('household_profile_version_effective_idx').on(table.effectiveFrom)]
)

export type PolicyDefinition = {
  /** Target weights of the core, by asset class, summing to 1 across the invested core. */
  coreTargets: Record<string, number>
  /** Tolerance band (absolute weight) around each core target. */
  bands: Record<string, number>
  /** Maximum weight of any single line outside broad index funds. */
  singleLineCap: number
  /** Tolerated excess above singleLineCap before a REDUCE (band edge). */
  singleLineBand: number
  /** Crypto risk budget as a share of financial wealth. */
  cryptoCap: number
  /** Satellite capital cap as a share of financial wealth (0 disables it). */
  satelliteCap: number
  /** Minimum net certainty-equivalent gain (EUR per year) for any action. */
  minActionGainEur: number
}

export const policyVersion = pgTable(
  'policy_version',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    effectiveFrom: date('effective_from').notNull(),
    definition: jsonb('definition').$type<PolicyDefinition>().notNull(),
    rationale: text('rationale').notNull(),
    approvedBy: text('approved_by').notNull().$type<'owner' | 'seed'>(),
    recordedAt: recordedAt(),
  },
  table => [index('policy_version_effective_idx').on(table.effectiveFrom)]
)

// ---------------------------------------------------------------------------
// Decision episodes, recommendations, owner responses
// ---------------------------------------------------------------------------

export type DecisionAction =
  | 'CONTRIBUTE'
  | 'BUY'
  | 'ADD'
  | 'HOLD'
  | 'WAIT'
  | 'REDUCE'
  | 'SELL'
  | 'REBALANCE'
  | 'DE_RISK'
  | 'RAISE_CASH'
  | 'PARK'
  | 'MOVE'
  | 'HARVEST'
  | 'ABSTAIN'
  | 'REVIEW'
  | 'CANCEL'

export const decisionEpisode = pgTable(
  'decision_episode',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull().$type<'cycle' | 'flash' | 'replay'>(),
    trigger: jsonb('trigger').$type<Record<string, unknown>>().notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull(),
    knowledgeWatermark: timestamp('knowledge_watermark', { withTimezone: true }).notNull(),
    engineVersion: text('engine_version').notNull(),
    codeCommit: text('code_commit'),
    policyVersionId: integer('policy_version_id').references(() => policyVersion.id),
    householdProfileVersionId: integer('household_profile_version_id').references(
      () => householdProfileVersion.id
    ),
    rules: jsonb('rules').$type<Array<{ ruleKey: string; version: number }>>().notNull(),
    graphSnapshotId: text('graph_snapshot_id'),
    inputs: jsonb('inputs').$type<Record<string, unknown>>().notNull(),
    candidates: jsonb('candidates').$type<unknown[]>().notNull(),
    decision: jsonb('decision').$type<Record<string, unknown>>().notNull(),
    riskGate: jsonb('risk_gate').$type<Record<string, unknown>>().notNull(),
    graphResults: jsonb('graph_results').$type<Record<string, unknown> | null>(),
    dataQuality: jsonb('data_quality').$type<Record<string, unknown>>().notNull(),
    prevHash: text('prev_hash'),
    hash: text('hash').notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('decision_episode_hash_unique').on(table.hash),
    // A chain cannot fork: two episodes never point to the same predecessor.
    unique('decision_episode_prev_hash_unique').on(table.prevHash).nullsNotDistinct(),
    index('decision_episode_decided_idx').on(table.decidedAt),
    index('decision_episode_kind_idx').on(table.kind, table.decidedAt),
  ]
)

export const decisionRecommendation = pgTable(
  'decision_recommendation',
  {
    id: text('id').primaryKey(),
    episodeId: text('episode_id')
      .notNull()
      .references(() => decisionEpisode.id),
    book: text('book').notNull().$type<'core' | 'satellite'>(),
    action: text('action').notNull().$type<DecisionAction>(),
    wrapper: text('wrapper'),
    accountId: text('account_id').references(() => ledgerAccount.id),
    instrumentId: text('instrument_id').references(() => ledgerInstrument.id),
    amountEur: amount('amount_eur'),
    priority: integer('priority').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    reviewAt: date('review_at'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    recordedAt: recordedAt(),
  },
  table => [
    index('decision_recommendation_episode_idx').on(table.episodeId),
    index('decision_recommendation_account_idx').on(table.accountId),
  ]
)

/** Narration written after the episode (LLM or template), with its number check. */
export const decisionNarrative = pgTable(
  'decision_narrative',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    episodeId: text('episode_id')
      .notNull()
      .references(() => decisionEpisode.id),
    locale: text('locale').notNull(),
    text: text('text').notNull(),
    producer: text('producer').notNull().$type<'template' | 'llm'>(),
    model: text('model'),
    promptHash: text('prompt_hash'),
    numbersVerified: boolean('numbers_verified').notNull(),
    recordedAt: recordedAt(),
  },
  table => [index('decision_narrative_episode_idx').on(table.episodeId)]
)

export type OwnerResponseKind = 'executed' | 'not_followed' | 'modified' | 'acknowledged'

export const ownerResponse = pgTable(
  'owner_response',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    recommendationId: text('recommendation_id')
      .notNull()
      .references(() => decisionRecommendation.id),
    response: text('response').notNull().$type<OwnerResponseKind>(),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    quantity: numeric('quantity', { precision: 30, scale: 12 }),
    unitPrice: numeric('unit_price', { precision: 24, scale: 10 }),
    amountEur: amount('amount_eur'),
    reasonCode: text('reason_code').$type<'disagree' | 'liquidity' | 'forgot' | 'other' | null>(),
    note: text('note'),
    source: text('source').notNull().$type<'owner' | 'reconciliation'>(),
    recordedAt: recordedAt(),
  },
  table => [index('owner_response_recommendation_idx').on(table.recommendationId)]
)

// ---------------------------------------------------------------------------
// Flash, notifications, durable jobs (operational state, mutable)
// ---------------------------------------------------------------------------

export type FlashClass =
  | 'RISK'
  | 'LIQUIDITY'
  | 'REGULATORY'
  | 'PLATFORM'
  | 'THESIS'
  | 'CANCEL'
  | 'SURPLUS'
  | 'OPPORTUNITY'

export type FlashState =
  | 'detected'
  | 'suppressed'
  | 'emitted'
  | 'acknowledged'
  | 'acted'
  | 'ignored'
  | 'expired'
  | 'scored'

export const flashEvent = pgTable(
  'flash_event',
  {
    id: text('id').primaryKey(),
    episodeId: text('episode_id').references(() => decisionEpisode.id),
    flashClass: text('flash_class').notNull().$type<FlashClass>(),
    dedupeKey: text('dedupe_key').notNull(),
    severity: text('severity').notNull().$type<'info' | 'important' | 'critical'>(),
    state: text('state').notNull().$type<FlashState>(),
    suppressionReason: text('suppression_reason'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    deadline: timestamp('deadline', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    index('flash_event_dedupe_idx').on(table.dedupeKey, table.createdAt),
    index('flash_event_state_idx').on(table.state, table.createdAt),
  ]
)

export const flashEventTransition = pgTable(
  'flash_event_transition',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    flashId: text('flash_id')
      .notNull()
      .references(() => flashEvent.id),
    fromState: text('from_state').$type<FlashState | null>(),
    toState: text('to_state').notNull().$type<FlashState>(),
    reason: text('reason'),
    recordedAt: recordedAt(),
  },
  table => [index('flash_event_transition_flash_idx').on(table.flashId)]
)

export type NotificationChannel =
  | 'discord_flash'
  | 'discord_monthly'
  | 'discord_system'
  | 'critical'
  | 'web_push'

export const notificationOutbox = pgTable(
  'notification_outbox',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    channel: text('channel').notNull().$type<NotificationChannel>(),
    privacyLevel: text('privacy_level').notNull().$type<'P0' | 'P1' | 'P2'>(),
    idempotencyKey: text('idempotency_key').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status')
      .notNull()
      .$type<'pending' | 'sending' | 'sent' | 'failed' | 'dead' | 'suppressed'>()
      .default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    lastErrorCode: text('last_error_code'),
    providerMessageId: text('provider_message_id'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    uniqueIndex('notification_outbox_idempotency_unique').on(table.idempotencyKey),
    index('notification_outbox_due_idx')
      .on(table.status, table.nextAttemptAt)
      .where(sql`${table.status} in ('pending', 'failed')`),
  ]
)

export const jobQueue = pgTable(
  'job_queue',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    queue: text('queue').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status')
      .notNull()
      .$type<'queued' | 'running' | 'succeeded' | 'failed' | 'dead'>()
      .default('queued'),
    runAt: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    lockedBy: text('locked_by'),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    idempotencyKey: text('idempotency_key'),
    lastErrorCode: text('last_error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  table => [
    uniqueIndex('job_queue_idempotency_unique')
      .on(table.queue, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    index('job_queue_due_idx')
      .on(table.queue, table.status, table.runAt)
      .where(sql`${table.status} in ('queued', 'failed')`),
  ]
)
