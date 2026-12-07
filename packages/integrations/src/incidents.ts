/**
 * Incident lifecycle (pure): fingerprint, dedupe, cooldown, escalation, recovery.
 *
 * An incident exists only once a provider leaves `healthy` because of a
 * failure (a single transient failure opens nothing). One active incident per
 * fingerprint (provider + category + operation): later failures only count
 * occurrences. P2 incidents (degraded, delayed) are recorded but not
 * announced; P1 (unavailable, broken, owner action) are. An escalation is
 * always announced, a recovery only when the opening or escalation was. A
 * fingerprint that recovered less than `notifyCooldownMinutes` ago reopens
 * silently, so a flapping provider cannot spam Discord.
 *
 * Only code-defect categories can ever be repairable, and only with
 * deterministic reproduction evidence (`isRepairable`).
 */
import { createHash } from 'node:crypto'
import {
  INCIDENT_CATEGORY_KIND,
  type IncidentCategory,
} from '@finance-os/provider-runtime/run-report'
import type { IntegrationPolicy } from './providers'
import type { ProviderState, StateStep } from './state'

export type IncidentSeverity = 'P1' | 'P2'
export type IncidentStatus = 'open' | 'escalated' | 'recovered'

export interface IncidentSnapshot {
  readonly id: number
  readonly fingerprint: string
  readonly provider: string
  readonly category: IncidentCategory
  readonly severity: IncidentSeverity
  readonly status: IncidentStatus
  readonly repairable: boolean
  readonly occurrences: number
  readonly firstSeenAt: Date
  readonly lastSeenAt: Date
  readonly escalatedAt: Date | null
  readonly recoveredAt: Date | null
  readonly lastRequestId: string | null
}

export type NewIncident = Omit<IncidentSnapshot, 'id'>

export type IncidentNoticeKind =
  | 'incident_opened'
  | 'incident_escalated'
  | 'incident_recovered'
  | 'owner_action_required'

const normalizeSignature = (value: string) =>
  value
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, '<id>')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)

/** Stable fingerprint: volatile parts (numbers, uuids) are normalized away. */
export const fingerprintOf = (input: {
  readonly provider: string
  readonly category: IncidentCategory
  readonly signature: string
}) =>
  createHash('sha256')
    .update(`${input.provider}|${input.category}|${normalizeSignature(input.signature)}`)
    .digest('hex')
    .slice(0, 16)

export const severityOfState = (state: ProviderState): IncidentSeverity | null => {
  switch (state) {
    case 'unavailable':
    case 'auth_required':
    case 'broken':
      return 'P1'
    case 'degraded':
    case 'delayed':
      return 'P2'
    case 'healthy':
    case 'disabled':
      return null
  }
}

export type IncidentDecision =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'open'
      readonly incident: NewIncident
      readonly notice: IncidentNoticeKind | null
    }
  | {
      readonly kind: 'update'
      readonly incident: IncidentSnapshot
      readonly event: 'occurrence' | 'escalated'
      readonly notice: IncidentNoticeKind | null
    }

const minutesBetween = (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000

/**
 * Decides what a failure (or a freshness transition) does to incidents.
 * `active` is the active incident with the same fingerprint, `lastRecovered`
 * the most recent recovered one (cooldown).
 */
export const decideIncident = (input: {
  readonly step: StateStep
  readonly category: IncidentCategory
  readonly fingerprint: string
  readonly requestId: string | null
  readonly active: IncidentSnapshot | null
  readonly lastRecovered: IncidentSnapshot | null
  readonly policy: IntegrationPolicy
  readonly now: Date
}): IncidentDecision => {
  const severity = severityOfState(input.step.next.state)
  if (severity === null) return { kind: 'none' }
  const ownerAction = INCIDENT_CATEGORY_KIND[input.category] === 'owner_action'

  if (input.active !== null) {
    const active = input.active
    const severityRaised = active.severity === 'P2' && severity === 'P1'
    const aged = minutesBetween(active.firstSeenAt, input.now) >= input.policy.escalateAfterMinutes
    const escalate = active.status === 'open' && (severityRaised || aged)
    const incident: IncidentSnapshot = {
      ...active,
      severity: severityRaised ? 'P1' : active.severity,
      status: escalate ? 'escalated' : active.status,
      occurrences: active.occurrences + 1,
      lastSeenAt: input.now,
      escalatedAt: escalate ? input.now : active.escalatedAt,
      lastRequestId: input.requestId ?? active.lastRequestId,
    }
    return {
      kind: 'update',
      incident,
      event: escalate ? 'escalated' : 'occurrence',
      notice: escalate ? (ownerAction ? 'owner_action_required' : 'incident_escalated') : null,
    }
  }

  const inCooldown =
    input.lastRecovered?.recoveredAt != null &&
    minutesBetween(input.lastRecovered.recoveredAt, input.now) < input.policy.notifyCooldownMinutes
  const announce = severity === 'P1' && !inCooldown
  return {
    kind: 'open',
    incident: {
      fingerprint: input.fingerprint,
      provider: input.step.next.provider,
      category: input.category,
      severity,
      status: 'open',
      repairable: false,
      occurrences: 1,
      firstSeenAt: input.now,
      lastSeenAt: input.now,
      escalatedAt: null,
      recoveredAt: null,
      lastRequestId: input.requestId,
    },
    notice: announce ? (ownerAction ? 'owner_action_required' : 'incident_opened') : null,
  }
}

/** Escalates an open incident that stayed active longer than the policy allows. */
export const escalateByAge = (
  incident: IncidentSnapshot,
  policy: IntegrationPolicy,
  now: Date
): { incident: IncidentSnapshot; notice: IncidentNoticeKind } | null => {
  if (incident.status !== 'open') return null
  if (minutesBetween(incident.firstSeenAt, now) < policy.escalateAfterMinutes) return null
  return {
    incident: { ...incident, status: 'escalated', severity: 'P1', escalatedAt: now },
    notice:
      INCIDENT_CATEGORY_KIND[incident.category] === 'owner_action'
        ? 'owner_action_required'
        : 'incident_escalated',
  }
}

/** Recovers every active incident of a provider that is healthy again. */
export const recoverIncidents = (
  active: ReadonlyArray<IncidentSnapshot>,
  now: Date
): ReadonlyArray<{ incident: IncidentSnapshot; announce: boolean }> =>
  active
    .filter(incident => incident.status !== 'recovered')
    .map(incident => ({
      incident: { ...incident, status: 'recovered' as const, recoveredAt: now },
      // Only incidents that were announced get a recovery notice.
      announce: incident.severity === 'P1' || incident.status === 'escalated',
    }))

/** Repairable = code-defect category with deterministic reproduction evidence. */
export const isRepairable = (input: {
  readonly category: IncidentCategory
  readonly policy: IntegrationPolicy
  readonly reproduction: { readonly deterministic: boolean; readonly fixturePath?: string } | null
}) =>
  input.policy.repairEligible &&
  INCIDENT_CATEGORY_KIND[input.category] === 'code_defect' &&
  input.reproduction?.deterministic === true &&
  typeof input.reproduction.fixturePath === 'string' &&
  input.reproduction.fixturePath.length > 0
