import { describe, expect, it } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  createIntegrationReporter,
  createIntegrationRuntimeLayer,
  dryRunNoticeSink,
  type ReliabilityLog,
} from './runtime'
import { createMemoryStore } from './store/memory-store'
import { ReliabilityStore } from './store/store'

const settings = { discordMode: 'dry_run', noticeCapPerProviderPerHour: 4 } as const

const reporterWith = (store: ReturnType<typeof createMemoryStore>) => {
  const events: Parameters<ReliabilityLog>[0][] = []
  const log: ReliabilityLog = event => events.push(event)
  const reporter = createIntegrationReporter({
    layer: createIntegrationRuntimeLayer({
      store: Layer.succeed(ReliabilityStore, store),
      settings,
      sink: dryRunNoticeSink,
      log,
    }),
    log,
    enabled: true,
  })
  return { reporter, events }
}

const run = {
  provider: 'enedis',
  operation: 'daily-consumption',
  outcome: 'success',
  durationMs: 10,
  requestId: 'req-1',
} as const

describe('createIntegrationReporter', () => {
  it('records a run', async () => {
    const { reporter, events } = reporterWith(createMemoryStore())
    expect((await reporter.recordRun(run))?.state).toBe('healthy')
    expect(events).toEqual([])
    await reporter.dispose()
  })

  it('logs a typed failure and resolves null', async () => {
    const { reporter, events } = reporterWith(createMemoryStore())
    expect(await reporter.recordRun({ ...run, provider: 'nope' })).toBeNull()
    expect(events).toEqual([
      {
        level: 'warn',
        msg: 'integration run not recorded',
        provider: 'nope',
        requestId: 'req-1',
        errTag: 'UnknownProviderError',
      },
    ])
    await reporter.dispose()
  })

  it('logs a defect without its message and still never rejects', async () => {
    const store = createMemoryStore()
    const { reporter, events } = reporterWith({
      ...store,
      getProviderState: () => Effect.die(new TypeError('secret-looking detail')),
    })
    expect(await reporter.recordRun(run)).toBeNull()
    expect(events).toEqual([
      {
        level: 'error',
        msg: 'integration run not recorded',
        provider: 'enedis',
        requestId: 'req-1',
        errName: '(FiberFailure) TypeError',
      },
    ])
    expect(JSON.stringify(events)).not.toContain('secret-looking')
    await reporter.dispose()
  })

  it('never rejects when the logger itself throws', async () => {
    const store = createMemoryStore()
    const reporter = createIntegrationReporter({
      layer: createIntegrationRuntimeLayer({
        store: Layer.succeed(ReliabilityStore, {
          ...store,
          getProviderState: () => Effect.die('boom'),
        }),
        settings,
        sink: dryRunNoticeSink,
        log: () => {},
      }),
      log: () => {
        throw new Error('logger down')
      },
      enabled: true,
    })
    expect(await reporter.recordRun(run)).toBeNull()
    await reporter.dispose()
  })
})
