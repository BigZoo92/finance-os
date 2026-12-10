/**
 * In-memory `ReliabilityStore` with the same invariants as PostgreSQL:
 * one active incident per fingerprint, one active repair attempt per
 * fingerprint, idempotent notifications. Used by tests, the synthetic E2E and
 * the local repair CLI (dry run).
 */
import { Effect, Layer } from 'effect'
import type { EvidenceBundle } from '../evidence'
import type { IncidentSnapshot } from '../incidents'
import type { ProviderStateSnapshot } from '../state'
import {
  ACTIVE_REPAIR_STATUSES,
  type AuditRecord,
  type KillSwitchRecord,
  type NotificationRecord,
  type RepairAttemptRecord,
  ReliabilityStore,
  ReliabilityStoreError,
  type ReliabilityStoreService,
  type RunRecord,
} from './store'

export interface MemoryStoreState {
  readonly providers: Map<string, ProviderStateSnapshot>
  readonly runs: RunRecord[]
  readonly incidents: IncidentSnapshot[]
  readonly evidence: Map<number, { evidence: EvidenceBundle; repairable: boolean }>
  readonly incidentEvents: { incidentId: number; kind: string; at: Date }[]
  readonly notifications: NotificationRecord[]
  readonly killSwitches: Map<string, KillSwitchRecord>
  readonly repairs: RepairAttemptRecord[]
  readonly audit: AuditRecord[]
  readonly spend: { attemptId: number; costMicroUsd: number; at: Date }[]
}

export const createMemoryStoreState = (): MemoryStoreState => ({
  providers: new Map(),
  runs: [],
  incidents: [],
  evidence: new Map(),
  incidentEvents: [],
  notifications: [],
  killSwitches: new Map(),
  repairs: [],
  audit: [],
  spend: [],
})

const newest = <T>(items: ReadonlyArray<T>, limit: number) => items.slice(-limit).reverse()

export const createMemoryStore = (
  state: MemoryStoreState = createMemoryStoreState()
): ReliabilityStoreService => {
  const ok = <A>(value: A) => Effect.sync(() => value)
  const replace = <T extends { id: number }>(list: T[], item: T) => {
    const index = list.findIndex(entry => entry.id === item.id)
    if (index >= 0) list[index] = item
  }
  return {
    getProviderState: provider => ok(state.providers.get(provider) ?? null),
    listProviderStates: () => ok([...state.providers.values()]),
    saveProviderState: snapshot => ok(void state.providers.set(snapshot.provider, snapshot)),
    requestRetry: (provider, at) =>
      Effect.sync(() => {
        const current = state.providers.get(provider)
        if (current) state.providers.set(provider, { ...current, retryRequestedAt: at })
      }),
    appendRun: (run, stateAfter) =>
      ok(
        void state.runs.push({
          provider: run.provider,
          operation: run.operation,
          outcome: run.outcome,
          errorClass: run.errorClass ?? null,
          durationMs: run.durationMs,
          requestId: run.requestId,
          stateAfter,
          recordedAt: run.at,
        })
      ),
    listRecentRuns: limit => ok(state.runs.slice(-limit).reverse()),

    getIncident: id => ok(state.incidents.find(incident => incident.id === id) ?? null),
    getIncidentEvidence: id => ok(state.evidence.get(id)?.evidence ?? null),
    findActiveIncident: fingerprint =>
      ok(
        state.incidents.find(i => i.fingerprint === fingerprint && i.status !== 'recovered') ?? null
      ),
    findLastRecoveredIncident: fingerprint =>
      ok(
        state.incidents
          .filter(i => i.fingerprint === fingerprint && i.status === 'recovered')
          .at(-1) ?? null
      ),
    listActiveIncidents: provider =>
      ok(
        state.incidents.filter(
          i => i.status !== 'recovered' && (provider === undefined || i.provider === provider)
        )
      ),
    listRecentIncidents: limit => ok(state.incidents.slice(-limit).reverse()),
    insertIncident: incident =>
      Effect.suspend(() => {
        if (
          state.incidents.some(
            i => i.fingerprint === incident.fingerprint && i.status !== 'recovered'
          )
        ) {
          return Effect.fail(
            new ReliabilityStoreError({
              operation: 'insertIncident',
              cause: 'incident_case_active_fingerprint_unique',
            })
          )
        }
        const row = { ...incident, id: state.incidents.length + 1 }
        state.incidents.push(row)
        return Effect.succeed(row)
      }),
    updateIncident: incident => ok(replace(state.incidents, incident)),
    setIncidentEvidence: (id, evidence, repairable) =>
      Effect.sync(() => {
        state.evidence.set(id, { evidence, repairable })
        const incident = state.incidents.find(i => i.id === id)
        if (incident) replace(state.incidents, { ...incident, repairable })
      }),
    appendIncidentEvent: (incidentId, kind, _detail, at) =>
      ok(void state.incidentEvents.push({ incidentId, kind, at })),

    recordNotification: record =>
      Effect.sync(() => {
        if (state.notifications.some(n => n.idempotencyKey === record.idempotencyKey)) {
          return { created: false }
        }
        state.notifications.push(record)
        return { created: true }
      }),
    hasNotification: key => ok(state.notifications.some(n => n.idempotencyKey === key)),
    countNotifications: (provider, since) =>
      ok(
        state.notifications.filter(
          n => n.provider === provider && n.delivery !== 'suppressed' && n.createdAt >= since
        ).length
      ),
    listNotifications: limit => ok(newest(state.notifications, limit)),

    listKillSwitches: () => ok([...state.killSwitches.values()]),
    setKillSwitch: record => ok(void state.killSwitches.set(record.scope, record)),

    insertRepairAttempt: attempt =>
      Effect.sync(() => {
        if (
          state.repairs.some(
            r => r.fingerprint === attempt.fingerprint && ACTIVE_REPAIR_STATUSES.includes(r.status)
          )
        ) {
          return null
        }
        const row = { ...attempt, id: state.repairs.length + 1 }
        state.repairs.push(row)
        return row
      }),
    updateRepairAttempt: attempt => ok(replace(state.repairs, attempt)),
    getRepairAttempt: id => ok(state.repairs.find(r => r.id === id) ?? null),
    listRepairAttempts: (fingerprint, limit) =>
      ok(
        state.repairs
          .filter(r => fingerprint === null || r.fingerprint === fingerprint)
          .slice(-limit)
          .reverse()
      ),
    appendAudit: record => ok(void state.audit.push(record)),
    listAudit: fingerprint => ok(state.audit.filter(a => a.fingerprint === fingerprint)),

    spentSince: since =>
      Effect.sync(() => {
        const rows = state.spend.filter(s => s.at >= since)
        return {
          costMicroUsd: rows.reduce((sum, row) => sum + row.costMicroUsd, 0),
          invocations: rows.length,
        }
      }),
    recordSpend: (attemptId, costMicroUsd, at) =>
      ok(void state.spend.push({ attemptId, costMicroUsd, at })),
  }
}

export const MemoryReliabilityStoreLayer = (state: MemoryStoreState = createMemoryStoreState()) =>
  Layer.succeed(ReliabilityStore, createMemoryStore(state))
