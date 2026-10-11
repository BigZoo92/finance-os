import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ApiRequestError } from '@/lib/api'
import { authQueryKeys } from './auth-query-options'
import type { AuthMeResponse } from './auth-types'

/**
 * The API reports a missing admin session with a 401, or with its 403 `DEMO_MODE_FORBIDDEN`
 * on admin-only reads.
 */
export const isAdminSessionLostError = (error: unknown): boolean =>
  error instanceof ApiRequestError &&
  (error.status === 401 || (error.status === 403 && error.code === 'DEMO_MODE_FORBIDDEN'))

/**
 * Session expiry follows the existing auth flow and never falls back to demo data. The failed
 * panel keeps its unavailable state, and `/auth/me` (the single mode source of truth, also
 * invalidated by logout) is invalidated so the shell re-resolves the session: an expired one
 * lands in the labelled demo mode with its login entry, exactly as on a reload. No redirect to
 * `/login`, because demo is the default mode; only the admin-only Powens callback redirects.
 */
export const watchAdminSessionLoss = (queryClient: QueryClient) =>
  queryClient.getQueryCache().subscribe(event => {
    if (event.type !== 'updated' || event.action.type !== 'error') return
    if (!isAdminSessionLostError(event.action.error)) return
    if (queryClient.getQueryData<AuthMeResponse>(authQueryKeys.me())?.mode !== 'admin') return
    void queryClient.invalidateQueries({ queryKey: authQueryKeys.me() })
  })

export const useAdminSessionLossWatch = () => {
  const queryClient = useQueryClient()
  useEffect(() => watchAdminSessionLoss(queryClient), [queryClient])
}
