/**
 * Soft retirement of the legacy recommendation channels (investment action
 * plan, daily advisor recommendation run, legacy decision journal writes).
 * The decision system (`/dashboard/intelligence/*`) is the single source of
 * current recommendations; legacy history stays readable and is marked as
 * superseded. `LEGACY_ADVISOR_RECOMMENDATIONS_ENABLED=true` restores the
 * legacy behavior (rollback switch); no table or row is ever dropped.
 */

export const SUPERSEDED_BY_DECISION_SYSTEM = 'SUPERSEDED_BY_DECISION_SYSTEM' as const

/** Where current recommendations are read. */
export const DECISION_SYSTEM_INVESTMENTS_PATH = '/dashboard/intelligence/investments'

/** Where the owner answers a current recommendation. */
export const DECISION_SYSTEM_RESPONSE_PATH =
  '/dashboard/intelligence/recommendations/:recommendationId/response'

/** Marker added to legacy payloads that are kept as history only. */
export const SUPERSEDED_MARKER = {
  superseded: true,
  supersededBy: DECISION_SYSTEM_INVESTMENTS_PATH,
} as const

export type SupersededMarker = typeof SUPERSEDED_MARKER
