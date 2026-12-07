import { afterEach, describe, expect, it, mock } from 'bun:test'
import {
  createKnowledgeServiceClient,
  type KnowledgeServiceClientConfig,
  KnowledgeServiceUnavailableError,
} from './knowledge-service-client'

const config: KnowledgeServiceClientConfig = {
  enabled: true,
  url: 'http://knowledge.internal/',
  timeoutMs: 50,
  maxContextTokens: 1000,
  retrievalMode: 'hybrid',
  maxPathDepth: 2,
  minConfidence: 0.4,
}

const originalFetch = globalThis.fetch
const installFetch = (impl: (input: string, init: RequestInit) => Promise<Response>) => {
  const fetchMock = mock(impl)
  ;(globalThis as { fetch: unknown }).fetch = fetchMock
  return fetchMock
}
const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

afterEach(() => {
  ;(globalThis as { fetch: typeof fetch }).fetch = originalFetch
})

describe('knowledge service client transport', () => {
  it('returns the decoded body and forwards the request id', async () => {
    const fetchMock = installFetch(async () => json(200, { nodes: 3 }))
    const client = createKnowledgeServiceClient(config)

    expect(await client.getStats('req-1')).toEqual({ nodes: 3 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://knowledge.internal/knowledge/stats')
    expect((init.headers as Record<string, string>)['x-request-id']).toBe('req-1')
  })

  it('retries a transient 503 once on a read', async () => {
    let calls = 0
    const fetchMock = installFetch(async () => (++calls === 1 ? json(503) : json(200, { ok: 1 })))

    expect(await createKnowledgeServiceClient(config).getSchema('req-2')).toEqual({ ok: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('gives up after two network failures with the unavailable error', async () => {
    const fetchMock = installFetch(async () => {
      throw new TypeError('connect ECONNREFUSED')
    })

    const error = await createKnowledgeServiceClient(config)
      .getStats('req-3')
      .catch(caught => caught)
    expect(error).toBeInstanceOf(KnowledgeServiceUnavailableError)
    expect(error.message).toBe('Knowledge service request failed.')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry a non-transient 400 on a safe read POST', async () => {
    const fetchMock = installFetch(async () => json(400))

    const error = await createKnowledgeServiceClient(config)
      .query({ query: 'cash', mode: 'demo' }, 'req-4')
      .catch(caught => caught)
    expect(error).toBeInstanceOf(KnowledgeServiceUnavailableError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('never retries a write', async () => {
    const fetchMock = installFetch(async () => json(503))

    const error = await createKnowledgeServiceClient(config)
      .rebuild({ mode: 'admin' }, 'req-5')
      .catch(caught => caught)
    expect(error).toBeInstanceOf(KnowledgeServiceUnavailableError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('aborts a hung attempt at the timeout and retries the read once', async () => {
    const fetchMock = installFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError'))
          )
        })
    )

    const error = await createKnowledgeServiceClient(config)
      .getStats('req-6')
      .catch(caught => caught)
    expect(error).toBeInstanceOf(KnowledgeServiceUnavailableError)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('fails fast without a request when disabled', async () => {
    const fetchMock = installFetch(async () => json(200))

    const error = await createKnowledgeServiceClient({ ...config, enabled: false })
      .getStats('req-7')
      .catch(caught => caught)
    expect(error).toBeInstanceOf(KnowledgeServiceUnavailableError)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
