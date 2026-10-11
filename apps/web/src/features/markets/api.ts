import { apiFetch } from '@/lib/api'
import type { DashboardMarketsOverviewResponse, DashboardMarketsRefreshResponse } from './types'

// Admin path only: the demo overview comes from the query factory's demo branch. A failed read
// propagates as the normalized `ApiRequestError`, and an empty live macro list stays empty
// instead of borrowing fixture values.
export const fetchMarketsOverview = async () => {
  const response = await apiFetch<DashboardMarketsOverviewResponse>('/dashboard/markets/overview')

  return {
    ...response,
    watchlist: {
      ...response.watchlist,
      items:
        response.watchlist.items.length > 0 ? response.watchlist.items : response.panorama.items,
    },
  }
}

export const postMarketsRefresh = async () => {
  return apiFetch<DashboardMarketsRefreshResponse>('/dashboard/markets/refresh', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      trigger: 'manual',
    }),
  })
}
