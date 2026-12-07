import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '@/lib/api'
import type { RecoverStaleRunsResponse } from './api'
import type { RefreshRunExecutionResponse } from './types'
import {
  getFullRefreshFeedback,
  getOpsMutationErrorMessage,
  getRecoveryFeedbackMessage,
  isRefreshStatusActive,
} from './view-state'

const makeRecoveryResult = (
  overrides: Partial<RecoverStaleRunsResponse>
): RecoverStaleRunsResponse => ({
  ok: true,
  requestId: 'req-recovery',
  recoveredCount: 0,
  skippedCount: 0,
  recovered: [],
  skipped: [],
  ...overrides,
})

describe('ops refresh view state', () => {
  it('treats only queued and running refresh job statuses as active', () => {
    expect(isRefreshStatusActive('queued')).toBe(true)
    expect(isRefreshStatusActive('running')).toBe(true)
    expect(isRefreshStatusActive('success')).toBe(false)
    expect(isRefreshStatusActive('partial')).toBe(false)
    expect(isRefreshStatusActive('failed')).toBe(false)
    expect(isRefreshStatusActive('degraded')).toBe(false)
    expect(isRefreshStatusActive('timed_out')).toBe(false)
  })

  it('reports background-only recovery as success', () => {
    expect(
      getRecoveryFeedbackMessage(
        makeRecoveryResult({
          recoveredCount: 2,
          backgroundRecoveredCount: 2,
        })
      )
    ).toBe('2 exécutions ont été récupérées.')
  })

  it('reports skipped candidates as controlled recovery rather than generic failure', () => {
    expect(
      getRecoveryFeedbackMessage(
        makeRecoveryResult({
          skippedCount: 1,
          warning: 'recoverStaleAdvisorManualOperations use case is not wired.',
        })
      )
    ).toBe('Aucune exécution n’a été modifiée. 1 est restée active.')
  })
})

const apiError = (status: number | 'network_error', code?: string, requestId?: string) =>
  new ApiRequestError({
    message: 'raw API message, never shown',
    status,
    url: 'http://localhost:3000/api/ops/refresh/all',
    path: '/ops/refresh/all',
    ...(code ? { code } : {}),
    ...(requestId ? { requestId } : {}),
  })

describe('ops mutation error messages', () => {
  const action = 'Le lancement global n’a pas pu démarrer.'

  it('names the database failure with its code and request id', () => {
    expect(getOpsMutationErrorMessage(action, apiError(500, 'DATABASE_ERROR', 'req-1'))).toBe(
      'Le lancement global n’a pas pu démarrer. Une requête base de données a échoué. Consultez les logs API avec l’identifiant de requête. (DATABASE_ERROR, requête req-1)'
    )
  })

  it('tells the owner when the internal API is down', () => {
    const message = getOpsMutationErrorMessage(action, apiError(502, 'API_UNAVAILABLE', 'req-2'))
    expect(message).toContain('L’API interne ne répond pas.')
    expect(message).toContain('(API_UNAVAILABLE, requête req-2)')
  })

  it('asks for an admin session on 403 and 401', () => {
    expect(getOpsMutationErrorMessage(action, apiError(403, 'DEMO_MODE_FORBIDDEN'))).toBe(
      'Le lancement global n’a pas pu démarrer. Session admin requise. Reconnectez-vous puis relancez. (DEMO_MODE_FORBIDDEN)'
    )
    expect(getOpsMutationErrorMessage(action, apiError(401))).toContain('(HTTP_401)')
  })

  it('covers network failures, unknown 5xx and non-API errors without leaking raw messages', () => {
    expect(getOpsMutationErrorMessage(action, apiError('network_error'))).toContain(
      '(NETWORK_ERROR)'
    )
    const internal = getOpsMutationErrorMessage(action, apiError(500, 'INTERNAL_ERROR'))
    expect(internal).toContain('Erreur interne de l’API.')
    expect(internal).not.toContain('raw API message')
    expect(getOpsMutationErrorMessage(action, new Error('boom'))).toContain('(UNKNOWN_ERROR)')
  })
})

describe('full refresh feedback', () => {
  const base = {
    ok: true,
    requestId: 'req-run',
    runId: 'refresh-1',
    runKind: 'manual',
    triggerSource: 'manual-global',
    dryRun: false,
    startedAt: '2026-12-04T10:00:00.000Z',
    finishedAt: '2026-12-04T10:00:30.000Z',
    durationMs: 30_000,
    jobs: [],
    failedJobs: [],
    disabledJobs: [],
    operation: null,
    warning: null,
  } satisfies Omit<RefreshRunExecutionResponse, 'status'>

  it('reports success, degraded and failed runs differently', () => {
    expect(getFullRefreshFeedback({ ...base, status: 'success' })).toEqual({
      label: 'L’ensemble des jobs a terminé son exécution.',
      tone: 'positive',
    })
    expect(getFullRefreshFeedback({ ...base, status: 'partial' }).tone).toBe('attention')
    expect(
      getFullRefreshFeedback({ ...base, ok: false, status: 'failed', failedJobs: ['news-finance'] })
    ).toEqual({
      label: 'Lancement global terminé avec 1 job en échec : news-finance.',
      tone: 'negative',
    })
  })
})
