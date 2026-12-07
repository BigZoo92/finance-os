import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiFetch = vi.fn()
vi.mock('@/lib/api', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }))

const { fetchNotebookRun, ownerMutations, riftKeys, riftQueries } = await import('./api')

describe('rift query factories', () => {
  beforeEach(() => {
    apiFetch.mockReset()
    apiFetch.mockResolvedValue({ ok: true })
  })

  it('keys every query under the rift namespace with its filters', () => {
    expect(riftQueries.games({ role: 'MIDDLE', patch: '16.21' }).queryKey).toEqual([
      'rift',
      'games',
      { role: 'MIDDLE', patch: '16.21' },
    ])
    expect(riftKeys.game('EUW1_1', 12)).toEqual(['rift', 'game', 'EUW1_1', 12])
  })

  it('serializes only defined filters into the request', async () => {
    const options = riftQueries.games({ role: 'MIDDLE', championId: undefined })
    await (options.queryFn as () => Promise<unknown>)()
    expect(apiFetch).toHaveBeenCalledWith('/rift/games?role=MIDDLE&limit=30')
  })

  it('encodes match ids in paths', async () => {
    await (riftQueries.game('EUW1_7 x', 10).queryFn as () => Promise<unknown>)()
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
