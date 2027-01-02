/**
 * Provider state machine with hysteresis (pure).
 *
 * States, each with a real trigger:
 * - healthy: last runs succeeded and data is fresh.
 * - delayed: no failure, but no success within the provider's freshness budget,
 *   or the provider said its data is late (`delayed_data`).
 * - degraded: repeated transient failures below the outage threshold, a first
 *   code-defect failure, or a recovering provider that has not yet proven itself.
 * - unavailable: transient failures reached the outage threshold.
 * - auth_required: the owner must act (expired auth, revoked consent, invalid config).
 * - disabled: not configured or switched off (a `skipped` run with that reason).
 * - broken: the same code-defect class failed repeatedly (schema, parsing, mapping, regression).
 *
 * One failed request never changes a healthy provider; recovering from
 * unavailable, broken or auth_required takes `recoverAfterSuccesses` successes.
 */
import {
  INCIDENT_CATEGORY_KIND,
  type IncidentCategory,
} from '@finance-os/provider-runtime/run-report'
import type { IntegrationPolicy } from './providers'

export const PROVIDER_STATES = [
  'healthy',
  'delayed',
  'degraded',
  'unavailable',
  'auth_required',
  'disabled',
  'broken',
] as const

export type ProviderState = (typeof PROVIDER_STATES)[number]

export interface ProviderStateSnapshot {
  readonly provider: string
  readonly state: ProviderState
  readonly stateSince: Date
  readonly consecutiveFailures: number
  readonly sameClassFailures: number
  readonly consecutiveSuccesses: number
  readonly lastRunAt: Date | null
  readonly lastSuccessAt: Date | null
  readonly lastFailureAt: Date | null
  readonly lastErrorClass: IncidentCategory | null
  readonly lastRequestId: string | null
  readonly retryRequestedAt: Date | null
}

export type RunOutcome = 'success' | 'failure' | 'skipped'

export interface RunReport {
  readonly provider: string
  readonly operation: string
  readonly outcome: RunOutcome
  readonly errorClass?: IncidentCategory
  /** Why a run was skipped; `disabled` and `not_configured` put the provider in `disabled`. */
  readonly skipReason?: 'disabled' | 'not_configured' | 'cancelled'
  readonly durationMs: number
  readonly requestId: string
  readonly at: Date
  readonly itemCount?: number
  readonly connectorVersion?: string
}

export interface StateTransition {
  readonly from: ProviderState | null
  readonly to: ProviderState
}

export interface StateStep {
  readonly next: ProviderStateSnapshot
  readonly transition: StateTransition | null
}

export const initialProviderState = (provider: string, at: Date): ProviderStateSnapshot => ({
  provider,
  state: 'healthy',
  stateSince: at,
  consecutiveFailures: 0,
  sameClassFailures: 0,
  consecutiveSuccesses: 0,
  lastRunAt: null,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastErrorClass: null,
  lastRequestId: null,
  retryRequestedAt: null,
})

const STICKY_STATES: ReadonlyArray<ProviderState> = ['unavailable', 'broken', 'auth_required']

const withState = (
  prev: ProviderStateSnapshot | null,
  fields: Omit<ProviderStateSnapshot, 'state' | 'stateSince'>,
  state: ProviderState,
  at: Date
): StateStep => {
  const changed = prev === null || prev.state !== state
  return {
    next: { ...fields, state, stateSince: changed ? at : (prev?.stateSince ?? at) },
    transition: changed ? { from: prev?.state ?? null, to: state } : null,
  }
}

