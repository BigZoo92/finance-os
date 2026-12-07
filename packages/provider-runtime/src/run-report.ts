/**
 * Integration run reports (BigZoo-OS reliability, additive).
 *
 * Every provider call that goes through `runProviderOperation` can be turned
 * into a run report for the integration runtime (`@finance-os/integrations`):
 * an outcome, a duration and, for a failure, one incident category from the
 * closed taxonomy below. The mapping is deterministic and never reads the
 * error payload: only the operation kind, the HTTP status and the retryable
 * flag decide the category, so no provider text crosses this boundary.
 */
import type { ProviderErrorCode } from '@finance-os/provider-contract'
import type { ProviderOperationOutcome } from './policy'

/** Closed incident taxonomy shared by every domain. */
export const INCIDENT_CATEGORIES = [
  'provider_downtime',
  'rate_limit',
  'network',
  'auth_expired',
  'revoked_consent',
  'delayed_data',
  'invalid_config',
  'schema_change',
  'parsing_bug',
  'mapping_bug',
  'application_regression',
] as const

export type IncidentCategory = (typeof INCIDENT_CATEGORIES)[number]

/**
 * transient: retrying later fixes it, never repairable.
 * owner_action: credentials, consent or configuration, only the owner can fix it.
 * code_defect: candidate for a code repair, only with deterministic reproduction evidence.
 */
export type IncidentCategoryKind = 'transient' | 'owner_action' | 'code_defect'

export const INCIDENT_CATEGORY_KIND: Readonly<Record<IncidentCategory, IncidentCategoryKind>> = {
  provider_downtime: 'transient',
  rate_limit: 'transient',
  network: 'transient',
  delayed_data: 'transient',
  auth_expired: 'owner_action',
  revoked_consent: 'owner_action',
  invalid_config: 'owner_action',
  schema_change: 'code_defect',
  parsing_bug: 'code_defect',
  mapping_bug: 'code_defect',
  application_regression: 'code_defect',
}

export const isIncidentCategory = (value: unknown): value is IncidentCategory =>
  typeof value === 'string' && (INCIDENT_CATEGORIES as ReadonlyArray<string>).includes(value)

/** Maps the closed provider-contract error codes onto the incident taxonomy. */
export const incidentCategoryFromProviderErrorCode = (
  code: ProviderErrorCode
): IncidentCategory | null => {
  switch (code) {
    case 'unconfigured':
    case 'invalid_input':
      return 'invalid_config'
    case 'auth_failed':
      return 'auth_expired'
    case 'tos_blocked':
      return 'revoked_consent'
    case 'rate_limited':
    case 'budget_exceeded':
      return 'rate_limit'
    case 'transient':
      return 'network'
    case 'provider_unavailable':
      return 'provider_downtime'
    case 'stale_cache':
      return 'delayed_data'
    case 'permanent':
    case 'not_found':
    case 'unsupported_capability':
      return 'application_regression'
    case 'disabled_by_flag':
    case 'demo_mode_forbidden':
      return null
  }
}

/** Maps an HTTP status onto the taxonomy; `null` when the status says nothing. */
export const incidentCategoryFromHttpStatus = (status: number): IncidentCategory | null => {
  if (status === 401) return 'auth_expired'
  if (status === 403) return 'revoked_consent'
  if (status === 429) return 'rate_limit'
  if (status === 408) return 'network'
  if (status >= 500 && status <= 599) return 'provider_downtime'
  if (status === 400 || status === 404 || status === 422) return 'application_regression'
  return null
}

export interface ProviderRunReport {
  readonly outcome: 'success' | 'failure' | 'skipped'
  readonly durationMs: number
  readonly attempts: number
  readonly errorClass?: IncidentCategory
}

/**
 * Turns a policy outcome into the run report fields of `recordRun`. A caller
 * cancellation is `skipped` (nobody failed); a timeout is `network`; any other
 * failure uses its HTTP status, else its retryable flag.
 */
export const toProviderRunReport = (
  outcome: ProviderOperationOutcome<unknown>
): ProviderRunReport => {
  const base = { durationMs: outcome.durationMs, attempts: outcome.attempts }
  if (outcome.ok) {
    return { ...base, outcome: 'success' }
  }
  const { error } = outcome
  if (error.kind === 'cancelled') {
    return { ...base, outcome: 'skipped' }
  }
  if (error.kind === 'timeout') {
    return { ...base, outcome: 'failure', errorClass: 'network' }
  }
  const fromStatus =
    error.status !== undefined ? incidentCategoryFromHttpStatus(error.status) : null
  return {
    ...base,
    outcome: 'failure',
    errorClass: fromStatus ?? (error.retryable ? 'network' : 'application_regression'),
  }
}
