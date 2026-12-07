import { describe, expect, it, mock } from 'bun:test'
import { Elysia } from 'elysia'
import type { XTwitterFetch } from '../services/providers/x-twitter-profile-client'
import type { ApiDb, RedisClient } from '../types'
import { __testing, createXTwitterLookupRoute } from './x-twitter-lookup'

describe('x-twitter-lookup route helpers', () => {
  it('maps lookup outcome codes to verificationStatus values', () => {
    expect(__testing.mapVerificationStatus('PAYMENT_REQUIRED')).toBe('unverified_payment_required')
    expect(__testing.mapVerificationStatus('FORBIDDEN')).toBe('unverified_forbidden')
    expect(__testing.mapVerificationStatus('RATE_LIMITED')).toBe('unverified_rate_limited')
    expect(__testing.mapVerificationStatus('NOT_FOUND')).toBe('unverified_not_found')
    expect(__testing.mapVerificationStatus('SUSPENDED')).toBe('unverified_suspended')
    expect(__testing.mapVerificationStatus('TOKEN_INVALID')).toBe('unverified_token_invalid')
    expect(__testing.mapVerificationStatus('TOKEN_MISSING')).toBe('unverified_token_invalid')
    expect(__testing.mapVerificationStatus('INVALID_HANDLE')).toBe('unverified_invalid_handle')
    expect(__testing.mapVerificationStatus('NETWORK_ERROR')).toBe('unverified_provider_error')
    expect(__testing.mapVerificationStatus('PROVIDER_UNAVAILABLE')).toBe(
      'unverified_provider_error'
    )
  })

  it('produces deterministic Redis cache keys regardless of @ prefix or case', () => {
    expect(__testing.cacheKey('@UnUsual_Whales')).toBe('x:profile:v1:unusual_whales')
    expect(__testing.cacheKey('unusual_whales')).toBe('x:profile:v1:unusual_whales')
  })
})

/**
 * Drizzle-shaped fake: every `select()` chain resolves to the usage aggregate
 * row, and `insert().values()` records the ledger write.
 */
const makeFakeDb = ({ userReadsToday = 0 }: { userReadsToday?: number } = {}) => {
  const ledgerWrites: Record<string, unknown>[] = []
  const rows = [{ userReads: userReadsToday, postReads: 0, totalRows: 0, actualRows: 0 }]
  // `where()` is awaited for the aggregates and chained for the last-error read.
  const where = () =>
    Object.assign(Promise.resolve(rows), { orderBy: () => ({ limit: async () => rows }) })
  let selectCount = 0
  const db = {
    select: () => {
      selectCount += 1
      return { from: () => ({ where }) }
    },
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        ledgerWrites.push(values)
        return Promise.resolve()
      },
    }),
  } as unknown as ApiDb
  return { db, ledgerWrites, selectCount: () => selectCount }
}

const makeFakeRedis = () => {
  const writes: string[] = []
  const redisClient = {
    get: async () => null,
    set: async (key: string) => {
      writes.push(key)
      return 'OK'
    },
  } as unknown as RedisClient
  return { redisClient, writes }
}

const buildApp = ({
  mode,
  fetcher,
  userReadsToday,
}: {
  mode: 'admin' | 'demo'
  fetcher: XTwitterFetch
  userReadsToday?: number
}) => {
  const fakeDb = makeFakeDb(userReadsToday === undefined ? {} : { userReadsToday })
  const fakeRedis = makeFakeRedis()
  const app = new Elysia()
    .derive(() => ({
      auth: { mode } as const,
      internalAuth: { hasValidToken: false, tokenSource: null },
      requestMeta: { requestId: 'req-x-lookup-test', startedAtMs: Date.now() },
    }))
    .use(
      createXTwitterLookupRoute({
        db: fakeDb.db,
        redisClient: fakeRedis.redisClient,
        env: { NEWS_PROVIDER_X_TWITTER_BEARER_TOKEN: 'test-bearer', X_MAX_USER_READS_PER_DAY: 3 },
        fetcher,
      })
    )
  return { app, fakeDb, fakeRedis }
}

const lookup = (app: { handle: (request: Request) => Promise<Response> }, handle: string) =>
  app.handle(
    new Request('http://localhost/signals/sources/x-twitter/lookup-handle', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ handle, persist: false, forceRefresh: false }),
    })
  )

const profileBody = {
  data: { id: '1500000000000000001', username: 'aleabitoreddit', name: 'Alea' },
}

