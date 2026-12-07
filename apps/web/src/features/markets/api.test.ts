import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

import { fetchMarketsOverview, postMarketsRefresh } from './api'
import { getDemoMarketsOverview } from './demo-data'
import { marketQueryKeys, marketsOverviewQueryOptions } from './query-options'

const providerFailure = () =>
  new ApiRequestError({
    message: 'provider unavailable',
    status: 503,
    url: 'http://api.test/dashboard/markets/overview',
    path: '/dashboard/markets/overview',
  })

describe('markets api', () => {
  beforeEach(() => {
    apiFetchMock.mockReset()
  })

  it('rethrows the normalized error instead of returning the demo overview', async () => {
    const failure = providerFailure()
    apiFetchMock.mockRejectedValue(failure)

    await expect(fetchMarketsOverview()).rejects.toBe(failure)
  })

  it('keeps an empty live macro list empty instead of borrowing fixture values', async () => {
    const live = getDemoMarketsOverview()
    apiFetchMock.mockResolvedValue({
      ...live,
      dataset: { ...live.dataset, source: 'admin_live', mode: 'admin', isDemoData: false },
      watchlist: { ...live.watchlist, items: [] },
      macro: { ...live.macro, items: [] },
    })

    const result = await fetchMarketsOverview()

    expect(result.macro.items).toEqual([])
    // The watchlist fallback reuses the same live response, never fixture data.
    expect(result.watchlist.items).toEqual(live.panorama.items)
  })

  it('posts the manual refresh trigger to the refresh endpoint', async () => {
    apiFetchMock.mockResolvedValue({
      ok: true,
      requestId: 'req-markets-refresh',
    })

    await postMarketsRefresh()

    expect(apiFetchMock).toHaveBeenCalledWith('/dashboard/markets/refresh', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        trigger: 'manual',
      }),
    })
  })
})

describe('markets overview query at the demo/admin boundary', () => {
  beforeEach(() => {
    apiFetchMock.mockReset()
  })

  const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

  it('errors the admin query on an API failure instead of caching demo markets', async () => {
    apiFetchMock.mockRejectedValue(providerFailure())
    const queryClient = createQueryClient()
    const options = marketsOverviewQueryOptions({ mode: 'admin' })

    await expect(queryClient.query(options)).rejects.toBeInstanceOf(ApiRequestError)
    expect(queryClient.getQueryState(options.queryKey)?.status).toBe('error')
    expect(queryClient.getQueryData(options.queryKey)).toBeUndefined()
  })

  it('reads the API deterministic demo overview in demo mode', async () => {
    const demo = getDemoMarketsOverview()
    apiFetchMock.mockResolvedValue(demo)
    const queryClient = createQueryClient()

    const overview = await queryClient.query(marketsOverviewQueryOptions({ mode: 'demo' }))
    expect(overview.dataset).toMatchObject({ mode: 'demo', isDemoData: true })
    expect(apiFetchMock).toHaveBeenCalledWith('/dashboard/markets/overview')
  })

  it('refuses a demo overview answered to an admin session', async () => {
    apiFetchMock.mockResolvedValue(getDemoMarketsOverview())
    const queryClient = createQueryClient()

    await expect(
      queryClient.query(marketsOverviewQueryOptions({ mode: 'admin' }))
    ).rejects.toMatchObject({ status: 401, code: 'MODE_MISMATCH' })
  })

  it('keeps demo and admin overviews in separate cache entries under one invalidation prefix', () => {
    const demoKey = marketsOverviewQueryOptions({ mode: 'demo' }).queryKey
    const adminKey = marketsOverviewQueryOptions({ mode: 'admin' }).queryKey

    expect(demoKey).not.toEqual(adminKey)
    expect(demoKey.slice(0, 2)).toEqual(marketQueryKeys.overview())
    expect(adminKey.slice(0, 2)).toEqual(marketQueryKeys.overview())
  })
})
