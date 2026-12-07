import { describe, expect, it } from 'bun:test'
import { createInMemoryRedisClient } from '@finance-os/redis'
import {
  ADVISOR_DAILY_LOCK_KEY,
  buildDashboardAdvisorDailyRequest,
  shouldTriggerAdvisorDailyRunInMarketOpenWindow,
  startDashboardAdvisorScheduler,
  triggerDashboardAdvisorDailyRun,
} from './advisor-daily-scheduler'

describe('buildDashboardAdvisorDailyRequest', () => {
  it('normalizes the API URL and injects the internal token only when present', () => {
    const request = buildDashboardAdvisorDailyRequest({
      apiInternalUrl: 'http://api.internal.local/',
      requestId: 'req-advisor-build',
      privateAccessToken: 'secret-token',
    })

    expect(request.url).toBe('http://api.internal.local/dashboard/advisor/run-daily')
    expect(request.init.method).toBe('POST')
    expect(request.init.body).toBe(JSON.stringify({ trigger: 'scheduled' }))
    expect((request.init.headers as Record<string, string>)['x-request-id']).toBe(
      'req-advisor-build'
    )
    expect((request.init.headers as Record<string, string>)['x-internal-token']).toBe(
      'secret-token'
    )
  })
})

describe('triggerDashboardAdvisorDailyRun', () => {
  it('skips when another advisor run already owns the lock and leaves that lock intact', async () => {
    const redis = createInMemoryRedisClient()
    await redis.client.set(ADVISOR_DAILY_LOCK_KEY, 'foreign-token', { NX: true, EX: 60 })
    const events: Array<Record<string, unknown>> = []
    let fetchCalled = false

    const result = await triggerDashboardAdvisorDailyRun({
      redisClient: redis.client,
      apiInternalUrl: 'http://api.internal.local',
      log: event => {
        events.push(event)
      },
      fetchImpl: async () => {
        fetchCalled = true
        return new Response(null, { status: 200 })
      },
      requestId: 'req-advisor-skip',
    })

    expect(result).toEqual({ status: 'skipped', requestId: 'req-advisor-skip' })
    expect(fetchCalled).toBe(false)
    expect(events[0]?.msg).toBe('worker advisor daily run skipped because another run is active')
    expect(await redis.client.get(ADVISOR_DAILY_LOCK_KEY)).toBe('foreign-token')
  })

  it('posts to the dashboard advisor route with the lease signal and releases the lock on success', async () => {
    const redis = createInMemoryRedisClient()
    const events: Array<Record<string, unknown>> = []
    const requests: Array<{
      url: string
      headers: Record<string, string>
      signalAborted: boolean | null
    }> = []

    const result = await triggerDashboardAdvisorDailyRun({
      redisClient: redis.client,
      apiInternalUrl: 'http://api.internal.local/',
      privateAccessToken: 'internal-token',
      log: event => {
        events.push(event)
      },
      fetchImpl: async (url, init) => {
        requests.push({
          url: String(url),
          headers: (init?.headers as Record<string, string>) ?? {},
          signalAborted: init?.signal instanceof AbortSignal ? init.signal.aborted : null,
        })
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      },
      requestId: 'req-advisor-success',
    })

    expect(result).toEqual({
      status: 'triggered',
      requestId: 'req-advisor-success',
    })
    expect(requests).toEqual([
      {
        url: 'http://api.internal.local/dashboard/advisor/run-daily',
        headers: {
          'content-type': 'application/json',
          'x-internal-token': 'internal-token',
          'x-request-id': 'req-advisor-success',
        },
        signalAborted: false,
      },
    ])
    expect(await redis.client.get(ADVISOR_DAILY_LOCK_KEY)).toBeNull()
    expect(events.at(-1)?.msg).toBe('worker advisor daily run triggered')
  })

  it('logs the API skip of the retired legacy run as info, not as a failure', async () => {
    const redis = createInMemoryRedisClient()
    const events: Array<Record<string, unknown>> = []

    const result = await triggerDashboardAdvisorDailyRun({
      redisClient: redis.client,
      apiInternalUrl: 'http://api.internal.local',
      log: event => {
        events.push(event)
      },
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: true,
            status: 'skipped',
            reason: 'superseded_by_decision_system',
            run: null,
          }),
          { status: 200 }
        ),
      requestId: 'req-advisor-skipped',
    })

    expect(result.status).toBe('triggered')
    expect(events.at(-1)).toMatchObject({
      level: 'info',
      msg: 'worker advisor daily run skipped by api',
      reason: 'superseded_by_decision_system',
    })
    expect(events.some(event => event.level === 'error')).toBe(false)
  })

  it('releases the lock when the trigger fails', async () => {
    const redis = createInMemoryRedisClient()

    const result = await triggerDashboardAdvisorDailyRun({
      redisClient: redis.client,
      apiInternalUrl: 'http://api.internal.local',
      log: () => {},
      fetchImpl: async () => new Response('boom', { status: 500 }),
      requestId: 'req-advisor-fail',
    })

    expect(result.status).toBe('failed')
    expect(await redis.client.get(ADVISOR_DAILY_LOCK_KEY)).toBeNull()
  })
})

