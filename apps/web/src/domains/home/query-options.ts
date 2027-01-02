import { buildDemoHomeOverview, buildDemoTariffList } from '@finance-os/home/demo'
import { queryOptions } from '@tanstack/react-query'
import type { AuthMode } from '@/features/auth-types'
import { fetchHomeOverview, fetchHomeTariffs } from './api'

/**
 * Maison query factories. Demo mode builds the deterministic fixtures in
 * memory (no network, no provider); admin mode reads `/home/*`.
 */

export const HOME_HISTORY_DAYS = 400

export const homeQueryKeys = {
  all: ['home'] as const,
  overview: (mode: AuthMode | undefined) =>
    ['home', 'overview', mode ?? 'pending', HOME_HISTORY_DAYS] as const,
  tariffs: (mode: AuthMode | undefined) => ['home', 'tariffs', mode ?? 'pending'] as const,
}

export const homeOverviewQueryOptions = ({ mode }: { mode?: AuthMode }) =>
  queryOptions({
    queryKey: homeQueryKeys.overview(mode),
    queryFn: () =>
      mode === 'demo'
        ? buildDemoHomeOverview(HOME_HISTORY_DAYS)
        : fetchHomeOverview(HOME_HISTORY_DAYS),
    enabled: mode !== undefined,
    // Enedis publishes once a day: a minute of staleness is plenty for the owner.
    staleTime: mode === 'demo' ? Number.POSITIVE_INFINITY : 60_000,
  })

export const homeTariffsQueryOptions = ({ mode }: { mode?: AuthMode }) =>
  queryOptions({
    queryKey: homeQueryKeys.tariffs(mode),
    queryFn: () => (mode === 'demo' ? buildDemoTariffList() : fetchHomeTariffs()),
    enabled: mode !== undefined,
    staleTime: mode === 'demo' ? Number.POSITIVE_INFINITY : 60_000,
  })
