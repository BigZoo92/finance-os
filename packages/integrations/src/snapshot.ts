/**
 * Browser-safe ops snapshot (allowlist DTO) for the admin Santé page.
 * Built field by field from store rows: no evidence, no task body, no diff.
 */
import { Clock, Effect } from 'effect'
import type { EnvKillSwitches, RepairSettings } from './repair/orchestrator'
import { IntegrationRegistryService, ReliabilityConfig } from './runtime'
import { freshnessMinutes, type ProviderState } from './state'
import { ReliabilityStore } from './store/store'

export interface ReliabilityOpsSnapshot {
  readonly generatedAt: string
  readonly discordMode: 'dry_run' | 'live'
  readonly repair: {
    readonly enabled: boolean
    readonly mode: 'A' | 'B' | 'C'
    readonly autoMerge: boolean
  }
  readonly killSwitches: {
    readonly global: boolean
    readonly scopes: ReadonlyArray<{
      readonly scope: string
      readonly source: 'env' | 'db'
      readonly reason: string | null
    }>
  }
  readonly providers: ReadonlyArray<{
    readonly provider: string
    readonly label: string
    readonly domain: string
    readonly state: ProviderState | 'unknown'
    readonly stateSince: string | null
    readonly freshnessMinutes: number | null
    readonly delayedAfterMinutes: number | null
    readonly lastRunAt: string | null
    readonly lastErrorClass: string | null
    readonly consecutiveFailures: number
    readonly retryRequestedAt: string | null
  }>
  readonly runs: ReadonlyArray<{
    readonly provider: string
    readonly operation: string
    readonly outcome: string
    readonly errorClass: string | null
    readonly durationMs: number
    readonly stateAfter: string
    readonly recordedAt: string
  }>
  readonly incidents: ReadonlyArray<{
    readonly id: number
    readonly provider: string
    readonly category: string
    readonly severity: string
    readonly status: string
    readonly repairable: boolean
    readonly occurrences: number
    readonly fingerprint: string
    readonly firstSeenAt: string
    readonly lastSeenAt: string
    readonly recoveredAt: string | null
  }>
  readonly repairs: ReadonlyArray<{
    readonly id: number
    readonly incidentId: number
    readonly provider: string
    readonly mode: string
    readonly status: string
    readonly attempt: number
    readonly risk: string | null
    readonly startedAt: string
    readonly finishedAt: string | null
  }>
  readonly notices: ReadonlyArray<{
    readonly kind: string
    readonly provider: string
    readonly delivery: string
    readonly text: string
    readonly createdAt: string
  }>
}

const riskOf = (verdict: Readonly<Record<string, unknown>> | null) => {
  const risk = verdict?.['risk']
  return typeof risk === 'string' ? risk : null
}

const iso = (date: Date | null) => (date ? date.toISOString() : null)

export const buildOpsSnapshot = (input: {
  readonly repair: RepairSettings
  readonly envKillSwitches: EnvKillSwitches
}) =>
  Effect.gen(function* () {
    const store = yield* ReliabilityStore
    const registry = yield* IntegrationRegistryService
    const config = yield* ReliabilityConfig
    const now = new Date(yield* Clock.currentTimeMillis)
    const states = new Map(
      (yield* store.listProviderStates()).map(state => [state.provider, state])
    )
    const dbSwitches = (yield* store.listKillSwitches()).filter(entry => entry.stopped)
    const scopes = [
      ...(input.envKillSwitches.global
        ? [{ scope: 'global', source: 'env' as const, reason: null }]
        : []),
      ...input.envKillSwitches.providers.map(scope => ({
        scope,
        source: 'env' as const,
        reason: null,
      })),
      ...dbSwitches.map(entry => ({
        scope: entry.scope,
        source: 'db' as const,
        reason: entry.reason,
      })),
    ]
    return {
      generatedAt: now.toISOString(),
      discordMode: config.discordMode,
      repair: {
        enabled: input.repair.enabled,
        mode: input.repair.mode,
        autoMerge: input.repair.autoMerge,
      },
      killSwitches: { global: scopes.some(entry => entry.scope === 'global'), scopes },
      providers: registry.policies.map(policy => {
        const state = states.get(policy.provider)
        return {
          provider: policy.provider,
          label: policy.label,
          domain: policy.domain,
          state: state?.state ?? 'unknown',
          stateSince: iso(state?.stateSince ?? null),
          freshnessMinutes: state ? freshnessMinutes(state, now) : null,
          delayedAfterMinutes: policy.delayedAfterMinutes,
          lastRunAt: iso(state?.lastRunAt ?? null),
          lastErrorClass: state?.lastErrorClass ?? null,
          consecutiveFailures: state?.consecutiveFailures ?? 0,
          retryRequestedAt: iso(state?.retryRequestedAt ?? null),
        }
      }),
      runs: (yield* store.listRecentRuns(30)).map(run => ({
        provider: run.provider,
        operation: run.operation,
        outcome: run.outcome,
        errorClass: run.errorClass,
        durationMs: run.durationMs,
        stateAfter: run.stateAfter,
        recordedAt: run.recordedAt.toISOString(),
      })),
      incidents: (yield* store.listRecentIncidents(30)).map(incident => ({
        id: incident.id,
        provider: incident.provider,
        category: incident.category,
        severity: incident.severity,
        status: incident.status,
        repairable: incident.repairable,
        occurrences: incident.occurrences,
        fingerprint: incident.fingerprint.slice(0, 8),
        firstSeenAt: incident.firstSeenAt.toISOString(),
        lastSeenAt: incident.lastSeenAt.toISOString(),
        recoveredAt: iso(incident.recoveredAt),
      })),
      repairs: (yield* store.listRepairAttempts(null, 20)).map(attempt => ({
        id: attempt.id,
        incidentId: attempt.incidentId,
        provider: attempt.provider,
        mode: attempt.mode,
        status: attempt.status,
        attempt: attempt.attempt,
        risk: riskOf(attempt.verdict),
        startedAt: attempt.startedAt.toISOString(),
        finishedAt: iso(attempt.finishedAt),
      })),
      notices: (yield* store.listNotifications(20)).map(notice => ({
        kind: notice.kind,
        provider: notice.provider,
        delivery: notice.delivery,
        text: notice.text,
        createdAt: notice.createdAt.toISOString(),
      })),
    } satisfies ReliabilityOpsSnapshot
  })
