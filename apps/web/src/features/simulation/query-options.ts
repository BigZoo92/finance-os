import { queryOptions, skipToken } from '@tanstack/react-query'
import type { AuthMode } from '@/features/auth-types'
import { retryTransient } from '@/features/intelligence/query-options'
import { fetchSimulationState } from './api'

/*
 * The key carries the mode, so the empty demo state never answers an admin read from cache.
 * Every simulation write invalidates `simulationQueryKeys.all`; none of them changes a decision.
 */
export const simulationQueryKeys = {
  all: ['simulation'] as const,
  state: (mode?: AuthMode) =>
    [...simulationQueryKeys.all, 'state', ...(mode ? [mode] : [])] as const,
}

export const simulationStateQueryOptions = ({ mode }: { mode: AuthMode | undefined }) =>
  queryOptions({
    queryKey: simulationQueryKeys.state(mode),
    queryFn: mode ? () => fetchSimulationState(mode) : skipToken,
    // The demo state is fixed; the admin one changes only through the owner's own writes.
    staleTime: mode === 'demo' ? Number.POSITIVE_INFINITY : 30_000,
    retry: retryTransient,
  })
