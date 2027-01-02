import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { clearPrivateQueriesAfterLogout } from '@/domains/shared/auth-transition'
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
 * Session expiry follows the logout boundary and never keeps owner data: `/auth/me` (the single
 * mode source of truth) is refreshed first, then every non-auth query read under the lost owner
 * session is dropped (inactive) or reset and refetched under the demo session (mounted), with
 * the same rule as logout (`clearPrivateQueriesAfterLogout`). An expired session lands in the
 * labelled demo mode with its login entry, exactly as on a reload. No redirect to `/login`,
 * because demo is the default mode; only the admin-only Powens callback redirects.
 */
export const watchAdminSessionLoss = (queryClient: QueryClient) => {
  let clearing: Promise<void> | null = null
  return queryClient.getQueryCache().subscribe(event => {
    if (event.type !== 'updated' || event.action.type !== 'error') return
    if (!isAdminSessionLostError(event.action.error)) return
    if (queryClient.getQueryData<AuthMeResponse>(authQueryKeys.me())?.mode !== 'admin') return
    if (clearing) return
    clearing = clearPrivateQueriesAfterLogout(queryClient).finally(() => {
      clearing = null
    })
  })
}

export const useAdminSessionLossWatch = () => {
  const queryClient = useQueryClient()
  useEffect(() => watchAdminSessionLoss(queryClient), [queryClient])
}
