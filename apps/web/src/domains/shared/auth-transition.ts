import type { QueryClient } from '@tanstack/react-query'
import { authQueryKeys } from '@/features/auth-query-options'

const isAuthQuery = (queryKey: readonly unknown[]) => queryKey[0] === authQueryKeys.all[0]

/**
 * Logout boundary for every domain (P-13): nothing read under the owner session survives in
 * the client cache. Inactive queries are dropped; mounted ones are reset (their data goes back
 * to pending) and refetch under the demo session. The `/auth/me` entry is refreshed first so
 * the refetches already resolve the demo mode. Domain query keys do not need to be listed here.
 */
export const clearPrivateQueriesAfterLogout = async (
  queryClient: Pick<QueryClient, 'invalidateQueries' | 'removeQueries' | 'resetQueries'>
) => {
  await queryClient.invalidateQueries({ queryKey: authQueryKeys.me(), refetchType: 'all' })
  queryClient.removeQueries({
    predicate: query => !isAuthQuery(query.queryKey) && !query.isActive(),
  })
  await queryClient.resetQueries({ predicate: query => !isAuthQuery(query.queryKey) })
}
