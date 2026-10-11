import { environmentManager, queryOptions, skipToken } from '@tanstack/react-query'
import type { AuthMode } from '@/features/auth-types'
import { ApiRequestError } from '@/lib/api'
import {
  fetchDecisionEpisode,
  fetchDecisionEpisodes,
  fetchDecisionSettings,
  fetchFlashList,
  fetchHeldInstruments,
  fetchInvestmentsDecision,
  fetchLab,
  fetchMonthlyReport,
  fetchPerformance,
} from './api'

/*
 * Every key carries the mode, so the demo decision can never answer an admin read from cache.
 * `intelligenceQueryKeys.all` is the invalidation root for the owner response, the cycle and the
 * decision settings: a new household, policy or classification refreshes the settings, the
 * instruments and the decision reads together.
 */
export const intelligenceQueryKeys = {
  all: ['intelligence'] as const,
  investments: (mode?: AuthMode) =>
    [...intelligenceQueryKeys.all, 'investments', ...(mode ? [mode] : [])] as const,
  episode: (episodeId: string, mode?: AuthMode) =>
    [...intelligenceQueryKeys.all, 'episode', episodeId, ...(mode ? [mode] : [])] as const,
  episodes: (limit: number, mode?: AuthMode) =>
    [...intelligenceQueryKeys.all, 'episodes', limit, ...(mode ? [mode] : [])] as const,
  settings: (mode?: AuthMode) =>
    [...intelligenceQueryKeys.all, 'settings', ...(mode ? [mode] : [])] as const,
  instruments: (mode?: AuthMode) =>
    [...intelligenceQueryKeys.all, 'instruments', ...(mode ? [mode] : [])] as const,
  performance: (mode?: AuthMode) =>
    [...intelligenceQueryKeys.all, 'performance', ...(mode ? [mode] : [])] as const,
  /** `current` is the API's own current month (no `month` sent). */
  report: (month: string | undefined, mode?: AuthMode) =>
    [...intelligenceQueryKeys.all, 'report', month ?? 'current', ...(mode ? [mode] : [])] as const,
  flash: (mode?: AuthMode) =>
    [...intelligenceQueryKeys.all, 'flash', ...(mode ? [mode] : [])] as const,
  /** Lab writes invalidate this root only: the lab never changes a decision. */
  lab: (mode?: AuthMode) => [...intelligenceQueryKeys.all, 'lab', ...(mode ? [mode] : [])] as const,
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

/** Household profile and investment policy the next decision cycle will use. */
export const decisionSettingsQueryOptions = ({ mode }: { mode: AuthMode | undefined }) =>
  queryOptions({
    queryKey: intelligenceQueryKeys.settings(mode),
    queryFn: mode ? () => fetchDecisionSettings(mode) : skipToken,
    staleTime: staleTimeFor(mode),
    retry: retryTransient,
  })

export const heldInstrumentsQueryOptions = ({ mode }: { mode: AuthMode | undefined }) =>
  queryOptions({
    queryKey: intelligenceQueryKeys.instruments(mode),
    queryFn: mode ? () => fetchHeldInstruments(mode) : skipToken,
    staleTime: staleTimeFor(mode),
    retry: retryTransient,
  })

export const performanceQueryOptions = ({ mode }: { mode: AuthMode | undefined }) =>
  queryOptions({
    queryKey: intelligenceQueryKeys.performance(mode),
    queryFn: mode ? () => fetchPerformance(mode) : skipToken,
    staleTime: staleTimeFor(mode),
    retry: retryTransient,
  })

export const monthlyReportQueryOptions = ({
  mode,
  month,
}: {
  mode: AuthMode | undefined
  month?: string | undefined
}) =>
  queryOptions({
    queryKey: intelligenceQueryKeys.report(month, mode),
    queryFn: mode ? () => fetchMonthlyReport({ month, mode }) : skipToken,
    staleTime: staleTimeFor(mode),
    retry: retryTransient,
  })

export const flashListQueryOptions = ({ mode }: { mode: AuthMode | undefined }) =>
  queryOptions({
    queryKey: intelligenceQueryKeys.flash(mode),
    queryFn: mode ? () => fetchFlashList(mode) : skipToken,
    staleTime: staleTimeFor(mode),
    retry: retryTransient,
  })

export const labQueryOptions = ({ mode }: { mode: AuthMode | undefined }) =>
  queryOptions({
    queryKey: intelligenceQueryKeys.lab(mode),
    queryFn: mode ? () => fetchLab(mode) : skipToken,
    staleTime: staleTimeFor(mode),
    retry: retryTransient,
  })