const failureState = (
  prev: ProviderStateSnapshot,
  errorClass: IncidentCategory,
  consecutiveFailures: number,
  sameClassFailures: number,
  policy: IntegrationPolicy
): ProviderState => {
  const kind = INCIDENT_CATEGORY_KIND[errorClass]
  if (kind === 'owner_action') return 'auth_required'
  if (errorClass === 'delayed_data') {
    return prev.state === 'healthy' ? 'delayed' : prev.state
  }
  if (kind === 'code_defect') {
    if (sameClassFailures >= policy.brokenAfterRepairableFailures) return 'broken'
    return prev.state === 'broken' || prev.state === 'unavailable' ? prev.state : 'degraded'
  }
  // Transient: rate limits never mean the provider is down.
  if (errorClass !== 'rate_limit' && consecutiveFailures >= policy.unavailableAfterFailures) {
    return 'unavailable'
  }
  if (consecutiveFailures >= policy.degradeAfterFailures) {
    return prev.state === 'unavailable' || prev.state === 'broken' ? prev.state : 'degraded'
  }
  return prev.state
}

/** Applies one run report to the previous snapshot. */
export const applyRun = (
  prevOrNull: ProviderStateSnapshot | null,
  run: RunReport,
  policy: IntegrationPolicy
): StateStep => {
  const prev = prevOrNull ?? initialProviderState(run.provider, run.at)
  const common = {
    provider: run.provider,
    lastRunAt: run.at,
    lastRequestId: run.requestId,
    retryRequestedAt: null,
  }

  if (run.outcome === 'skipped') {
    const disabled = run.skipReason === 'disabled' || run.skipReason === 'not_configured'
    return withState(
      prevOrNull,
      { ...prev, ...common, retryRequestedAt: prev.retryRequestedAt },
      disabled ? 'disabled' : prev.state,
      run.at
    )
  }

  if (run.outcome === 'success') {
    const consecutiveSuccesses = prev.consecutiveSuccesses + 1
    const fields = {
      ...prev,
      ...common,
      consecutiveFailures: 0,
      sameClassFailures: 0,
      consecutiveSuccesses,
      lastSuccessAt: run.at,
      lastErrorClass: null,
    }
    // Hysteresis: a sticky state recovers through `degraded` until enough successes in a row
    // (a degraded provider with successes already counted is such a recovery, since any
    // failure resets the counter).
    const recovering =
      (STICKY_STATES.includes(prev.state) ||
        (prev.state === 'degraded' && prev.consecutiveSuccesses > 0)) &&
      consecutiveSuccesses < policy.recoverAfterSuccesses
    return withState(prevOrNull, fields, recovering ? 'degraded' : 'healthy', run.at)
  }

  const errorClass: IncidentCategory = run.errorClass ?? 'application_regression'
  const consecutiveFailures = prev.consecutiveFailures + 1
  const sameClassFailures = prev.lastErrorClass === errorClass ? prev.sameClassFailures + 1 : 1
  const fields = {
    ...prev,
    ...common,
    consecutiveFailures,
    sameClassFailures,
    consecutiveSuccesses: 0,
    lastFailureAt: run.at,
    lastErrorClass: errorClass,
  }
  return withState(
    prevOrNull,
    fields,
    failureState(prev, errorClass, consecutiveFailures, sameClassFailures, policy),
    run.at
  )
}

/** Moves a healthy provider to `delayed` when its last success is older than its budget. */
export const applyFreshness = (
  prev: ProviderStateSnapshot,
  policy: IntegrationPolicy,
  now: Date
): StateStep => {
  if (policy.delayedAfterMinutes === null || prev.state !== 'healthy') {
    return { next: prev, transition: null }
  }
  const reference = prev.lastSuccessAt ?? prev.stateSince
  const ageMinutes = (now.getTime() - reference.getTime()) / 60_000
  if (ageMinutes <= policy.delayedAfterMinutes) {
    return { next: prev, transition: null }
  }
  return withState(prev, prev, 'delayed', now)
}

/** Minutes since the last success, or null when never succeeded. */
export const freshnessMinutes = (snapshot: ProviderStateSnapshot, now: Date): number | null =>
  snapshot.lastSuccessAt === null
    ? null
    : Math.max(0, Math.floor((now.getTime() - snapshot.lastSuccessAt.getTime()) / 60_000))
