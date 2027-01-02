import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '@/lib/api'
import { authQueryKeys } from './auth-query-options'
import { isAdminSessionLostError, watchAdminSessionLoss } from './auth-session-loss'
import type { AuthMeResponse } from './auth-types'

const apiError = (status: number | 'network_error', code?: string) =>
  new ApiRequestError({
    message: 'Request failed',
    status,
    url: 'http://api.test/dashboard/summary',
    path: '/dashboard/summary',
    ...(code ? { code } : {}),
  })

const failRead = (queryClient: QueryClient, error: Error) =>
  queryClient
    .query({ queryKey: ['dashboard', 'summary', '30d'], queryFn: () => Promise.reject(error) })
    .catch(() => undefined)

const watchWithMode = (mode: AuthMeResponse['mode']) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData<AuthMeResponse>(authQueryKeys.me(), { mode, user: null })
  return { queryClient, stop: watchAdminSessionLoss(queryClient) }
}

const authInvalidated = (queryClient: QueryClient) =>
  queryClient.getQueryState(authQueryKeys.me())?.isInvalidated

describe('isAdminSessionLostError', () => {
  it('recognizes the API signals for a missing admin session', () => {
    expect(isAdminSessionLostError(apiError(401))).toBe(true)
    expect(isAdminSessionLostError(apiError(403, 'DEMO_MODE_FORBIDDEN'))).toBe(true)
  })

  it('ignores every other failure', () => {
    expect(isAdminSessionLostError(apiError(403))).toBe(false)
    expect(isAdminSessionLostError(apiError(503))).toBe(false)
    expect(isAdminSessionLostError(apiError('network_error'))).toBe(false)
    expect(isAdminSessionLostError(new Error('401'))).toBe(false)
  })
})

describe('watchAdminSessionLoss', () => {
  it('re-resolves the mode through /auth/me when an admin read loses its session', async () => {
    const { queryClient, stop } = watchWithMode('admin')

    await failRead(queryClient, apiError(401))

    expect(authInvalidated(queryClient)).toBe(true)
    stop()
  })

  it('drops every non-auth query read under the lost owner session', async () => {
    const { queryClient, stop } = watchWithMode('admin')
    // Owner-scoped data cached while the session was valid (Rift private view, owner settings).
    queryClient.setQueryData(['rift', 'overview'], { provenance: 'private' })
    queryClient.setQueryData(['rift', 'owner'], { publicationEnabled: true })
    queryClient.setQueryData(['chess', 'owner', 'journal'], { items: ['private note'] })

    await failRead(queryClient, apiError(401))
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(queryClient.getQueryData(['rift', 'overview'])).toBeUndefined()
    expect(queryClient.getQueryData(['rift', 'owner'])).toBeUndefined()
    expect(queryClient.getQueryData(['chess', 'owner', 'journal'])).toBeUndefined()
    expect(queryClient.getQueryData(['dashboard', 'summary', '30d'])).toBeUndefined()
    expect(queryClient.getQueryState(authQueryKeys.me())).toBeDefined()
    stop()
  })

  it('keeps the session for ordinary failures, demo mode, and after unsubscribing', async () => {
    const admin = watchWithMode('admin')
    await failRead(admin.queryClient, apiError(503))
    expect(authInvalidated(admin.queryClient)).toBe(false)
    admin.stop()
    await failRead(admin.queryClient, apiError(401))
    expect(authInvalidated(admin.queryClient)).toBe(false)

    const demo = watchWithMode('demo')
    await failRead(demo.queryClient, apiError(401))
    expect(authInvalidated(demo.queryClient)).toBe(false)
    demo.stop()
  })
})
