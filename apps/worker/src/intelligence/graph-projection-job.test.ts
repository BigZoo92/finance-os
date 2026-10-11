import { describe, expect, it } from 'bun:test'
import { createInMemoryRedisClient } from '@finance-os/redis'
import { runGraphProjection, startGraphProjectionScheduler } from './graph-projection-job'

type Verification = {
  ok: boolean
  expectedEdges: number
  projectedEdges: number
  snapshotId: string
}

const createProjector = (
  options: {
    catchUpStatus?: 'projected' | 'up_to_date' | 'rebuild_required'
    verifications?: Verification[]
    failVerify?: boolean
  } = {}
) => {
  const calls = { ensureSchema: 0, catchUp: 0, verify: 0, rebuild: 0 }
  const verifications = [...(options.verifications ?? [])]
  let failVerify = options.failVerify ?? false
  const projector = {
    ensureSchema: async () => {
      calls.ensureSchema += 1
    },
    catchUp: async () => {
      calls.catchUp += 1
      return options.catchUpStatus === 'rebuild_required'
        ? { status: 'rebuild_required' as const, projected: 0 as const, lastAssertionId: 3 }
        : {
            status: options.catchUpStatus ?? ('projected' as const),
            projected: 2,
            lastAssertionId: 5,
          }
    },
    verify: async () => {
      calls.verify += 1
      if (failVerify) {
        failVerify = false
        throw Object.assign(new Error('Graph database unreachable'), { code: 'GRAPH_UNREACHABLE' })
      }
      const next = verifications.shift() ?? {
        ok: true,
        expectedEdges: 5,
        projectedEdges: 5,
        snapshotId: 'snap',
      }
      return { ...next, lastAssertionId: 5, nodeCount: 4, fingerprint: 'f' }
    },
    rebuild: async () => {
      calls.rebuild += 1
      return {
        status: 'projected' as const,
        projected: 5,
        lastAssertionId: 5,
        verification: {
          ok: true,
          lastAssertionId: 5,
          expectedEdges: 5,
          projectedEdges: 5,
          nodeCount: 4,
          fingerprint: 'f',
          snapshotId: 'snap-rebuild',
        },
      }
    },
  }
  return { projector, calls }
}

const day = (iso: string) => () => new Date(iso)

describe('runGraphProjection', () => {
  it('projects on every tick and verifies against the journal once a day', async () => {
    const redis = createInMemoryRedisClient()
    const { projector, calls } = createProjector()
    const messages: string[] = []
    const log = (event: { msg: string }) => {
      messages.push(event.msg)
    }

    const first = await runGraphProjection({
      redisClient: redis.client,
      projector,
      log,
      now: day('2026-10-11T08:00:00Z'),
    })
    const second = await runGraphProjection({
      redisClient: redis.client,
      projector,
      log,
      now: day('2026-10-11T09:00:00Z'),
    })
    const nextDay = await runGraphProjection({
      redisClient: redis.client,
      projector,
      log,
      now: day('2026-10-12T08:00:00Z'),
    })

    expect([first.status, second.status, nextDay.status]).toEqual([
      'verified',
      'projected',
      'verified',
    ])
    expect(calls).toEqual({ ensureSchema: 3, catchUp: 3, verify: 2, rebuild: 0 })
    expect(messages).toContain('worker graph projection verified')
  })

  it('rebuilds from the journal when the projection drifted, and logs it as an error', async () => {
    const redis = createInMemoryRedisClient()
    const { projector, calls } = createProjector({
      verifications: [
        { ok: false, expectedEdges: 5, projectedEdges: 4, snapshotId: 'snap-failed' },
      ],
    })
    const levels: Array<[string, string]> = []

    const result = await runGraphProjection({
      redisClient: redis.client,
      projector,
      log: event => {
        levels.push([event.level, event.msg])
      },
    })

    expect(result).toEqual({ status: 'rebuilt', verified: true })
    expect(calls.rebuild).toBe(1)
    expect(levels).toContainEqual(['error', 'worker graph projection drifted from the journal'])
  })

  it('rebuilds a projection built by another projector version instead of mixing them', async () => {
    const redis = createInMemoryRedisClient()
    const { projector, calls } = createProjector({ catchUpStatus: 'rebuild_required' })

    const result = await runGraphProjection({
      redisClient: redis.client,
      projector,
      log: () => undefined,
    })

    expect(result).toEqual({ status: 'rebuilt', verified: true })
    expect([calls.verify, calls.rebuild]).toEqual([0, 1])
  })

  it('logs a failure without throwing and verifies again on the next tick', async () => {
    const redis = createInMemoryRedisClient()
    const { projector, calls } = createProjector({ failVerify: true })
    const errors: Array<Record<string, unknown>> = []
    const log = (event: { level: string; msg: string; [key: string]: unknown }) => {
      if (event.level === 'error') errors.push(event)
    }
    const now = day('2026-10-11T08:00:00Z')

    expect(await runGraphProjection({ redisClient: redis.client, projector, log, now })).toEqual({
      status: 'failed',
    })
    expect(
      await runGraphProjection({ redisClient: redis.client, projector, log, now })
    ).toMatchObject({
      status: 'verified',
    })
    expect(calls.verify).toBe(2)
    expect(errors[0]).toMatchObject({
      msg: 'worker graph projection failed',
      errCode: 'GRAPH_UNREACHABLE',
    })
  })
})

describe('startGraphProjectionScheduler', () => {
  it('starts nothing when disabled or without credentials', () => {
    let runs = 0
    const run = async () => {
      runs += 1
    }
    const setIntervalFn = (() => {
      throw new Error('no timer expected')
    }) as never
    expect(
      startGraphProjectionScheduler({
        enabled: false,
        configured: true,
        intervalMs: 1000,
        run,
        log: () => undefined,
        setIntervalFn,
      })
    ).toBeNull()
    expect(
      startGraphProjectionScheduler({
        enabled: true,
        configured: false,
        intervalMs: 1000,
        run,
        log: () => undefined,
        setIntervalFn,
      })
    ).toBeNull()
    expect(runs).toBe(0)
  })

  it('runs once at start, then on every interval', () => {
    let runs = 0
    let scheduled: (() => void) | undefined
    const timer = startGraphProjectionScheduler({
      enabled: true,
      configured: true,
      intervalMs: 300_000,
      run: async () => {
        runs += 1
      },
      log: () => undefined,
      setIntervalFn: ((handler: () => void) => {
        scheduled = handler
        return 1 as unknown as ReturnType<typeof setInterval>
      }) as never,
    })
    expect(timer).not.toBeNull()
    scheduled?.()
    expect(runs).toBe(2)
  })
})
