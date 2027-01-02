import type {
  HomeEnergyOverview,
  HomeRefreshResponse,
  HomeTariffList,
  TariffInput,
} from '@finance-os/home/contracts'
import { apiFetch, apiRequest } from '@/lib/api'

/** Owner reads and mutations of `/home/*`. Demo mode never calls these (see query-options). */

export const fetchHomeOverview = (historyDays: number) =>
  apiFetch<HomeEnergyOverview>(`/home/energy/overview?historyDays=${historyDays}`)

export const fetchHomeTariffs = () => apiFetch<HomeTariffList>('/home/tariffs')

/**
 * The refresh answers 202 when queued, 429 while throttled and 409 when the
 * integration is not configured. A refusal is an expected answer, not an
 * error: the caller refetches the overview, whose `manualRefresh` gives the
 * exact reason and the next allowed time.
 */
export const postHomeRefresh = async (): Promise<HomeRefreshResponse> => {
  const result = await apiRequest<HomeRefreshResponse>('/home/energy/refresh', { method: 'POST' })
  if (result.ok) return result.data
  if (result.error.status === 429) return { ok: false, status: 'cooldown', nextAllowedAt: null }
  if (result.error.status === 409)
    return { ok: false, status: 'not_configured', nextAllowedAt: null }
  throw result.error
}

export const postHomeTariff = (input: TariffInput) =>
  apiFetch<HomeTariffList>('/home/tariffs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })

export const deleteHomeTariff = (id: string) =>
  apiFetch<HomeTariffList>(`/home/tariffs/${encodeURIComponent(id)}`, { method: 'DELETE' })
