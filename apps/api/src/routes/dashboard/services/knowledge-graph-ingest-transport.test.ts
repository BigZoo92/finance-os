import { afterEach, describe, expect, it, mock } from 'bun:test'
import { postKnowledgeGraphIngest } from './knowledge-graph-ingest-transport'

const originalFetch = globalThis.fetch
afterEach(() => {
  ;(globalThis as { fetch: typeof fetch }).fetch = originalFetch
})

const install = (impl: (input: string, init: RequestInit) => Promise<Response>) => {
  const fetchMock = mock(impl)
  ;(globalThis as { fetch: unknown }).fetch = fetchMock
  return fetchMock
}

const post = (timeoutMs = 50) =>
  postKnowledgeGraphIngest({
    url: 'http://knowledge.internal/knowledge/ingest/advisor',
    requestId: 'req-ingest',
    body: { mode: 'admin' },
    timeoutMs,
    operation: 'advisor.ingest',
  })

describe('postKnowledgeGraphIngest', () => {
  it('posts once with the request id and reports success', async () => {
    const fetchMock = install(async () => new Response('{}', { status: 202 }))

    expect(await post()).toEqual({ ok: true })
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['x-request-id']).toBe('req-ingest')
  })

  it('never retries a failed ingest (the POST is not idempotent)', async () => {
    const fetchMock = install(async () => new Response('busy', { status: 503 }))

    expect(await post()).toEqual({ ok: false, reason: 'knowledge_service_status_503' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('aborts a hung request at the timeout instead of waiting forever', async () => {
    let aborted = false
    install(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            aborted = true
            reject(new DOMException('aborted', 'AbortError'))
          })
        })
    )

    const started = Date.now()
    expect(await post(30)).toEqual({ ok: false, reason: 'knowledge_service_error:timeout' })
    expect(aborted).toBe(true)
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('reports a network failure with a short safe reason', async () => {
    install(async () => {
      throw new TypeError('connect ECONNREFUSED 10.0.0.1:8000')
    })

    expect(await post()).toEqual({
      ok: false,
      reason: 'knowledge_service_error:connect ECONNREFUSED 10.0.0.1:8000',
    })
  })
})
