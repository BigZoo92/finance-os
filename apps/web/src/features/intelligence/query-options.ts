import { environmentManager, queryOptions, skipToken } from '@tanstack/react-query'
import type { AuthMode } from '@/features/auth-types'
import { ApiRequestError } from '@/lib/api'
import { fetchDecisionEpisode, fetchDecisionEpisodes, fetchInvestmentsDecision } from './api'

/*
 * Every key carries the mode, so the demo decision can never answer an admin read from cache.
 * `intelligenceQueryKeys.all` is the invalidation root for the owner response and the cycle.
 */
export const intelligenceQueryKeys = {
  all: ['intelligence'] as const,
  investments: (mode?: AuthMode) =>
    [...intelligenceQueryKeys.all, 'investments', ...(mode ? [mode] : [])] as const,
  episode: (episodeId: string, mode?: AuthMode) =>
    [...intelligenceQueryKeys.all, 'episode', episodeId, ...(mode ? [mode] : [])] as const,
  episodes: (limit: number, mode?: AuthMode) =>
    [...intelligenceQueryKeys.all, 'episodes', limit, ...(mode ? [mode] : [])] as const,
}

export const DECISION_HISTORY_LIMIT = 12

// The demo decision is deterministic; the admin one changes with a cycle or a response.
const staleTimeFor = (mode: AuthMode | undefined) =>
  mode === 'demo' ? Number.POSITIVE_INFINITY : 30_000

/**
 * A client error (lost session, unknown episode) is final: retrying cannot change it. Other
 * failures keep the TanStack defaults: three retries in the browser, none during SSR.
 */
export const retryTransient = (failureCount: number, error: Error) => {
  if (
    error instanceof ApiRequestError &&
    typeof error.status === 'number' &&
    error.status >= 400 &&
    error.status < 500
  ) {
    return false
  }
  return !environmentManager.isServer() && failureCount < 3
}

/** The current decision, or the decision of one past episode when `episodeId` is set. */
export const decisionViewQueryOptions = ({
  mode,
  episodeId,
}: {
  mode: AuthMode | undefined
  episodeId?: string | undefined
}) =>
  queryOptions({
    queryKey: episodeId
      ? intelligenceQueryKeys.episode(episodeId, mode)
      : intelligenceQueryKeys.investments(mode),
    queryFn: mode
      ? () =>
          episodeId ? fetchDecisionEpisode({ episodeId, mode }) : fetchInvestmentsDecision(mode)
      : skipToken,
    staleTime: staleTimeFor(mode),
    retry: retryTransient,
  })

export const decisionEpisodesQueryOptions = ({
  mode,
  limit = DECISION_HISTORY_LIMIT,
}: {
  mode: AuthMode | undefined
  limit?: number
}) =>
  queryOptions({
    queryKey: intelligenceQueryKeys.episodes(limit, mode),
    queryFn: mode ? () => fetchDecisionEpisodes({ limit, mode }) : skipToken,
    staleTime: staleTimeFor(mode),
    retry: retryTransient,
  })
