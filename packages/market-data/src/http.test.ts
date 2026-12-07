import { describe, expect, test } from 'bun:test'
import { describeMarketDataError, MarketDataError } from './errors'
import { createHttpClient, type FetchInit, type FetchLike, parseRetryAfter } from './http'

type Step = { status: number; body?: string; headers?: Record<string, string> } | 'network' | 'hang'

/** Fetch double: plays the steps in order and records every call. */
const scriptedFetch = (steps: Step[]) => {
  const calls: { url: string; init: FetchInit }[] = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init })
    const step = steps[calls.length - 1] ?? steps.at(-1)
    if (step === 'network') {
      throw new TypeError(`fetch failed for ${url}`)
    }
    if (step === 'hang') {
      return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError'))
        )
      })
    }
    return new Response(step?.body ?? '', {
      status: step?.status ?? 200,
      headers: step?.headers ?? {},
    })
  }
  return { fetch, calls }
}

const recordingSleep = () => {
  const waits: number[] = []
  return { waits, sleep: async (ms: number) => void waits.push(ms) }
}

const request = {
  source: 'eodhd' as const,
  label: 'eod CW8.PA',
  url: 'https://eodhd.com/api/eod/CW8.PA?api_token=SECRET-123&fmt=json',
}

describe('createHttpClient', () => {
  test('returns the exact bytes with their SHA-256', async () => {
    const { fetch } = scriptedFetch([
      { status: 200, body: 'abc', headers: { 'content-type': 'text/plain' } },
    ])
    const client = createHttpClient({
      fetch,
      sleep: async () => {},
      now: () => Date.parse('2026-10-21T12:00:00Z'),
    })
    const payload = await client.get(request)
    expect(new TextDecoder().decode(payload.body)).toBe('abc')
    expect(payload.sha256).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(payload.contentType).toBe('text/plain')
    expect(payload.receivedAt).toBe('2026-10-21T12:00:00.000Z')
  })

  test('retries 429 and 5xx with exponential backoff, then succeeds', async () => {
    const { fetch, calls } = scriptedFetch([
      { status: 429 },
      { status: 503 },
      { status: 502 },
      { status: 200, body: 'ok' },
    ])
    const { waits, sleep } = recordingSleep()
    const client = createHttpClient({
      fetch,
      sleep,
      random: () => 1,
      baseDelayMs: 100,
      minIntervalMs: { eodhd: 0 },
    })
    const payload = await client.get(request)
    expect(new TextDecoder().decode(payload.body)).toBe('ok')
    expect(calls).toHaveLength(4)
    // Equal jitter with random = 1 gives the full ceiling: 100, 200, 400.
    expect(waits).toEqual([100, 200, 400])
  })

  test('honours Retry-After (seconds), capped by maxDelayMs', async () => {
    const { fetch } = scriptedFetch([
      { status: 429, headers: { 'retry-after': '3' } },
      { status: 429, headers: { 'retry-after': '120' } },
      { status: 200 },
    ])
    const { waits, sleep } = recordingSleep()
    const client = createHttpClient({
      fetch,
      sleep,
      maxDelayMs: 10_000,
      minIntervalMs: { eodhd: 0 },
    })
    await client.get(request)
    expect(waits).toEqual([3_000, 10_000])
  })

  test('gives up after maxAttempts with RATE_LIMITED, retryable, without the URL', async () => {
    const { fetch, calls } = scriptedFetch([{ status: 429 }])
    const client = createHttpClient({
      fetch,
      sleep: async () => {},
      maxAttempts: 3,
      minIntervalMs: { eodhd: 0 },
    })
    const error = await client.get(request).catch(caught => caught)
    expect(calls).toHaveLength(3)
    expect(error).toBeInstanceOf(MarketDataError)
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.status).toBe(429)
    expect(error.retryable).toBe(true)
    expect(error.attempts).toBe(3)
    expect(error.message).toContain('CW8.PA')
    expect(error.message).not.toContain('SECRET')
    expect(error.message).not.toContain('https://')
  })

  test('5xx exhaustion is UPSTREAM_UNAVAILABLE', async () => {
    const { fetch } = scriptedFetch([{ status: 500 }])
    const client = createHttpClient({
      fetch,
      sleep: async () => {},
      maxAttempts: 2,
      minIntervalMs: { eodhd: 0 },
    })
    const error = await client.get(request).catch(caught => caught)
    expect(error.code).toBe('UPSTREAM_UNAVAILABLE')
  })

  test('4xx other than 429 is not retried; 404 is NOT_FOUND', async () => {
    const forbidden = scriptedFetch([{ status: 403 }, { status: 200 }])
    const client = createHttpClient({
      fetch: forbidden.fetch,
      sleep: async () => {},
      minIntervalMs: { eodhd: 0 },
    })
    const error = await client.get(request).catch(caught => caught)
    expect(forbidden.calls).toHaveLength(1)
    expect(error.code).toBe('HTTP_ERROR')
    expect(error.retryable).toBe(false)

    const missing = scriptedFetch([{ status: 404 }])
    const missingError = await createHttpClient({
      fetch: missing.fetch,
      sleep: async () => {},
      minIntervalMs: { eodhd: 0 },
    })
      .get(request)
      .catch(caught => caught)
    expect(missingError.code).toBe('NOT_FOUND')
  })

  test('transport errors are retried and normalised without their message (which embeds the URL)', async () => {
    const { fetch, calls } = scriptedFetch(['network'])
    const client = createHttpClient({
      fetch,
      sleep: async () => {},
      maxAttempts: 2,
      minIntervalMs: { eodhd: 0 },
    })
    const error = await client.get(request).catch(caught => caught)
    expect(calls).toHaveLength(2)
    expect(error.code).toBe('NETWORK_ERROR')
    expect(describeMarketDataError(error)).not.toContain('SECRET')
    expect(describeMarketDataError(error)).not.toContain('eodhd.com')
  })

  test('a hanging request times out and is retried', async () => {
    const { fetch, calls } = scriptedFetch(['hang', { status: 200, body: 'late' }])
    const client = createHttpClient({
      fetch,
      sleep: async () => {},
      timeoutMs: 20,
      minIntervalMs: { eodhd: 0 },
    })
    const payload = await client.get(request)
    expect(calls).toHaveLength(2)
    expect(new TextDecoder().decode(payload.body)).toBe('late')

    const always = scriptedFetch(['hang'])
    const error = await createHttpClient({
      fetch: always.fetch,
      sleep: async () => {},
      timeoutMs: 10,
      maxAttempts: 2,
      minIntervalMs: { eodhd: 0 },
    })
      .get(request)
      .catch(caught => caught)
    expect(error.code).toBe('TIMEOUT')
  })

  test('paces request starts per source', async () => {
    let clock = 0
    const { fetch } = scriptedFetch([{ status: 200 }])
    const waits: number[] = []
    const client = createHttpClient({
      fetch,
      now: () => clock,
      sleep: async ms => {
        waits.push(ms)
        clock += ms
      },
      minIntervalMs: { eodhd: 400, ecb: 0 },
    })
    await client.get(request)
    await client.get(request)
    await client.get({ ...request, source: 'ecb', label: 'EXR' })
    expect(waits).toEqual([400])
  })

  test('refuses a URL as label', async () => {
    const { fetch } = scriptedFetch([{ status: 200 }])
    const client = createHttpClient({ fetch, sleep: async () => {} })
    expect(client.get({ ...request, label: request.url })).rejects.toThrow('never a URL')
  })
})

test('parseRetryAfter', () => {
  const now = Date.parse('2026-10-21T12:00:00Z')
  expect(parseRetryAfter('7', now)).toBe(7_000)
  expect(parseRetryAfter('Wed, 21 Oct 2026 12:00:30 GMT', now)).toBe(30_000)
  expect(parseRetryAfter('soon', now)).toBeNull()
  expect(parseRetryAfter(null, now)).toBeNull()
})
