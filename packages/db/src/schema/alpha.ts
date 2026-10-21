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
import { decisionEpisode } from './decision'

/**
 * Alpha laboratory persistence (alphafabric/01_DESIGN.md §5, AF-05, AF-06):
 * pre-registered experiments and every gate verdict, regime states, shadow
 * decisions and their outcomes, and counterfactual portfolio runs. All
 * append-only (migration 0049): a registration is never edited, a failed
 * experiment is never deleted, and every verdict counts in the trial total.
 */

const recordedAt = () => timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow()

/** A pre-registration sealed before any evaluation (`sealPreregistration`). */
export const experimentRegistration = pgTable(
  'experiment_registration',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    modelId: text('model_id').notNull(),
    modelVersion: text('model_version').notNull(),
    kind: text('kind').notNull().$type<'forecast' | 'strategy'>(),
    preregistration: jsonb('preregistration').$type<Record<string, unknown>>().notNull(),
    hash: text('hash').notNull(),
    registeredAt: timestamp('registered_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('experiment_registration_hash_unique').on(table.hash),
    index('experiment_registration_model_idx').on(table.modelId, table.modelVersion),
  ]
)

export type ExperimentVerdict = 'PROMOTE' | 'CONTINUE' | 'REJECT'

/** Each evaluation of a registered gate, with every check and the evidence it read. */
export const experimentVerdict = pgTable(
  'experiment_verdict',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    registrationHash: text('registration_hash').notNull(),
    evaluatedAt: timestamp('evaluated_at', { withTimezone: true }).notNull(),
    verdict: text('verdict').notNull().$type<ExperimentVerdict>(),
    checks: jsonb('checks').$type<unknown[]>().notNull(),
    evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull(),
    evidenceKind: text('evidence_kind').notNull().$type<'prospective' | 'backtest'>(),
    recordedAt: recordedAt(),
  },
  table => [
    index('experiment_verdict_registration_idx').on(table.registrationHash, table.evaluatedAt),
  ]
)

export const regimeState = pgTable(
  'regime_state',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    asOf: date('as_of').notNull(),
    knowledgeCutoff: timestamp('knowledge_cutoff', { withTimezone: true }).notNull(),
    modelVersion: text('model_version').notNull(),
    mostLikely: text('most_likely').notNull(),
    outOfDistribution: integer('out_of_distribution').notNull(),
    state: jsonb('state').$type<Record<string, unknown>>().notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    uniqueIndex('regime_state_unique').on(table.asOf, table.modelVersion, table.knowledgeCutoff),
    index('regime_state_cutoff_idx').on(table.knowledgeCutoff),
  ]
)

/** A serious candidate the meta engine did not select, frozen at decision time. */
export const shadowDecision = pgTable(
  'shadow_decision',
  {
    id: text('id').primaryKey(),
    episodeId: text('episode_id')
      .notNull()
      .references(() => decisionEpisode.id),
    candidateId: text('candidate_id').notNull(),
    resource: text('resource').notNull(),
    kind: text('kind').notNull(),
    origin: text('origin').notNull(),
    reason: text('reason').notNull(),
    deltaCeEur: numeric('delta_ce_eur', { precision: 20, scale: 4 }),
    primitives: jsonb('primitives').$type<unknown[]>().notNull(),
    metrics: jsonb('metrics').$type<unknown[]>().notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull(),
    knowledgeCutoff: timestamp('knowledge_cutoff', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [
    index('shadow_decision_episode_idx').on(table.episodeId),
    index('shadow_decision_decided_idx').on(table.decidedAt),
  ]
)

export const shadowDecisionOutcome = pgTable(
  'shadow_decision_outcome',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    shadowDecisionId: text('shadow_decision_id')
      .notNull()
      .references(() => shadowDecision.id),
    horizon: text('horizon').notNull(),
    evaluatedAt: timestamp('evaluated_at', { withTimezone: true }).notNull(),
    // Realised value of the shadow plan vs the plan actually selected, after costs and taxes.
    outcome: jsonb('outcome').$type<Record<string, unknown>>().notNull(),
    recordedAt: recordedAt(),
  },
  table => [uniqueIndex('shadow_decision_outcome_unique').on(table.shadowDecisionId, table.horizon)]
)

export type CounterfactualArm =
  | 'REAL'
  | 'CORE_ONLY'
  | 'ADVISOR_ALL'
  | 'ADVISOR_PROMOTED_ONLY'
  | 'NO_FLASH'
  | 'FLASH_ONLY'
  | 'DO_NOTHING'
  | 'PASSIVE_REFERENCE'
  | 'EQUAL_ALPHA'
  | 'CURRENT_CHAMPION'
  | `CHALLENGER:${string}`

/** One deterministic recomputation of a counterfactual portfolio. */
export const counterfactualRun = pgTable(
  'counterfactual_run',
  {
    id: text('id').primaryKey(),
    arm: text('arm').notNull().$type<CounterfactualArm>(),
    fromDate: date('from_date').notNull(),
    toDate: date('to_date').notNull(),
    knowledgeCutoff: timestamp('knowledge_cutoff', { withTimezone: true }).notNull(),
    parameters: jsonb('parameters').$type<Record<string, unknown>>().notNull(),
    valuations: jsonb('valuations').$type<unknown[]>().notNull(),
    metrics: jsonb('metrics').$type<Record<string, unknown>>().notNull(),
    flags: jsonb('flags').$type<string[]>().notNull(),
    codeVersion: text('code_version').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull(),
    recordedAt: recordedAt(),
  },
  table => [index('counterfactual_run_arm_idx').on(table.arm, table.computedAt)]
)
