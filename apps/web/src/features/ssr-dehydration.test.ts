import { dehydrate, QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'
import { ssrDehydrateOptions } from './ssr-dehydration'

// What an SSR read failure looks like: the internal URL and the response preview must not reach
// the page through the dehydrated query cache.
const ssrFailure = () =>
  new ApiRequestError({
    message: 'Database query failed',
    status: 500,
    code: 'DATABASE_ERROR',
    url: 'http://api-internal:3001/dashboard/goals',
    path: '/dashboard/goals',
    bodyPreview: '{"code":"DATABASE_ERROR"}',
  })

const serverClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

describe('ssrDehydrateOptions', () => {
  it('never serializes a query a strict loader prefetch left failed', async () => {
    const queryClient = serverClient()
    queryClient.setQueryData(['critical'], { ok: true })

    // A strict prefetch rejects the loader and leaves the errored query in the request cache.
    await expect(
      queryClient.fetchQuery({ queryKey: ['goals'], queryFn: () => Promise.reject(ssrFailure()) })
    ).rejects.toBeInstanceOf(ApiRequestError)
    expect(queryClient.getQueryState(['goals'])?.status).toBe('error')

    const dehydrated = dehydrate(queryClient, ssrDehydrateOptions)

    expect(dehydrated.queries.map(query => query.queryKey)).toEqual([['critical']])
    expect(JSON.stringify(dehydrated)).not.toContain('api-internal')
  })

  it('never serializes a query whose data survived a failed refetch', async () => {
    const queryClient = serverClient()
    queryClient.setQueryData(['goals'], { items: [] })

    await expect(
      queryClient.fetchQuery({
        queryKey: ['goals'],
        queryFn: () => Promise.reject(ssrFailure()),
        staleTime: 0,
      })
    ).rejects.toBeInstanceOf(ApiRequestError)

    expect(dehydrate(queryClient, ssrDehydrateOptions).queries).toEqual([])
  })

  it('streams a pending query and redacts its later rejection', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const queryClient = serverClient()
    let reject: (error: unknown) => void = () => undefined
    void queryClient
      .fetchQuery({
        queryKey: ['panel'],
        queryFn: () =>
          new Promise((_, fail) => {
            reject = fail
          }),
      })
      .catch(() => undefined)

    const [pending] = dehydrate(queryClient, ssrDehydrateOptions).queries
    expect(pending?.state.status).toBe('pending')

    reject(ssrFailure())
    const sent = await pending?.promise?.then(
      () => undefined,
      (error: unknown) => error
    )
    expect(sent).toBeInstanceOf(Error)
    expect(sent).not.toBeInstanceOf(ApiRequestError)
    expect(String(sent)).not.toContain('api-internal')
  })
})
