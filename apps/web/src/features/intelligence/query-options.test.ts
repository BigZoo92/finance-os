import { environmentManager, QueryClient, skipToken } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

import { postDecisionCycle, postRecommendationResponse } from './api'
import {
  decisionEpisodesQueryOptions,
  decisionViewQueryOptions,
  intelligenceQueryKeys,
  retryTransient,
} from './query-options'

const initialIsServer = environmentManager.isServer()

const view = (mode: 'demo' | 'admin') => ({ mode, status: 'ready' })
const episodes = (mode: 'demo' | 'admin') => ({
  mode,
  items: [],
  chain: { verified: true, checked: 0, problems: 0 },
})

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

beforeEach(() => {
  apiFetchMock.mockReset()
})
afterEach(() => environmentManager.setIsServer(() => initialIsServer))

describe('intelligence query keys', () => {
  it('carry the mode so demo and admin decisions never share a cache entry', () => {
    expect(decisionViewQueryOptions({ mode: 'demo' }).queryKey).toEqual([
      'intelligence',
      'investments',
      'demo',
    ])
    expect(decisionViewQueryOptions({ mode: 'admin' }).queryKey).toEqual([
      'intelligence',
      'investments',
      'admin',
    ])
    expect(decisionViewQueryOptions({ mode: 'admin', episodeId: 'ep-1' }).queryKey).toEqual([
      'intelligence',
      'episode',
      'ep-1',
      'admin',
    ])
    expect(decisionEpisodesQueryOptions({ mode: 'demo' }).queryKey).toEqual([
      'intelligence',
      'episodes',
      12,
      'demo',
    ])
    expect(intelligenceQueryKeys.investments('admin').slice(0, 1)).toEqual(
      intelligenceQueryKeys.all
    )
  })

  it('does not read anything before the mode is resolved', () => {
    expect(decisionViewQueryOptions({ mode: undefined }).queryFn).toBe(skipToken)
    expect(decisionEpisodesQueryOptions({ mode: undefined }).queryFn).toBe(skipToken)
  })
})

describe('intelligence fetchers', () => {
  it.each(['demo', 'admin'] as const)(
    'reads the %s decision from the API, the single source of the demo too',
    async mode => {
      apiFetchMock.mockResolvedValueOnce(view(mode))

      const data = await createQueryClient().fetchQuery(decisionViewQueryOptions({ mode }))

      expect(apiFetchMock).toHaveBeenCalledWith('/dashboard/intelligence/investments')
      expect(data).toEqual(view(mode))
    }
  )

  it('reads one episode by its encoded id and the history with its limit', async () => {
    apiFetchMock.mockResolvedValueOnce(view('admin')).mockResolvedValueOnce(episodes('admin'))
    const queryClient = createQueryClient()

    await queryClient.fetchQuery(decisionViewQueryOptions({ mode: 'admin', episodeId: 'a/b c' }))
    await queryClient.fetchQuery(decisionEpisodesQueryOptions({ mode: 'admin', limit: 5 }))

    expect(apiFetchMock).toHaveBeenNthCalledWith(1, '/dashboard/intelligence/episodes/a%2Fb%20c')
    expect(apiFetchMock).toHaveBeenNthCalledWith(2, '/dashboard/intelligence/episodes?limit=5')
  })

  it('refuses the demo decision on an admin read, as a lost session', async () => {
    apiFetchMock.mockResolvedValueOnce(view('demo'))

    const read = createQueryClient().fetchQuery(decisionViewQueryOptions({ mode: 'admin' }))

    await expect(read).rejects.toMatchObject({ status: 401, code: 'MODE_MISMATCH' })
  })

  it('refuses an admin history on a demo read', async () => {
    apiFetchMock.mockResolvedValueOnce(episodes('admin'))

    const read = createQueryClient().fetchQuery(decisionEpisodesQueryOptions({ mode: 'demo' }))

    await expect(read).rejects.toBeInstanceOf(ApiRequestError)
  })

  it('posts the owner response to the encoded recommendation', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: true, responseId: 1, requestId: 'req-1' })

    await postRecommendationResponse({
      recommendationId: 'ep-1:MOVE:acc:crypto:USDX',
      body: { response: 'executed', quantity: 2 },
    })

    expect(apiFetchMock).toHaveBeenCalledWith(
      '/dashboard/intelligence/recommendations/ep-1%3AMOVE%3Aacc%3Acrypto%3AUSDX/response',
      { method: 'POST', body: JSON.stringify({ response: 'executed', quantity: 2 }) }
    )
  })

  it('runs a manual decision cycle', async () => {
    apiFetchMock.mockResolvedValueOnce({
      ok: true,
      requestId: 'req',
      status: 'unchanged',
      episodeId: 'ep-1',
    })

    await postDecisionCycle()

    expect(apiFetchMock).toHaveBeenCalledWith('/dashboard/intelligence/cycle', {
      method: 'POST',
      body: JSON.stringify({ cadence: 'manual' }),
    })
  })
})

describe('retryTransient', () => {
  const failure = (status: number) =>
    new ApiRequestError({ message: 'x', status, url: '/x', path: '/x' })

  it('never retries a client error such as an unknown episode', () => {
    environmentManager.setIsServer(() => false)

    expect(retryTransient(0, failure(404))).toBe(false)
    expect(retryTransient(0, failure(401))).toBe(false)
  })

  it('retries a server failure in the browser only', () => {
    environmentManager.setIsServer(() => false)
    expect(retryTransient(0, failure(503))).toBe(true)
    expect(retryTransient(3, failure(503))).toBe(false)

    environmentManager.setIsServer(() => true)
    expect(retryTransient(0, failure(503))).toBe(false)
  })
})
