import { describe, expect, it } from 'bun:test'
import { downloadRegister, REGISTER_SOURCES } from './run-registers'

const [source] = REGISTER_SOURCES
if (!source) throw new Error('no register source')

const FAST_POLICY = {
  timeoutMs: 200,
  retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1, jitter: false },
} as const

const scripted = (...responses: Array<() => Promise<Response>>) => {
  const calls: string[] = []
  const fetchImpl = async (input: string | URL | Request) => {
    calls.push(String(input))
    const next = responses[Math.min(calls.length - 1, responses.length - 1)]
    if (!next) throw new Error('no scripted response')
    return next()
  }
  return { calls, fetchImpl }
}

describe('downloadRegister', () => {
  it('returns the bytes and the Last-Modified date of the official file', async () => {
    const { calls, fetchImpl } = scripted(
      async () =>
        new Response('ae_lei_name\n', {
          headers: { 'content-type': 'text/csv', 'last-modified': 'Wed, 07 Oct 2026 08:00:00 GMT' },
        })
    )
    const download = await downloadRegister(source, { fetchImpl, policy: FAST_POLICY })
    expect(calls).toEqual(['https://www.esma.europa.eu/sites/default/files/2024-12/CASPS.csv'])
    expect(download).toMatchObject({ ok: true, contentType: 'text/csv', attempts: 1 })
    if (!download.ok) throw new Error('expected a download')
    expect(new TextDecoder().decode(download.body)).toBe('ae_lei_name\n')
    expect(download.lastModified?.toISOString()).toBe('2026-10-07T08:00:00.000Z')
  })

  it('retries a transient server error', async () => {
    const { calls, fetchImpl } = scripted(
      async () => new Response('busy', { status: 503 }),
      async () => new Response('ok')
    )
    const download = await downloadRegister(source, { fetchImpl, policy: FAST_POLICY })
    expect(download).toMatchObject({ ok: true, attempts: 2 })
    expect(calls).toHaveLength(2)
  })

  it('fails soft, without retry, on a permanent HTTP error', async () => {
    const { calls, fetchImpl } = scripted(async () => new Response('gone', { status: 404 }))
    expect(await downloadRegister(source, { fetchImpl, policy: FAST_POLICY })).toEqual({
      ok: false,
      errorCode: 'http_404',
      attempts: 1,
    })
    expect(calls).toHaveLength(1)
  })

  it('reports network failures and timeouts as codes, never as exceptions', async () => {
    const network = scripted(async () => {
      throw new TypeError('fetch failed')
    })
    expect(
      await downloadRegister(source, { fetchImpl: network.fetchImpl, policy: FAST_POLICY })
    ).toEqual({
      ok: false,
      errorCode: 'network',
      attempts: 2,
    })

    const hanging = (_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError'))
        )
      })
    const timedOut = await downloadRegister(source, {
      fetchImpl: hanging,
      policy: { timeoutMs: 20 },
    })
    expect(timedOut).toMatchObject({ ok: false, errorCode: 'timeout' })
  })
})
