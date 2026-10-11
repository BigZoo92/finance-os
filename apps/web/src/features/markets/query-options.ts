import { queryOptions } from '@tanstack/react-query'
import type { AuthMode } from '../auth-types'
import { fetchMarketsOverview } from './api'

export const marketQueryKeys = {
  all: ['markets'] as const,
  overview: (mode?: AuthMode) =>
    [...marketQueryKeys.all, 'overview', ...(mode ? [mode] : [])] as const,
}

// Demo visitors get the deterministic overview without any API call; it is loaded on demand so
// admin bundles never carry demo data. Admin reads the API and surfaces its failures.
export const marketsOverviewQueryOptions = ({ mode }: { mode?: AuthMode } = {}) =>
  queryOptions({
    queryKey: marketQueryKeys.overview(mode),
    queryFn: async () => {
      if (mode === 'demo') {
        const { getDemoMarketsOverview } = await import('./demo-data')
        return getDemoMarketsOverview()
      }
      return fetchMarketsOverview()
    },
    enabled: mode !== undefined,
    staleTime: mode === 'demo' ? Number.POSITIVE_INFINITY : 30_000,
  })
