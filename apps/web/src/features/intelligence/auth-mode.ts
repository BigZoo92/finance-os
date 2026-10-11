import { type QueryClient, useQuery } from '@tanstack/react-query'
import { authMeQueryOptions } from '@/features/auth-query-options'
import type { AuthMode } from '@/features/auth-types'
import { resolveAuthViewState } from '@/features/auth-view-state'

/*
 * Mode resolution shared by the decision pages: `/auth/me` is the source of truth, read strictly
 * in the loader (its failure reaches the route error boundary) and from the same cache in the page.
 */

const toMode = (mode: string | undefined): AuthMode | undefined =>
  mode === 'admin' ? 'admin' : mode === 'demo' ? 'demo' : undefined

export const loadAuthMode = async (queryClient: QueryClient) =>
  toMode((await queryClient.fetchQuery(authMeQueryOptions())).mode)

/** `undefined` while the mode is pending: queries keyed on it stay idle. */
export const useAuthMode = (): AuthMode | undefined => {
  const authQuery = useQuery(authMeQueryOptions())
  const state = resolveAuthViewState({
    isPending: authQuery.isPending,
    ...(authQuery.data?.mode ? { mode: authQuery.data.mode } : {}),
  })
  return state === 'pending' ? undefined : state
}
