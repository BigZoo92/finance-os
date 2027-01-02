/**
 * Persistence port of the integration runtime (Effect service).
 * `drizzle-store.ts` implements it on PostgreSQL (`packages/db/src/schema/reliability.ts`),
 * `memory-store.ts` in memory for tests, the synthetic E2E and the local repair CLI.
 */
import { Context, Data, type Effect } from 'effect'
import type { EvidenceBundle } from '../evidence'
import type { IncidentSnapshot, NewIncident } from '../incidents'
import type { ProviderState, ProviderStateSnapshot, RunReport } from '../state'

export class ReliabilityStoreError extends Data.TaggedError('ReliabilityStoreError')<{
  readonly operation: string
  readonly cause: unknown
}> {}

export type RepairMode = 'A' | 'B' | 'C'

export const REPAIR_STATUSES = [
  'running',
  'awaiting_ci',
  'task_ready',
  'blocked',
  'ci_failed',
  'ready_for_review',
  'merge_eligible',
  'merged',
  'deploy_failed',
  'stopped',
  'failed',
] as const

export type RepairStatus = (typeof REPAIR_STATUSES)[number]

/** Statuses that hold the fingerprint (one active attempt at a time). */
export const ACTIVE_REPAIR_STATUSES: ReadonlyArray<RepairStatus> = ['running', 'awaiting_ci']
/** Statuses waiting for the owner: no new attempt is started meanwhile. */
export const OWNER_PENDING_REPAIR_STATUSES: ReadonlyArray<RepairStatus> = [
  'task_ready',
  'blocked',
  'ready_for_review',
  'merge_eligible',
]

export interface RepairAttemptRecord {
  readonly id: number
  readonly incidentId: number
  readonly fingerprint: string
  readonly provider: string
  readonly mode: RepairMode
  readonly status: RepairStatus
  readonly attempt: number
  readonly verdict: Readonly<Record<string, unknown>> | null
  readonly task: Readonly<Record<string, unknown>> | null
  readonly startedAt: Date
  readonly finishedAt: Date | null
}

export interface RunRecord {
  readonly provider: string
  readonly operation: string
  readonly outcome: RunReport['outcome']
  readonly errorClass: string | null
  readonly durationMs: number
  readonly requestId: string
  readonly stateAfter: ProviderState
  readonly recordedAt: Date
}

export interface NotificationRecord {
  readonly idempotencyKey: string
  readonly kind: string
  readonly provider: string
  readonly delivery: 'dry_run' | 'enqueued' | 'suppressed'
  readonly text: string
  readonly createdAt: Date
}

export interface AuditRecord {
  readonly attemptId: number | null
  readonly fingerprint: string
  readonly step: string
  readonly outcome: string
  readonly detail: Readonly<Record<string, unknown>>
  readonly at: Date
}

export interface KillSwitchRecord {
  readonly scope: string
  readonly stopped: boolean
  readonly reason: string | null
  readonly updatedAt: Date
}

type Op<A> = Effect.Effect<A, ReliabilityStoreError>

export interface ReliabilityStoreService {
  readonly getProviderState: (provider: string) => Op<ProviderStateSnapshot | null>
  readonly listProviderStates: () => Op<ReadonlyArray<ProviderStateSnapshot>>
  readonly saveProviderState: (state: ProviderStateSnapshot) => Op<void>
  readonly requestRetry: (provider: string, at: Date) => Op<void>
  readonly appendRun: (run: RunReport, stateAfter: ProviderState) => Op<void>
  readonly listRecentRuns: (limit: number) => Op<ReadonlyArray<RunRecord>>

  readonly getIncident: (id: number) => Op<IncidentSnapshot | null>
  readonly getIncidentEvidence: (id: number) => Op<EvidenceBundle | null>
  readonly findActiveIncident: (fingerprint: string) => Op<IncidentSnapshot | null>
  readonly findLastRecoveredIncident: (fingerprint: string) => Op<IncidentSnapshot | null>
  readonly listActiveIncidents: (provider?: string) => Op<ReadonlyArray<IncidentSnapshot>>
  readonly listRecentIncidents: (limit: number) => Op<ReadonlyArray<IncidentSnapshot>>
  readonly insertIncident: (incident: NewIncident) => Op<IncidentSnapshot>
  readonly updateIncident: (incident: IncidentSnapshot) => Op<void>
  readonly setIncidentEvidence: (
    id: number,
    evidence: EvidenceBundle,
    repairable: boolean
  ) => Op<void>
  readonly appendIncidentEvent: (
    incidentId: number,
    kind: string,
    detail: Readonly<Record<string, unknown>>,
    at: Date
  ) => Op<void>

  /** Idempotent on the key: `created: false` when it already exists. */
  readonly recordNotification: (record: NotificationRecord) => Op<{ readonly created: boolean }>
  readonly hasNotification: (idempotencyKey: string) => Op<boolean>
  readonly countNotifications: (provider: string, since: Date) => Op<number>
  readonly listNotifications: (limit: number) => Op<ReadonlyArray<NotificationRecord>>

  readonly listKillSwitches: () => Op<ReadonlyArray<KillSwitchRecord>>
  readonly setKillSwitch: (record: KillSwitchRecord) => Op<void>

  /** Fails with `RepairConflict` (as `null`) when an active attempt holds the fingerprint. */
  readonly insertRepairAttempt: (
    attempt: Omit<RepairAttemptRecord, 'id'>
  ) => Op<RepairAttemptRecord | null>
  readonly updateRepairAttempt: (attempt: RepairAttemptRecord) => Op<void>
  readonly getRepairAttempt: (id: number) => Op<RepairAttemptRecord | null>
  readonly listRepairAttempts: (
    fingerprint: string | null,
    limit: number
  ) => Op<ReadonlyArray<RepairAttemptRecord>>
  readonly appendAudit: (record: AuditRecord) => Op<void>
  readonly listAudit: (fingerprint: string) => Op<ReadonlyArray<AuditRecord>>

  readonly spentSince: (
    since: Date
  ) => Op<{ readonly costMicroUsd: number; readonly invocations: number }>
  readonly recordSpend: (attemptId: number, costMicroUsd: number, at: Date) => Op<void>
}

export class ReliabilityStore extends Context.Tag('@finance-os/integrations/ReliabilityStore')<
  ReliabilityStore,
  ReliabilityStoreService
>() {}
