import { describe, expect, it } from 'bun:test'
import { createInMemoryRedisClient } from '@finance-os/redis'
import { createConnectionSync } from './connection-sync'

const KEY = 'test:connection-lock:'

const setup = (
  syncLocked: (
    params: { connectionId: string },
    onRunRecorded: (syncId: string) => void
  ) => Promise<void>
) => {
  const redis = createInMemoryRedisClient()
  const logs: Array<Record<string, unknown>> = []
  const syncConnection = createConnectionSync({
    redis: redis.client,
    keyPrefix: KEY,
    ttlSeconds: 60,
    log: event => logs.push(event),
    syncLocked,
  })
  return { redis, logs, syncConnection }
}

describe('createConnectionSync', () => {
  it('runs the sync under the lock and releases it afterwards', async () => {
    const { redis, syncConnection } = setup(async () => {
      expect(await redis.client.get(`${KEY}c1`)).not.toBeNull()
    })

    await syncConnection({ connectionId: 'c1' })

    expect(await redis.client.get(`${KEY}c1`)).toBeNull()
  })

  it('logs and skips when another run holds the connection lock', async () => {
    let ran = false
    const { redis, logs, syncConnection } = setup(async () => {
      ran = true
    })
    await redis.client.set(`${KEY}c1`, 'other-run', { NX: true, EX: 60 })

    await syncConnection({ connectionId: 'c1', requestId: 'req-1' })

    expect(ran).toBe(false)
    expect(logs).toContainEqual({
      level: 'info',
      msg: 'worker connection sync skipped because another run holds the lock',
      connectionId: 'c1',
      requestId: 'req-1',
    })
    expect(await redis.client.get(`${KEY}c1`)).toBe('other-run')
  })

  // Regression: recording the sync run used to happen before the try/finally, so a DB
  // failure there kept the lock until its TTL and silently skipped later syncs.
  it('releases the lock when the sync fails at its first step', async () => {
    const { redis, syncConnection } = setup(async () => {
      throw new Error('recordSyncRunStarted failed')
    })

    await expect(syncConnection({ connectionId: 'c1' })).rejects.toThrow(
      'recordSyncRunStarted failed'
    )
    expect(await redis.client.get(`${KEY}c1`)).toBeNull()
  })

  it('names the sync run when the lease release goes wrong', async () => {
    const { redis, logs, syncConnection } = setup(async (_params, onRunRecorded) => {
      onRunRecorded('run-42')
      // The lease expired mid-run and another worker took it.
      await redis.client.set(`${KEY}c1`, 'someone-else')
    })

    await syncConnection({ connectionId: 'c1' })

    const release = logs.find(event => event.level === 'warn')
    expect(release).toMatchObject({ connectionId: 'c1', syncId: 'run-42' })
  })
})
