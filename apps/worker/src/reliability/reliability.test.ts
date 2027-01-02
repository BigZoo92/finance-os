import { describe, expect, it } from 'bun:test'
import {
  createIntegrationReporter,
  createIntegrationRuntimeLayer,
  createMemoryStoreState,
  MemoryReliabilityStoreLayer,
  readReliabilityConfig,
} from '@finance-os/integrations'
import {
  createTaskArtefactExecutor,
  DEFAULT_REPAIR_SETTINGS,
  EnvKillSwitchReader,
  RepairConfig,
  RepairExecutor,
} from '@finance-os/integrations/repair'
import { Effect, Layer } from 'effect'
import { createRelayNoticeSink, selectRepairExecutor } from './create-reliability-runtime'
import { externalInvestmentRunReport, powensRunReport } from './finance-adapters'
import { runReliabilityPass, startReliabilityLoop } from './reliability-loop'

const setup = (discordMode: 'dry_run' | 'live' = 'dry_run') => {
  const state = createMemoryStoreState()
  const enqueued: Array<{
    channel: string
    idempotencyKey: string
    payload: Record<string, unknown>
  }> = []
  const runtime = createIntegrationRuntimeLayer({
    store: MemoryReliabilityStoreLayer(state),
    settings: { discordMode, noticeCapPerProviderPerHour: 4 },
    sink: createRelayNoticeSink({
      enqueueNotification: async (input: {
        channel: string
        idempotencyKey: string
        payload: Record<string, unknown>
      }) => {
        enqueued.push(input)
        return { created: true }
      },
    } as never),
    log: () => {},
  })
  const layer = Layer.mergeAll(
    runtime,
    Layer.succeed(RepairConfig, { ...DEFAULT_REPAIR_SETTINGS, enabled: true }),
    Layer.succeed(RepairExecutor, createTaskArtefactExecutor()),
    Layer.succeed(EnvKillSwitchReader, () => ({ global: false, providers: [] }))
  )
  const reporter = createIntegrationReporter({ layer: runtime, log: () => {}, enabled: true })
  return { state, enqueued, layer, reporter }
}

describe('finance adapters', () => {
  it('maps Powens outcomes without making them repair candidates', () => {
    expect(powensRunReport({ result: 'success', durationMs: 5, requestId: 'r' }).outcome).toBe(
      'success'
    )
    expect(
      powensRunReport({ result: 'reconnect_required', durationMs: 5, requestId: 'r' }).errorClass
    ).toBe('auth_expired')
    expect(
      powensRunReport({ result: 'error', durationMs: 5, requestId: 'r', statusCode: 400 })
        .errorClass
    ).toBe('provider_downtime')
    expect(powensRunReport({ result: 'error', durationMs: 5, requestId: 'r' }).errorClass).toBe(
      'network'
    )
  })

  it('maps external investment error codes', () => {
    const report = (errorCode: string) =>
      externalInvestmentRunReport({
        provider: 'ibkr',
        outcome: 'failed',
        errorCode,
        durationMs: 1,
        requestId: 'r',
      }).errorClass
    expect(report('IBKR_AUTH_FAILED')).toBe('auth_expired')
    expect(report('RATE_LIMITED')).toBe('rate_limit')
    expect(report('SOMETHING')).toBe('provider_downtime')
    expect(
      externalInvestmentRunReport({
        provider: 'binance',
        outcome: 'degraded',
        durationMs: 1,
        requestId: 'r',
      }).outcome
    ).toBe('success')
  })
})

describe('worker reliability wiring', () => {
  it('reports Finance runs and hands live notices to the existing discord_system outbox', async () => {
    const { reporter, enqueued, state } = setup('live')
    for (let n = 0; n < 4; n += 1) {
      await reporter.recordRun({
        ...powensRunReport({ result: 'error', durationMs: 5, requestId: `r${n}`, statusCode: 503 }),
        at: new Date(Date.UTC(2026, 11, 1, 0, n)),
      })
    }
    expect(state.providers.get('powens')?.state).toBe('unavailable')
    expect(enqueued).toHaveLength(1)
    expect(enqueued[0]).toMatchObject({
      channel: 'discord_system',
      idempotencyKey: expect.stringMatching(/^reliability:incident_escalated:/),
    })
    expect(JSON.stringify(enqueued[0]?.payload)).not.toMatch(/https?:/)
    await reporter.dispose()
  })

  it('never rejects, even for an unknown provider', async () => {
    const { reporter } = setup()
    expect(
      await reporter.recordRun({
        provider: 'nope',
        operation: 'x',
        outcome: 'success',
        durationMs: 1,
        requestId: 'r',
      })
    ).toBeNull()
    await reporter.dispose()
  })

  it('dispatches manual retries once and starts no repair without repairable incidents', async () => {
    const { reporter, layer, state } = setup()
    await reporter.recordRun(powensRunReport({ result: 'success', durationMs: 5, requestId: 'r' }))
    state.providers.set('powens', {
      ...state.providers.get('powens')!,
      retryRequestedAt: new Date(),
    })
    const calls: string[] = []
    const summary = await runReliabilityPass({
      layer,
      retryHandlers: { powens: async ({ provider }) => void calls.push(provider) },
      repairEnabled: true,
      log: () => {},
    })
    expect(calls).toEqual(['powens'])
    expect(summary.repairs).toEqual([])
    expect(state.providers.get('powens')?.retryRequestedAt).toBeNull()
    await runReliabilityPass({
      layer,
      retryHandlers: { powens: async () => void calls.push('again') },
      repairEnabled: true,
      log: () => {},
    })
    expect(calls).toEqual(['powens'])
    await reporter.dispose()
  })

  it('selects executors safely: B refuses in a container, C has no client by default', () => {
    const config = (env: Record<string, string>) => readReliabilityConfig(env)
    expect(selectRepairExecutor(config({}), { ci: false, container: true }).mode).toBe('A')
    const b = selectRepairExecutor(config({ REPAIR_MODE: 'B', REPAIR_MODE_B_ENABLED: 'true' }), {
      ci: false,
      container: true,
    })
    expect(b.availability().enabled).toBe(false)
    const c = selectRepairExecutor(
      config({
        REPAIR_MODE: 'C',
        REPAIR_MODE_C_ENABLED: 'true',
        REPAIR_MODE_C_API_KEY: 'x',
        REPAIR_MODE_C_BUDGET_RUN_USD: '1',
        REPAIR_MODE_C_BUDGET_DAILY_USD: '2',
        REPAIR_MODE_C_BUDGET_MONTHLY_USD: '5',
      }),
      { ci: false, container: true }
    )
    expect(c.availability().enabled).toBe(false)
  })

  it('does not start the loop when disabled and never overlaps passes', async () => {
    expect(
      startReliabilityLoop({ enabled: false, intervalMs: 1000, run: async () => {}, log: () => {} })
    ).toBeNull()
    let tick: () => void = () => {}
    let runs = 0
    let release: () => void = () => {}
    startReliabilityLoop({
      enabled: true,
      intervalMs: 1000,
      run: () => ((runs += 1), new Promise<void>(resolve => (release = resolve))),
      log: () => {},
      setIntervalFn: ((fn: () => void) => ((tick = fn), 0)) as never,
    })
    tick()
    tick()
    expect(runs).toBe(1)
    release()
    await Effect.runPromise(Effect.yieldNow())
  })
})