describe('startDashboardAdvisorScheduler', () => {
  it('returns null with an explicit reason when the feature is disabled', () => {
    const events: Array<Record<string, unknown>> = []

    const timer = startDashboardAdvisorScheduler({
      externalIntegrationsSafeMode: false,
      advisorEnabled: false,
      legacyRecommendationsEnabled: true,
      autoRunEnabled: true,
      intervalMs: 1000,
      trigger: async () => undefined,
      log: event => {
        events.push(event)
      },
    })

    expect(timer).toBeNull()
    expect(events[0]?.reason).toBe('AI_ADVISOR_ENABLED=false')
  })

  it('stays off while the legacy advisor run is retired (decision system)', () => {
    const events: Array<Record<string, unknown>> = []
    const triggerCalls: string[] = []

    const timer = startDashboardAdvisorScheduler({
      externalIntegrationsSafeMode: false,
      advisorEnabled: true,
      legacyRecommendationsEnabled: false,
      autoRunEnabled: true,
      intervalMs: 1000,
      trigger: async () => {
        triggerCalls.push('called')
        return { status: 'triggered' }
      },
      log: event => {
        events.push(event)
      },
      setIntervalFn: () => {
        throw new Error('no interval expected')
      },
    })

    expect(timer).toBeNull()
    expect(triggerCalls).toEqual([])
    expect(events[0]).toMatchObject({
      level: 'info',
      reason: 'LEGACY_ADVISOR_RECOMMENDATIONS_ENABLED=false',
    })
  })

  it('returns null with an explicit reason when auto-run is disabled', () => {
    const events: Array<Record<string, unknown>> = []

    const timer = startDashboardAdvisorScheduler({
      externalIntegrationsSafeMode: false,
      advisorEnabled: true,
      legacyRecommendationsEnabled: true,
      autoRunEnabled: false,
      intervalMs: 1000,
      trigger: async () => undefined,
      log: event => {
        events.push(event)
      },
    })

    expect(timer).toBeNull()
    expect(events[0]?.reason).toBe('AI_DAILY_AUTO_RUN_ENABLED=false')
  })

  it('starts the interval when the feature is enabled', () => {
    const events: Array<Record<string, unknown>> = []
    const intervals: number[] = []
    const triggerCalls: string[] = []

    const timer = startDashboardAdvisorScheduler({
      externalIntegrationsSafeMode: false,
      advisorEnabled: true,
      legacyRecommendationsEnabled: true,
      autoRunEnabled: true,
      intervalMs: 900000,
      trigger: async () => {
        triggerCalls.push('called')
        return {
          status: 'triggered',
        }
      },
      nowFn: () => new Date('2026-04-21T13:45:00.000Z'),
      log: event => {
        events.push(event)
      },
      setIntervalFn: (handler: () => void, timeout?: number) => {
        intervals.push(timeout ?? 0)
        handler()
        return 123 as unknown as ReturnType<typeof setInterval>
      },
    })

    expect(timer).toBe(123 as unknown as ReturnType<typeof setInterval>)
    expect(triggerCalls).toEqual(['called'])
    expect(intervals).toEqual([900000])
    expect(events.at(-1)?.msg).toBe('worker advisor scheduler started')
  })

  it('gates runs to the market-open window and triggers only once per market day', () => {
    const triggerCalls: string[] = []
    const ticks = [
      new Date('2026-04-21T12:00:00.000Z'),
      new Date('2026-04-21T13:10:00.000Z'),
      new Date('2026-04-21T13:20:00.000Z'),
      new Date('2026-04-22T13:25:00.000Z'),
    ]

    const timer = startDashboardAdvisorScheduler({
      externalIntegrationsSafeMode: false,
      advisorEnabled: true,
      legacyRecommendationsEnabled: true,
      autoRunEnabled: true,
      intervalMs: 900000,
      trigger: async () => {
        triggerCalls.push('called')
        return {
          status: 'triggered',
        }
      },
      nowFn: () => ticks.shift() ?? new Date('2026-04-22T13:25:00.000Z'),
      log: () => undefined,
      setIntervalFn: (handler: () => void) => {
        handler()
        handler()
        handler()
        return 123 as unknown as ReturnType<typeof setInterval>
      },
    })

    expect(timer).toBe(123 as unknown as ReturnType<typeof setInterval>)
    expect(triggerCalls).toEqual(['called', 'called'])
  })
})

describe('shouldTriggerAdvisorDailyRunInMarketOpenWindow', () => {
  it('returns false outside the configured market-open window', () => {
    const decision = shouldTriggerAdvisorDailyRunInMarketOpenWindow({
      now: new Date('2026-04-21T11:30:00.000Z'),
      window: {
        enabled: true,
        timezone: 'America/New_York',
        openHour: 9,
        openMinute: 30,
        leadMinutes: 30,
        lagMinutes: 60,
      },
      lastTriggeredMarketDay: null,
    })

    expect(decision).toEqual({
      shouldTrigger: false,
      marketDay: '2026-04-21',
      skipReason: 'outside_market_open_window',
    })
  })

  it('returns false when today already ran', () => {
    const decision = shouldTriggerAdvisorDailyRunInMarketOpenWindow({
      now: new Date('2026-04-21T13:30:00.000Z'),
      window: {
        enabled: true,
        timezone: 'America/New_York',
        openHour: 9,
        openMinute: 30,
        leadMinutes: 30,
        lagMinutes: 60,
      },
      lastTriggeredMarketDay: '2026-04-21',
    })

    expect(decision).toEqual({
      shouldTrigger: false,
      marketDay: '2026-04-21',
      skipReason: 'already_triggered_today',
    })
  })

  it('returns true when inside the configured market-open window', () => {
    const decision = shouldTriggerAdvisorDailyRunInMarketOpenWindow({
      now: new Date('2026-04-21T14:15:00.000Z'),
      window: {
        enabled: true,
        timezone: 'America/New_York',
        openHour: 9,
        openMinute: 30,
        leadMinutes: 45,
        lagMinutes: 90,
      },
      lastTriggeredMarketDay: null,
    })

    expect(decision).toEqual({
      shouldTrigger: true,
      marketDay: '2026-04-21',
      skipReason: null,
    })
  })
})
