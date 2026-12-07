/**
 * PostgreSQL `ReliabilityStore` (Drizzle) over `packages/db/src/schema/reliability.ts`.
 * The partial unique indexes enforce one active incident and one active
 * repair attempt per fingerprint even with concurrent writers.
 */
import { schema } from '@finance-os/db'
import type { LedgerDb } from '@finance-os/db/ledger'
import { isIncidentCategory } from '@finance-os/provider-runtime/run-report'
import { and, count, desc, eq, gte, ne, sql, sum } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import type { EvidenceBundle } from '../evidence'
import type { IncidentSnapshot } from '../incidents'
import { PROVIDER_STATES, type ProviderState, type ProviderStateSnapshot } from '../state'
import {
  ACTIVE_REPAIR_STATUSES,
  REPAIR_STATUSES,
  ReliabilityStore,
  ReliabilityStoreError,
  type RepairAttemptRecord,
  type RepairStatus,
  type ReliabilityStoreService,
} from './store'

const s = schema

const attempt = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: cause => new ReliabilityStoreError({ operation, cause }) })

const toState = (value: string): ProviderState =>
  (PROVIDER_STATES as ReadonlyArray<string>).includes(value) ? (value as ProviderState) : 'degraded'

const toProvider = (
  row: typeof s.integrationProviderState.$inferSelect
): ProviderStateSnapshot => ({
  provider: row.provider,
  state: toState(row.state),
  stateSince: row.stateSince,
  consecutiveFailures: row.consecutiveFailures,
  sameClassFailures: row.sameClassFailures,
  consecutiveSuccesses: row.consecutiveSuccesses,
  lastRunAt: row.lastRunAt,
  lastSuccessAt: row.lastSuccessAt,
  lastFailureAt: row.lastFailureAt,
  lastErrorClass: isIncidentCategory(row.lastErrorClass) ? row.lastErrorClass : null,
  lastRequestId: row.lastRequestId,
  retryRequestedAt: row.retryRequestedAt,
})

const toIncident = (row: typeof s.incidentCase.$inferSelect): IncidentSnapshot => ({
  id: row.id,
  fingerprint: row.fingerprint,
  provider: row.provider,
  category: isIncidentCategory(row.category) ? row.category : 'application_regression',
  severity: row.severity,
  status: row.status,
  repairable: row.repairable,
  occurrences: row.occurrences,
  firstSeenAt: row.firstSeenAt,
  lastSeenAt: row.lastSeenAt,
  escalatedAt: row.escalatedAt,
  recoveredAt: row.recoveredAt,
  lastRequestId: row.lastRequestId,
})

const toRepair = (row: typeof s.repairAttempt.$inferSelect): RepairAttemptRecord => ({
  id: row.id,
  incidentId: row.incidentId,
  fingerprint: row.fingerprint,
  provider: row.provider,
  mode: row.mode,
  status: (REPAIR_STATUSES as ReadonlyArray<string>).includes(row.status)
    ? (row.status as RepairStatus)
    : 'failed',
  attempt: row.attempt,
  verdict: row.verdict ?? null,
  task: row.task ?? null,
  startedAt: row.startedAt,
  finishedAt: row.finishedAt,
})

const incidentValues = (incident: Omit<IncidentSnapshot, 'id'>) => ({
  fingerprint: incident.fingerprint,
  provider: incident.provider,
  category: incident.category,
  severity: incident.severity,
  status: incident.status,
  repairable: incident.repairable,
  occurrences: incident.occurrences,
  firstSeenAt: incident.firstSeenAt,
  lastSeenAt: incident.lastSeenAt,
  escalatedAt: incident.escalatedAt,
  recoveredAt: incident.recoveredAt,
  lastRequestId: incident.lastRequestId,
})

