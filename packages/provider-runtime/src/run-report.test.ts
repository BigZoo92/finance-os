import { describe, expect, it } from 'bun:test'
import { PROVIDER_ERROR_CODES } from '@finance-os/provider-contract'
import { ProviderOperationError } from './policy'
import {
  INCIDENT_CATEGORIES,
  INCIDENT_CATEGORY_KIND,
  incidentCategoryFromHttpStatus,
  incidentCategoryFromProviderErrorCode,
  isIncidentCategory,
  toProviderRunReport,
} from './run-report'

const failed = (fields: Partial<ConstructorParameters<typeof ProviderOperationError>[0]>) => ({
  ok: false as const,
  attempts: 2,
  durationMs: 40,
  error: new ProviderOperationError({
    provider: 'demo',
    operation: 'list',
    kind: 'failed',
    retryable: false,
    message: 'x',
    ...fields,
  }),
})

describe('toProviderRunReport', () => {
  it('reports a success with duration and attempts', () => {
    expect(toProviderRunReport({ ok: true, value: 1, attempts: 1, durationMs: 12 })).toEqual({
      outcome: 'success',
      durationMs: 12,
      attempts: 1,
    })
  })

  it('treats a caller cancellation as skipped, never as a failure', () => {
    expect(toProviderRunReport(failed({ kind: 'cancelled' })).outcome).toBe('skipped')
  })

  it('classifies timeouts as network and statuses through the taxonomy', () => {
    expect(toProviderRunReport(failed({ kind: 'timeout', retryable: true })).errorClass).toBe(
      'network'
    )
    expect(toProviderRunReport(failed({ status: 429 })).errorClass).toBe('rate_limit')
    expect(toProviderRunReport(failed({ status: 401 })).errorClass).toBe('auth_expired')
    expect(toProviderRunReport(failed({ status: 503, retryable: true })).errorClass).toBe(
      'provider_downtime'
    )
  })

  it('falls back on the retryable flag when no status is known', () => {
    expect(toProviderRunReport(failed({ retryable: true })).errorClass).toBe('network')
    expect(toProviderRunReport(failed({ retryable: false })).errorClass).toBe(
      'application_regression'
    )
  })
})

describe('incident taxonomy', () => {
  it('gives every category exactly one kind', () => {
    for (const category of INCIDENT_CATEGORIES) {
      expect(INCIDENT_CATEGORY_KIND[category]).toBeDefined()
    }
    expect(isIncidentCategory('schema_change')).toBe(true)
    expect(isIncidentCategory('anything')).toBe(false)
  })

  it('maps every provider error code (or deliberately none)', () => {
    for (const code of PROVIDER_ERROR_CODES) {
      const category = incidentCategoryFromProviderErrorCode(code)
      expect(category === null || isIncidentCategory(category)).toBe(true)
    }
    expect(incidentCategoryFromProviderErrorCode('disabled_by_flag')).toBeNull()
  })

  it('ignores statuses that say nothing', () => {
    expect(incidentCategoryFromHttpStatus(302)).toBeNull()
  })
})
