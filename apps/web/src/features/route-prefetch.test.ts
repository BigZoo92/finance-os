import { dehydrate, environmentManager, QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'
import { prefetchPanelInfiniteQuery, prefetchPanelQuery } from './route-prefetch'

const initialIsServer = environmentManager.isServer()

afterEach(() => {
  environmentManager.setIsServer(() => initialIsServer)
})

// What an SSR read failure looks like: the internal URL and the response preview must not
// reach the page through the dehydrated query cache.
const ssrFailure = () =>
  new ApiRequestError({
    message: 'Database query failed',
    status: 500,
    code: 'DATABASE_ERROR',
    url: 'http://api-internal:3001/dashboard/summary?range=30d',
    path: '/dashboard/summary',
    bodyPreview: '{"code":"DATABASE_ERROR"}',
  })

const failingPanel = () => ({
  queryKey: ['panel'] as const,
  queryFn: () => Promise.reject(ssrFailure()),
})

describe('prefetchPanelQuery', () => {
  it('resolves when the panel read fails, so the route loader never rejects', async () => {
    const queryClient = new QueryClient()

    await expect(prefetchPanelQuery(queryClient, failingPanel())).resolves.toBeUndefined()
  })

  it('drops the failed query on the server so SSR never dehydrates the error', async () => {
    environmentManager.setIsServer(() => true)
    const queryClient = new QueryClient()
    queryClient.setQueryData(['critical'], { ok: true })

    await prefetchPanelQuery(queryClient, failingPanel())

    expect(queryClient.getQueryState(['panel'])).toBeUndefined()
    // The router SSR integration dehydrates every cached query, errored ones included.
    const dehydrated = dehydrate(queryClient, { shouldDehydrateQuery: () => true })
    expect(dehydrated.queries.map(query => query.queryKey)).toEqual([['critical']])
  })

  it('keeps the errored query in the browser so the mounted useQuery retries it', async () => {
    environmentManager.setIsServer(() => false)
    const queryClient = new QueryClient()

    await prefetchPanelQuery(queryClient, failingPanel())

    expect(queryClient.getQueryState(['panel'])?.status).toBe('error')
    expect(queryClient.getQueryData(['panel'])).toBeUndefined()
  })

  it('caches a successful read and reuses cached data like the strict prefetch', async () => {
    const queryClient = new QueryClient()
    const queryFn = vi.fn(() => Promise.resolve({ value: 1 }))

    await prefetchPanelQuery(queryClient, { queryKey: ['panel'], queryFn, staleTime: 0 })
    await prefetchPanelQuery(queryClient, { queryKey: ['panel'], queryFn, staleTime: 0 })

    expect(queryClient.getQueryData(['panel'])).toEqual({ value: 1 })
    expect(queryFn).toHaveBeenCalledOnce()
  })
})

describe('prefetchPanelInfiniteQuery', () => {
  const pages = (queryFn: () => Promise<{ items: number[] }>) => ({
    queryKey: ['pages'] as const,
    queryFn,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: () => undefined,
  })

  it('resolves and drops a failed infinite panel on the server', async () => {
    environmentManager.setIsServer(() => true)
    const queryClient = new QueryClient()

    await expect(
      prefetchPanelInfiniteQuery(
        queryClient,
        pages(() => Promise.reject(ssrFailure()))
      )
    ).resolves.toBeUndefined()

    expect(queryClient.getQueryState(['pages'])).toBeUndefined()
  })

  it('caches the first page of a successful read', async () => {
    const queryClient = new QueryClient()

    await prefetchPanelInfiniteQuery(
      queryClient,
      pages(() => Promise.resolve({ items: [1, 2] }))
    )

    expect(queryClient.getQueryData(['pages'])).toEqual({
      pages: [{ items: [1, 2] }],
      pageParams: [undefined],
    })
  })
})
