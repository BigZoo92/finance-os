import { describe, expect, it } from 'bun:test'
import { Effect, Either, Fiber } from 'effect'
import {
  type ConsoApiConfig,
  classifyConsoResponse,
  type FetchLike,
  makeConsoApiClient,
  readTokenExpiry,
} from './conso-api-client'

const jwt = (payload: Record<string, unknown>) =>
  `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(payload)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.sig`

const config = (overrides: Partial<ConsoApiConfig> = {}): ConsoApiConfig => ({
  baseUrl: 'https://conso.example.test/api',
  token: jwt({ sub: ['12345678901234'], exp: 4_102_444_800 }),
  prm: '12345678901234',
  userAgent: 'BigZoo-OS test',
  timeoutMs: 1_000,
  maxAttempts: 2,
  retryBaseDelayMs: 1,
  ...overrides,
})

type Reply = { status: number; body: string }

const scripted = (replies: Reply[]) => {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init })
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)]
    if (!reply) throw new TypeError('no reply')
    return new Response(reply.body, { status: reply.status })
  }
  return { calls, fetchImpl }
}

const json = (status: number, value: unknown): Reply => ({ status, body: JSON.stringify(value) })

const dailyOk = json(200, {
  grandeur: [{ grandeurMetier: 'CONS', unite: 'Wh', points: [{ v: '6261', d: '2026-11-30' }] }],
})

const range = { start: '2026-11-30', end: '2026-12-01' }

const runDaily = async (replies: Reply[], overrides: Partial<ConsoApiConfig> = {}) => {
  const { calls, fetchImpl } = scripted(replies)
  const client = makeConsoApiClient(config(overrides), fetchImpl)
  const result = await Effect.runPromise(Effect.either(client.dailyConsumption(range)))
  return { result, calls }
}

const tagOf = (result: Either.Either<unknown, { _tag: string }>) =>
  Either.isLeft(result) ? result.left._tag : 'Right'