export const createDrizzleReliabilityStore = (db: LedgerDb): ReliabilityStoreService => ({
  getProviderState: provider =>
    attempt('getProviderState', async () => {
      const [row] = await db
        .select()
        .from(s.integrationProviderState)
        .where(eq(s.integrationProviderState.provider, provider))
      return row ? toProvider(row) : null
    }),
  listProviderStates: () =>
    attempt('listProviderStates', async () =>
      (await db.select().from(s.integrationProviderState)).map(toProvider)
    ),
  saveProviderState: state =>
    attempt('saveProviderState', async () => {
      const values = { ...state, lastErrorClass: state.lastErrorClass, updatedAt: new Date() }
      await db
        .insert(s.integrationProviderState)
        .values(values)
        .onConflictDoUpdate({ target: s.integrationProviderState.provider, set: values })
    }),
  requestRetry: (provider, at) =>
    attempt('requestRetry', async () => {
      await db
        .update(s.integrationProviderState)
        .set({ retryRequestedAt: at, updatedAt: at })
        .where(eq(s.integrationProviderState.provider, provider))
    }),
  appendRun: (run, stateAfter) =>
    attempt('appendRun', async () => {
      await db.insert(s.integrationRun).values({
        provider: run.provider,
        operation: run.operation,
        outcome: run.outcome,
        errorClass: run.errorClass ?? null,
        durationMs: run.durationMs,
        requestId: run.requestId,
        itemCount: run.itemCount ?? null,
        connectorVersion: run.connectorVersion ?? null,
        stateAfter,
        recordedAt: run.at,
      })
    }),
  listRecentRuns: limit =>
    attempt('listRecentRuns', async () =>
      (
        await db.select().from(s.integrationRun).orderBy(desc(s.integrationRun.id)).limit(limit)
      ).map(row => ({
        provider: row.provider,
        operation: row.operation,
        outcome: row.outcome,
        errorClass: row.errorClass,
        durationMs: row.durationMs,
        requestId: row.requestId,
        stateAfter: toState(row.stateAfter),
        recordedAt: row.recordedAt,
      }))
    ),

  getIncident: id =>
    attempt('getIncident', async () => {
      const [row] = await db.select().from(s.incidentCase).where(eq(s.incidentCase.id, id))
      return row ? toIncident(row) : null
    }),
  getIncidentEvidence: id =>
    attempt('getIncidentEvidence', async () => {
      const [row] = await db
        .select({ evidence: s.incidentCase.evidence })
        .from(s.incidentCase)
        .where(eq(s.incidentCase.id, id))
      return (row?.evidence as EvidenceBundle | null | undefined) ?? null
    }),
  findActiveIncident: fingerprint =>
    attempt('findActiveIncident', async () => {
      const [row] = await db
        .select()
        .from(s.incidentCase)
        .where(
          and(eq(s.incidentCase.fingerprint, fingerprint), ne(s.incidentCase.status, 'recovered'))
        )
      return row ? toIncident(row) : null
    }),
  findLastRecoveredIncident: fingerprint =>
    attempt('findLastRecoveredIncident', async () => {
      const [row] = await db
        .select()
        .from(s.incidentCase)
        .where(
          and(eq(s.incidentCase.fingerprint, fingerprint), eq(s.incidentCase.status, 'recovered'))
        )
        .orderBy(desc(s.incidentCase.recoveredAt))
        .limit(1)
      return row ? toIncident(row) : null
    }),
  listActiveIncidents: provider =>
    attempt('listActiveIncidents', async () =>
      (
        await db
          .select()
          .from(s.incidentCase)
          .where(
            provider === undefined
              ? ne(s.incidentCase.status, 'recovered')
              : and(ne(s.incidentCase.status, 'recovered'), eq(s.incidentCase.provider, provider))
          )
      ).map(toIncident)
    ),
  listRecentIncidents: limit =>
    attempt('listRecentIncidents', async () =>
      (
        await db.select().from(s.incidentCase).orderBy(desc(s.incidentCase.lastSeenAt)).limit(limit)
      ).map(toIncident)
    ),
  insertIncident: incident =>
    attempt('insertIncident', async () => {
      const [row] = await db.insert(s.incidentCase).values(incidentValues(incident)).returning()
      if (!row) throw new Error('insert returned no row')
      return toIncident(row)
    }),
  updateIncident: incident =>
    attempt('updateIncident', async () => {
      await db
        .update(s.incidentCase)
        .set(incidentValues(incident))
        .where(eq(s.incidentCase.id, incident.id))
    }),
  setIncidentEvidence: (id, evidence, repairable) =>
    attempt('setIncidentEvidence', async () => {
      await db
        .update(s.incidentCase)
        .set({ evidence: evidence as unknown as Record<string, unknown>, repairable })
        .where(eq(s.incidentCase.id, id))
    }),
  appendIncidentEvent: (incidentId, kind, detail, at) =>
    attempt('appendIncidentEvent', async () => {
      await db.insert(s.incidentEvent).values({ incidentId, kind, detail: { ...detail }, at })
    }),

  recordNotification: record =>
    attempt('recordNotification', async () => {
      const rows = await db
        .insert(s.incidentNotification)
        .values({ ...record })
        .onConflictDoNothing({ target: s.incidentNotification.idempotencyKey })
        .returning({ id: s.incidentNotification.id })
      return { created: rows.length > 0 }
    }),
  hasNotification: key =>
    attempt('hasNotification', async () => {
      const rows = await db
        .select({ id: s.incidentNotification.id })
        .from(s.incidentNotification)
        .where(eq(s.incidentNotification.idempotencyKey, key))
        .limit(1)
      return rows.length > 0
    }),
  countNotifications: (provider, since) =>
    attempt('countNotifications', async () => {
      const [row] = await db
        .select({ value: count() })
        .from(s.incidentNotification)
        .where(
          and(
            eq(s.incidentNotification.provider, provider),
            ne(s.incidentNotification.delivery, 'suppressed'),
            gte(s.incidentNotification.createdAt, since)
          )
        )
      return Number(row?.value ?? 0)
    }),
  listNotifications: limit =>
    attempt('listNotifications', async () =>
      (
        await db
          .select()
          .from(s.incidentNotification)
          .orderBy(desc(s.incidentNotification.id))
          .limit(limit)
      ).map(row => ({
        idempotencyKey: row.idempotencyKey,
        kind: row.kind,
        provider: row.provider,
        delivery: row.delivery,
        text: row.text,
        createdAt: row.createdAt,
      }))
    ),

  listKillSwitches: () =>
    attempt('listKillSwitches', async () => await db.select().from(s.repairKillSwitch)),
  setKillSwitch: record =>
    attempt('setKillSwitch', async () => {
      await db
        .insert(s.repairKillSwitch)
        .values({ ...record })
        .onConflictDoUpdate({
          target: s.repairKillSwitch.scope,
          set: { stopped: record.stopped, reason: record.reason, updatedAt: record.updatedAt },
        })
    }),

  insertRepairAttempt: input =>
    attempt('insertRepairAttempt', async () => {
      const rows = await db
        .insert(s.repairAttempt)
        .values({
          ...input,
          verdict: input.verdict ? { ...input.verdict } : null,
          task: input.task ? { ...input.task } : null,
        })
        // The partial unique index on active statuses makes a concurrent second attempt a no-op.
        .onConflictDoNothing({
          target: s.repairAttempt.fingerprint,
          where: sql`${s.repairAttempt.status} in (${sql.join(
            ACTIVE_REPAIR_STATUSES.map(v => sql`${v}`),
            sql`, `
          )})`,
        })
        .returning()
      return rows[0] ? toRepair(rows[0]) : null
    }),
  updateRepairAttempt: record =>
    attempt('updateRepairAttempt', async () => {
      await db
        .update(s.repairAttempt)
        .set({
          status: record.status,
          verdict: record.verdict ? { ...record.verdict } : null,
          task: record.task ? { ...record.task } : null,
          finishedAt: record.finishedAt,
        })
        .where(eq(s.repairAttempt.id, record.id))
    }),
  getRepairAttempt: id =>
    attempt('getRepairAttempt', async () => {
      const [row] = await db.select().from(s.repairAttempt).where(eq(s.repairAttempt.id, id))
      return row ? toRepair(row) : null
    }),
  listRepairAttempts: (fingerprint, limit) =>
    attempt('listRepairAttempts', async () =>
      (
        await db
          .select()
          .from(s.repairAttempt)
          .where(fingerprint === null ? undefined : eq(s.repairAttempt.fingerprint, fingerprint))
          .orderBy(desc(s.repairAttempt.startedAt), desc(s.repairAttempt.id))
          .limit(limit)
      ).map(toRepair)
    ),
  appendAudit: record =>
    attempt('appendAudit', async () => {
      await db.insert(s.repairAuditEvent).values({ ...record, detail: { ...record.detail } })
    }),
  listAudit: fingerprint =>
    attempt(
      'listAudit',
      async () =>
        await db
          .select()
          .from(s.repairAuditEvent)
          .where(eq(s.repairAuditEvent.fingerprint, fingerprint))
          .orderBy(s.repairAuditEvent.at)
    ),

  spentSince: since =>
    attempt('spentSince', async () => {
      const [row] = await db
        .select({ cost: sum(s.repairBudgetUsage.costMicroUsd), invocations: count() })
        .from(s.repairBudgetUsage)
        .where(gte(s.repairBudgetUsage.at, since))
      return { costMicroUsd: Number(row?.cost ?? 0), invocations: Number(row?.invocations ?? 0) }
    }),
  recordSpend: (attemptId, costMicroUsd, at) =>
    attempt('recordSpend', async () => {
      await db.insert(s.repairBudgetUsage).values({ attemptId, costMicroUsd, at })
    }),
})

export const DrizzleReliabilityStoreLayer = (db: LedgerDb) =>
  Layer.succeed(ReliabilityStore, createDrizzleReliabilityStore(db))
