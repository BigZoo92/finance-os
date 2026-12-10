/**
 * Maps existing Finance sync outcomes onto integration run reports without
 * changing their semantics: the Powens and external-investment jobs keep
 * their own status columns and sync runs; the runtime only receives a copy
 * (outcome, category, duration, request id). Unknown Finance failures are
 * classified as transient, never as code defects, so Finance connectors are
 * never repair candidates by accident.
 */
import type { IncidentCategory, RecordRunInput } from '@finance-os/integrations'
import { incidentCategoryFromHttpStatus } from '@finance-os/provider-runtime/run-report'

export const powensRunReport = (input: {
  readonly result: 'success' | 'error' | 'reconnect_required'
  readonly durationMs: number
  readonly requestId: string
  readonly statusCode?: number | null
}): RecordRunInput => {
  if (input.result === 'success') {
    return {
      provider: 'powens',
      operation: 'sync',
      outcome: 'success',
      durationMs: input.durationMs,
      requestId: input.requestId,
    }
  }
  const errorClass: IncidentCategory =
    input.result === 'reconnect_required'
      ? 'auth_expired'
      : ((typeof input.statusCode === 'number'
          ? incidentCategoryFromHttpStatus(input.statusCode)
          : null) ?? 'network')
  return {
    provider: 'powens',
    operation: 'sync',
    outcome: 'failure',
    // A Powens 4xx is not a code defect of ours until a human says so.
    errorClass: errorClass === 'application_regression' ? 'provider_downtime' : errorClass,
    durationMs: input.durationMs,
    requestId: input.requestId,
  }
}

const EXTERNAL_CODE_RULES: ReadonlyArray<readonly [RegExp, IncidentCategory]> = [
  [/AUTH|CREDENTIAL|SIGNATURE|FORBIDDEN|UNAUTHORI[SZ]ED/i, 'auth_expired'],
  [/RATE|THROTTL|429/i, 'rate_limit'],
  [/TIMEOUT|NETWORK|ECONN|FETCH/i, 'network'],
  [/CONFIG|MISSING|NOT_CONFIGURED/i, 'invalid_config'],
  [/STALE|DELAY|NOT_READY|PENDING/i, 'delayed_data'],
]

export const externalInvestmentRunReport = (input: {
  readonly provider: 'ibkr' | 'binance'
  readonly outcome: 'success' | 'degraded' | 'failed' | 'skipped'
  readonly errorCode?: string | null
  readonly durationMs: number
  readonly requestId: string
}): RecordRunInput => {
  const base = {
    provider: input.provider,
    operation: 'sync',
    durationMs: input.durationMs,
    requestId: input.requestId,
  }
  if (input.outcome === 'success' || input.outcome === 'degraded')
    return { ...base, outcome: 'success' }
  if (input.outcome === 'skipped')
    return { ...base, outcome: 'skipped', skipReason: 'not_configured' }
  const code = input.errorCode ?? ''
  const errorClass =
    EXTERNAL_CODE_RULES.find(([pattern]) => pattern.test(code))?.[1] ?? 'provider_downtime'
  return { ...base, outcome: 'failure', errorClass }
}