describe('Conso API client', () => {
  it('calls the V2 endpoint with pointId, dateDebut, dateFin and a bearer token', async () => {
    const { result, calls } = await runDaily([dailyOk])
    expect(Either.getOrThrow(result).readings).toEqual([{ day: '2026-11-30', energyWh: 6_261 }])
    expect(calls).toHaveLength(1)
    const url = new URL(calls[0]!.url)
    expect(url.pathname).toBe('/api/consommation_quotidienne')
    expect(url.searchParams.get('pointId')).toBe('12345678901234')
    expect(url.searchParams.get('dateDebut')).toBe('2026-11-30')
    expect(url.searchParams.get('dateFin')).toBe('2026-12-01')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers.authorization).toStartWith('Bearer ')
    expect(headers['user-agent']).toBe('BigZoo-OS test')
  })

  it('maps 401 to InvalidCredentials while the token is not expired', async () => {
    const { result } = await runDaily([
      json(401, {
        status: 401,
        message: 'Votre token est invalide ou ne permet pas d’accéder à ce PRM',
      }),
    ])
    expect(tagOf(result)).toBe('InvalidCredentials')
  })

  it('maps 401 with an expired token to ConsentExpired', async () => {
    const { result } = await runDaily([json(401, { status: 401, message: 'invalide' })], {
      token: jwt({ exp: 1_700_000_000 }),
    })
    expect(tagOf(result)).toBe('ConsentExpired')
  })

  it('maps an Enedis 403 to ConsentRevoked and the HTML block page to RateLimited', async () => {
    const revoked = await runDaily([
      json(403, {
        status: 403,
        message: 'The Enedis API returned an error',
        error: { code: '900908', message: 'Resource forbidden ' },
      }),
    ])
    expect(tagOf(revoked.result)).toBe('ConsentRevoked')
    const blocked = await runDaily([
      { status: 403, body: '<html>Sorry, you have been blocked</html>' },
    ])
    expect(tagOf(blocked.result)).toBe('RateLimited')
  })

  it('never retries a 429', async () => {
    const { result, calls } = await runDaily([json(429, { status: 429 }), dailyOk])
    expect(tagOf(result)).toBe('RateLimited')
    expect(calls).toHaveLength(1)
  })

  it('retries a transient 503 once, then succeeds', async () => {
    const { result, calls } = await runDaily([{ status: 503, body: 'unavailable' }, dailyOk])
    expect(tagOf(result)).toBe('Right')
    expect(calls).toHaveLength(2)
  })

  it('fails with UpstreamUnavailable after the bounded attempts', async () => {
    const { result, calls } = await runDaily([{ status: 503, body: 'x' }])
    expect(tagOf(result)).toBe('UpstreamUnavailable')
    expect(calls).toHaveLength(2)
  })

  it('maps the Enedis history limit to MissingHistory', async () => {
    const { result } = await runDaily([
      json(400, {
        status: 400,
        message: 'The Enedis API returned an error',
        error: {
          error: 'ADAM-ERR0123',
          error_description:
            'La demande ne peut pas aboutir, la période demandée est antérieure à la date de dernière mise en service du point.',
        },
      }),
    ])
    expect(tagOf(result)).toBe('MissingHistory')
  })

  it('maps parameter errors to InvalidConfiguration and the retired API to SchemaChanged', async () => {
    const bad = await runDaily([json(400, { status: 400, message: 'Paramètres invalides' })])
    expect(tagOf(bad.result)).toBe('InvalidConfiguration')
    // The HTTP status travels with the error so the sync can tell a 400 from a local misconfiguration.
    expect(Either.isLeft(bad.result) && 'status' in bad.result.left && bad.result.left.status).toBe(
      400
    )
    const retired = await runDaily([
      json(404, {
        status: 404,
        message:
          'Cette API a été coupée par Enedis. Plus d’infos: https://conso.boris.sh/migration-2026',
      }),
    ])
    expect(tagOf(retired.result)).toBe('SchemaChanged')
  })

  it('maps no_data_found to NotYetPublished on a recent range and MissingHistory on an old one', () => {
    const text = JSON.stringify({
      status: 404,
      message: 'The Enedis API returned an error',
      error: { error: 'no_data_found', error_description: 'no measure found for this usage point' },
    })
    const base = { status: 404, text, tokenExpiry: null, nowMs: Date.parse('2026-12-01T09:00:00Z') }
    expect(
      classifyConsoResponse({
        ...base,
        range: { start: '2026-11-30', end: '2026-12-01' },
        today: '2026-12-01',
      })._tag
    ).toBe('NotYetPublished')
    expect(
      classifyConsoResponse({
        ...base,
        range: { start: '2020-01-01', end: '2020-02-01' },
        today: '2026-12-01',
      })._tag
    ).toBe('MissingHistory')
  })

  it('detects malformed and drifted responses', async () => {
    const malformed = await runDaily([{ status: 200, body: '{not json' }])
    expect(tagOf(malformed.result)).toBe('SchemaChanged')
    const drifted = await runDaily([json(200, { meter_reading: { interval_reading: [] } })])
    expect(tagOf(drifted.result)).toBe('SchemaChanged')
  })

  it('rejects a bad PRM or range without calling the network', async () => {
    const { result, calls } = await runDaily([dailyOk], { prm: '1234' })
    expect(tagOf(result)).toBe('InvalidConfiguration')
    expect(calls).toHaveLength(0)

    const { fetchImpl, calls: calls2 } = scripted([dailyOk])
    const client = makeConsoApiClient(config(), fetchImpl)
    const inverted = await Effect.runPromise(
      Effect.either(client.dailyConsumption({ start: '2026-12-01', end: '2026-11-30' }))
    )
    expect(tagOf(inverted)).toBe('InvalidConfiguration')
    expect(calls2).toHaveLength(0)
  })

  it('maps a network failure to UpstreamUnavailable without leaking the token', async () => {
    const token = jwt({ exp: 4_102_444_800, secret: 'do-not-leak' })
    const client = makeConsoApiClient(config({ token }), async () => {
      throw new TypeError('fetch failed')
    })
    const result = await Effect.runPromise(Effect.either(client.dailyConsumption(range)))
    expect(tagOf(result)).toBe('UpstreamUnavailable')
    expect(JSON.stringify(result)).not.toContain(token)
  })

  it('aborts the in-flight request when the fiber is interrupted', async () => {
    let seenSignal: AbortSignal | undefined
    let markStarted: () => void = () => {}
    const started = new Promise<void>(resolve => {
      markStarted = resolve
    })
    const client = makeConsoApiClient(config(), (_url, init) => {
      seenSignal = init.signal ?? undefined
      markStarted()
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError'))
        )
      })
    })
    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.fork(client.dailyConsumption(range))
        yield* Effect.promise(() => started)
        yield* Fiber.interrupt(fiber)
      })
    )
    expect(seenSignal?.aborted).toBe(true)
  })

  it('reads the consent expiry from the token without verifying it', () => {
    expect(readTokenExpiry(jwt({ exp: 1_700_000_000 }))?.toISOString()).toBe(
      '2023-11-14T22:13:20.000Z'
    )
    expect(readTokenExpiry('opaque-token')).toBeNull()
  })

  it('normalizes the load curve endpoint', async () => {
    const { fetchImpl, calls } = scripted([
      json(200, {
        grandeur: [
          {
            grandeurMetier: 'CONS',
            unite: 'W',
            points: [{ v: '108', d: '2026-11-30 00:30:00', p: 'PT30M', n: 'B', iv: '0', ec: '0' }],
          },
        ],
      }),
    ])
    const client = makeConsoApiClient(config(), fetchImpl)
    const result = await Effect.runPromise(client.loadCurve(range))
    expect(new URL(calls[0]!.url).pathname).toBe('/api/courbe_de_charge_consommation')
    expect(result.intervals[0]).toMatchObject({
      startUtc: '2026-11-29T23:00:00.000Z',
      averagePowerW: 108,
    })
  })
})
