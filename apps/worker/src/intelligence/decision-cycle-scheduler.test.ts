import { describe, expect, it } from 'bun:test'
import { createInMemoryRedisClient } from '@finance-os/redis'
import {
  buildDecisionCycleRequest,
  DECISION_MONTHLY_MARKER_PREFIX,
  isMonthlyWindowOpen,
  startDecisionCycleScheduler,
  toParisClock,
  triggerDecisionCycle,
} from './decision-cycle-scheduler'

const okResponse = (status: string) => new Response(JSON.stringify({ status }), { status: 200 })

describe('decision cycle request', () => {
  it('targets the declared service route with the cadence and the token', () => {
    const request = buildDecisionCycleRequest({
      apiInternalUrl: 'http://api.internal/',
      requestId: 'req-1',
      cadence: 'monthly',
      privateAccessToken: 'service-token',
    })
    expect(request.url).toBe('http://api.internal/dashboard/intelligence/cycle')
    expect(JSON.parse(String(request.init.body))).toEqual({ cadence: 'monthly' })
    expect((request.init.headers as Record<string, string>)['x-internal-token']).toBe(
      'service-token'
    )
  })
})

describe('monthly window in Paris time', () => {
  it('opens on the configured day and hour, Paris time', () => {
    // 2026-11-01 06:30 UTC = 07:30 Paris (winter time).
    const now = new Date('2026-11-01T06:30:00Z')
    expect(toParisClock(now)).toEqual({ month: '2026-11', day: 1, hour: 7 })
    expect(isMonthlyWindowOpen({ now, monthlyDay: 1, monthlyHour: 7 })).toBe(true)
    expect(isMonthlyWindowOpen({ now, monthlyDay: 1, monthlyHour: 8 })).toBe(false)
    expect(
      isMonthlyWindowOpen({ now: new Date('2026-11-05T00:00:00Z'), monthlyDay: 1, monthlyHour: 8 })
    ).toBe(true)
  })
})

describe('triggerDecisionCycle', () => {
  it('runs the monthly cycle once per month, then daily checks', async () => {
    const redis = createInMemoryRedisClient()
    const cadences: string[] = []
    const run = () =>
      triggerDecisionCycle({
        redisClient: redis.client,
        apiInternalUrl: 'http://api.internal',
        monthlyDay: 1,
        monthlyHour: 7,
        log: () => undefined,
        now: () => new Date('2026-11-02T09:00:00Z'),
        fetchImpl: async (_url, init) => {
          cadences.push(JSON.parse(String(init?.body)).cadence)
          return okResponse('appended')
        },
      })
    await run()
    await run()
    expect(cadences).toEqual(['monthly', 'daily'])
    expect(await redis.client.get(`${DECISION_MONTHLY_MARKER_PREFIX}2026-11`)).not.toBeNull()
  })

  it('retries the monthly cycle on the next tick when the call fails', async () => {
    const redis = createInMemoryRedisClient()
    const cadences: string[] = []
    let fail = true
    const run = () =>
      triggerDecisionCycle({
        redisClient: redis.client,
        apiInternalUrl: 'http://api.internal',
        monthlyDay: 1,
        monthlyHour: 7,
        log: () => undefined,
        now: () => new Date('2026-11-02T09:00:00Z'),
        fetchImpl: async (_url, init) => {
          cadences.push(JSON.parse(String(init?.body)).cadence)
          if (fail) {
            fail = false
            return new Response('boom', { status: 503 })
          }
          return okResponse('appended')
        },
      })
    expect((await run()).status).toBe('failed')
    expect((await run()).status).toBe('completed')
    expect(cadences).toEqual(['monthly', 'monthly'])
  })

  it('only checks daily before the monthly window', async () => {
    const redis = createInMemoryRedisClient()
    let body: unknown = null
    await triggerDecisionCycle({
      redisClient: redis.client,
      apiInternalUrl: 'http://api.internal',
      monthlyDay: 3,
      monthlyHour: 7,
      log: () => undefined,
      now: () => new Date('2026-11-02T09:00:00Z'),
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body))
        return okResponse('unchanged')
      },
    })
    expect(body).toEqual({ cadence: 'daily' })
  })
})

describe('startDecisionCycleScheduler', () => {
  it('stays off unless enabled', () => {
    const events: string[] = []
    const timer = startDecisionCycleScheduler({
      enabled: false,
      intervalMs: 1000,
      trigger: async () => undefined,
      log: event => events.push(event.msg),
      setIntervalFn: () => {
        throw new Error('must not schedule')
      },
    })
    expect(timer).toBeNull()
    expect(events).toEqual(['worker decision cycle scheduler disabled'])
  })
})
