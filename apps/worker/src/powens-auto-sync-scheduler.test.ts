import { describe, expect, it } from 'bun:test'
import { startPowensAutoSyncScheduler } from './powens-auto-sync-scheduler'

describe('startPowensAutoSyncScheduler', () => {
  it('returns null with an explicit reason when auto-sync is disabled', () => {
    const events: Array<Record<string, unknown>> = []

    const timer = startPowensAutoSyncScheduler({
      externalIntegrationsSafeMode: false,
      autoSyncEnabled: false,
      intervalMs: 1000,
      trigger: async () => undefined,
      log: event => {
        events.push(event)
      },
    })

    expect(timer).toBeNull()
    expect(events[0]?.reason).toBe('WORKER_AUTO_SYNC_ENABLED=false')
  })

  it('starts the interval when auto-sync is enabled', () => {
    const events: Array<Record<string, unknown>> = []
    const intervals: number[] = []

    const timer = startPowensAutoSyncScheduler({
      externalIntegrationsSafeMode: false,
      autoSyncEnabled: true,
      intervalMs: 900000,
      trigger: async () => undefined,
      log: event => {
        events.push(event)
      },
      setIntervalFn: (handler: () => void, timeout?: number) => {
        void handler
        intervals.push(timeout ?? 0)
        return 123 as unknown as ReturnType<typeof setInterval>
      },
    })

    expect(timer).toBe(123 as unknown as ReturnType<typeof setInterval>)
    expect(intervals).toEqual([900000])
    expect(events.at(-1)?.msg).toBe('worker scheduler started')
  })

  const startWithManualTicks = (trigger: () => Promise<unknown>) => {
    const events: Array<Record<string, unknown>> = []
    let tick: () => void = () => undefined
    startPowensAutoSyncScheduler({
      externalIntegrationsSafeMode: false,
      autoSyncEnabled: true,
      intervalMs: 1000,
      trigger,
      log: event => {
        events.push(event)
      },
      setIntervalFn: (handler: () => void) => {
        tick = handler
        return 1 as unknown as ReturnType<typeof setInterval>
      },
    })
    return { events, tick: () => tick() }
  }

  it('skips a tick while the previous trigger is still running', async () => {
    let calls = 0
    let finish: () => void = () => undefined
    const { events, tick } = startWithManualTicks(() => {
      calls += 1
      return new Promise<void>(resolve => {
        finish = resolve
      })
    })

    tick()
    tick()
    expect(calls).toBe(1)
    expect(events.at(-1)?.msg).toBe(
      'worker scheduler tick skipped because the previous sync is still running'
    )

    finish()
    await Promise.resolve()
    await Promise.resolve()
    tick()
    expect(calls).toBe(2)
  })

  it('logs a rejected trigger and keeps scheduling', async () => {
    let calls = 0
    const { events, tick } = startWithManualTicks(async () => {
      calls += 1
      throw new Error('queue unavailable')
    })

    tick()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(events.at(-1)).toMatchObject({ level: 'error', msg: 'worker scheduler tick failed' })

    tick()
    expect(calls).toBe(2)
  })
})