describe('POST /signals/sources/x-twitter/lookup-handle', () => {
  it('verifies "@aleabitoreddit" in admin mode and caches the canonical profile', async () => {
    const fetcher = mock<XTwitterFetch>(async () => ({ status: 200, body: profileBody }))
    const { app, fakeDb, fakeRedis } = buildApp({ mode: 'admin', fetcher })

    const response = await lookup(app, '@aleabitoreddit')
    const body = (await response.json()) as Record<string, unknown>

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ ok: true, source: 'x_api', verificationStatus: 'verified' })
    expect(fetcher.mock.calls[0]?.[0].url).toContain('/users/by/username/aleabitoreddit?')
    expect(fakeRedis.writes).toEqual(['x:profile:v1:aleabitoreddit'])
    expect(fakeDb.ledgerWrites[0]).toMatchObject({ userReads: 1, statusCode: 200 })
  })

  it('accepts a pasted profile link longer than a bare handle', async () => {
    const fetcher = mock<XTwitterFetch>(async () => ({ status: 200, body: profileBody }))
    const { app } = buildApp({ mode: 'admin', fetcher })

    const response = await lookup(app, 'https://x.com/aleabitoreddit?s=21&t=AbCdEfGhIjKlMnOpQrStUv')

    expect(response.status).toBe(200)
    expect(fetcher.mock.calls[0]?.[0].url).toContain('/users/by/username/aleabitoreddit?')
  })

  it('surfaces depleted X credits as PAYMENT_REQUIRED without consuming the read cap', async () => {
    const fetcher = mock<XTwitterFetch>(async () => ({
      status: 402,
      body: {
        title: 'Payment Required',
        type: 'https://api.x.com/2/problems/credits-depleted',
        detail: 'credits depleted',
      },
    }))
    const { app, fakeDb, fakeRedis } = buildApp({ mode: 'admin', fetcher })

    const response = await lookup(app, '@aleabitoreddit')
    const body = (await response.json()) as Record<string, unknown>

    expect(response.status).toBe(402)
    expect(body).toMatchObject({
      ok: false,
      code: 'PAYMENT_REQUIRED',
      verificationStatus: 'unverified_payment_required',
      userReads: 0,
      requestId: 'req-x-lookup-test',
    })
    expect(JSON.stringify(body)).not.toContain('test-bearer')
    expect(fakeDb.ledgerWrites[0]).toMatchObject({
      userReads: 0,
      estimatedCostUsd: 0,
      statusCode: 402,
      errorCode: 'PAYMENT_REQUIRED',
    })
    expect(fakeRedis.writes).toEqual([])
  })

  it('answers a suspended account with SUSPENDED', async () => {
    const fetcher = mock<XTwitterFetch>(async () => ({
      status: 200,
      body: {
        errors: [
          {
            detail: 'User has been suspended: [aleabitoreddit].',
            title: 'Forbidden',
            type: 'https://api.twitter.com/2/problems/resource-not-found',
          },
        ],
      },
    }))
    const { app } = buildApp({ mode: 'admin', fetcher })

    const response = await lookup(app, 'aleabitoreddit')
    const body = (await response.json()) as Record<string, unknown>

    expect(response.status).toBe(404)
    expect(body).toMatchObject({ code: 'SUSPENDED', verificationStatus: 'unverified_suspended' })
  })

  it('refuses before calling X once the daily user-read cap is reached', async () => {
    const fetcher = mock<XTwitterFetch>(async () => ({ status: 200, body: profileBody }))
    const { app } = buildApp({ mode: 'admin', fetcher, userReadsToday: 3 })

    const response = await lookup(app, '@aleabitoreddit')
    const body = (await response.json()) as Record<string, unknown>

    expect(response.status).toBe(429)
    expect(body).toMatchObject({
      code: 'BUDGET_EXCEEDED',
      verificationStatus: 'unverified_budget_exceeded',
    })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('rejects an invalid handle without touching X or the ledger', async () => {
    const fetcher = mock<XTwitterFetch>(async () => ({ status: 200, body: profileBody }))
    const { app, fakeDb } = buildApp({ mode: 'admin', fetcher })

    const response = await lookup(app, '@alea.bito-reddit')
    const body = (await response.json()) as Record<string, unknown>

    expect(response.status).toBe(400)
    expect(body).toMatchObject({ code: 'INVALID_HANDLE' })
    expect(fetcher).not.toHaveBeenCalled()
    expect(fakeDb.ledgerWrites).toEqual([])
  })

  it('stays provider and DB free in demo mode', async () => {
    const fetcher = mock<XTwitterFetch>(async () => ({ status: 200, body: profileBody }))
    const { app, fakeDb } = buildApp({ mode: 'demo', fetcher })

    const response = await lookup(app, '@aleabitoreddit')
    const body = (await response.json()) as Record<string, unknown>

    expect(response.status).toBe(403)
    expect(body).toMatchObject({ code: 'DEMO_MODE_FORBIDDEN' })
    expect(fetcher).not.toHaveBeenCalled()
    expect(fakeDb.selectCount()).toBe(0)
    expect(fakeDb.ledgerWrites).toEqual([])
  })
})
