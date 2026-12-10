import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { authQueryKeys } from '@/features/auth-query-options'
import { DEMO_AUTH_RESPONSE } from '@/features/demo-data'

const apiFetch = vi.fn()
vi.mock('@/lib/api', () => ({
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  ApiRequestError: class extends Error {},
}))

const { fetchNotebookRun, ownerMutations, prefetchRift, riftKeys, riftQueries, riftScopeFromView } =
  await import('./api')

const ADMIN_AUTH = { ...DEMO_AUTH_RESPONSE, mode: 'admin' as const }

describe('rift query factories', () => {
  beforeEach(() => {
    apiFetch.mockReset()
    apiFetch.mockResolvedValue({ ok: true })
  })

  it('keys every query under the rift namespace, the access scope and its filters', () => {
    expect(riftQueries.games('public', { role: 'MIDDLE', patch: '16.21' }).queryKey).toEqual([
      'rift',
      'public',
      'games',
      { role: 'MIDDLE', patch: '16.21' },
    ])
    expect(riftKeys.game('owner', 'EUW1_1', 12)).toEqual(['rift', 'owner', 'game', 'EUW1_1', 12])
  })

  it('gives the owner and the visitor different keys for the same read', () => {
    const reads = [
      (scope: 'owner' | 'public') => riftQueries.overview(scope),
      (scope: 'owner' | 'public') => riftQueries.identity(scope),
      (scope: 'owner' | 'public') => riftQueries.meta(scope, { patch: '16.21' }),
      (scope: 'owner' | 'public') => riftQueries.heatmap(scope, 'presence', 7),
      (scope: 'owner' | 'public') => riftQueries.duo(scope),
    ]
    for (const read of reads) expect(read('owner').queryKey).not.toEqual(read('public').queryKey)
  })

  it('derives the scope from the auth view state, pending never sharing a resolved entry', () => {
    expect(riftScopeFromView('admin')).toBe('owner')
    expect(riftScopeFromView('demo')).toBe('public')
    expect(riftScopeFromView('pending')).toBe('pending')
  })

  it('serializes only defined filters into the request', async () => {
    const options = riftQueries.games('public', { role: 'MIDDLE', championId: undefined })
    await (options.queryFn as () => Promise<unknown>)()
    expect(apiFetch).toHaveBeenCalledWith('/rift/games?role=MIDDLE&limit=30')
  })

  it('encodes match ids in paths', async () => {
    await (riftQueries.game('public', 'EUW1_7 x', 10).queryFn as () => Promise<unknown>)()
    expect(apiFetch).toHaveBeenCalledWith('/rift/games/EUW1_7%20x?minute=10')
  })

  it('sends notebook filters as JSON query parameters, never a body', async () => {
    await fetchNotebookRun({
      title: 'A',
      metric: 'winRate',
      left: { minSessionIndex: 3 },
      right: {},
    })
    const [url] = apiFetch.mock.calls[0] as [string]
    expect(url.startsWith('/rift/lab/notebook?')).toBe(true)
    expect(new URL(url, 'http://x').searchParams.get('left')).toBe('{"minSessionIndex":3}')
  })

  it('sends owner mutations as JSON with the right method', async () => {
    await (ownerMutations.publication().mutationFn as (enabled: boolean) => Promise<unknown>)(true)
    expect(apiFetch).toHaveBeenCalledWith('/rift/owner/publication', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: '{"enabled":true}',
    })
  })
})

describe('rift loader prefetch (SSR)', () => {
  beforeEach(() => {
    apiFetch.mockReset()
  })

  it('scopes each request cache from its own session, never from shared state', async () => {
    // Two concurrent SSR requests, each with its own QueryClient (router.tsx), as the root
    // loader leaves them: the owner request starts first, the visitor request second.
    const owner = new QueryClient()
    const visitor = new QueryClient()
    owner.setQueryData(authQueryKeys.me(), ADMIN_AUTH)
    visitor.setQueryData(authQueryKeys.me(), DEMO_AUTH_RESPONSE)
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    apiFetch.mockImplementation(async () => {
      await gate
      return { title: 'payload' }
    })

    const ownerRun = prefetchRift(owner, scope => [riftQueries.overview(scope)])
    const visitorRun = prefetchRift(visitor, scope => [riftQueries.overview(scope)])
    release()
    await Promise.all([ownerRun, visitorRun])

    expect(owner.getQueryData(riftKeys.overview('owner'))).toBeDefined()
    expect(owner.getQueryData(riftKeys.overview('public'))).toBeUndefined()
    expect(visitor.getQueryData(riftKeys.overview('public'))).toBeDefined()
    expect(visitor.getQueryData(riftKeys.overview('owner'))).toBeUndefined()
  })

  it('resolves the session itself when the root loader has not filled the cache yet', async () => {
    const client = new QueryClient()
    apiFetch.mockImplementation(async (path: string) =>
      path === '/auth/me' ? ADMIN_AUTH : { title: 'payload' }
    )

    await prefetchRift(client, scope => [riftQueries.identity(scope)])

    expect(client.getQueryData(riftKeys.identity('owner'))).toBeDefined()
    expect(client.getQueryData(riftKeys.identity('public'))).toBeUndefined()
  })

  it('stays fail soft: a failed read does not reject the loader', async () => {
    const client = new QueryClient()
    client.setQueryData(authQueryKeys.me(), DEMO_AUTH_RESPONSE)
    apiFetch.mockRejectedValue(new Error('down'))

    await expect(
      prefetchRift(client, scope => [riftQueries.overview(scope)])
    ).resolves.toBeUndefined()
  })
})
