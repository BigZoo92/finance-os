import { queryOptions } from '@tanstack/react-query'
import { ApiRequestError } from '@/lib/api'
import type { AuthMode } from '../auth-types'
import { fetchMarketsOverview } from './api'

export const marketQueryKeys = {
  all: ['markets'] as const,
  overview: (mode?: AuthMode) =>
    [...marketQueryKeys.all, 'overview', ...(mode ? [mode] : [])] as const,
}

// Both modes read the API: the demo answer is the API's deterministic fixture pack (no provider,
// no database), the admin answer is live data whose failures surface as errors. An answer labelled
// with the other mode (an expired admin session served the demo) fails as a lost session instead
// of being shown as the owner's markets.
export const marketsOverviewQueryOptions = ({ mode }: { mode?: AuthMode } = {}) =>
  queryOptions({
    queryKey: marketQueryKeys.overview(mode),
    queryFn: async () => {
      const overview = await fetchMarketsOverview()
      // The demo fixture pack carries no dataset block: its source names it.
      const answered =
        overview.dataset?.mode ?? (overview.source === 'demo_fixture' ? 'demo' : 'admin')
      if (answered !== mode) {
        throw new ApiRequestError({
          message: 'Markets read returned another mode',
          status: 401,
          code: 'MODE_MISMATCH',
          url: '/dashboard/markets/overview',
          path: '/dashboard/markets/overview',
        })
      }
      return overview
    },
    enabled: mode !== undefined,
    staleTime: mode === 'demo' ? Number.POSITIVE_INFINITY : 30_000,
  })
