import { describe, expect, it } from 'bun:test'
import {
  diffDailyReadings,
  type HomeEnergyStoreShape,
  type SyncRunSummary,
} from '@finance-os/home/sync'
import { Effect } from 'effect'
import {
  createHomeEnergyJob,
  type HomeEnergyEnv,
  type LockRunner,
  meterKeyFor,
  resolveHomeConfig,
  startHomeEnergyScheduler,
} from './home-energy-job'
import type { HomeConfigState, HomeEnergyRepository, HomeProviderStateRow } from './repository'

const PRM = '12345678901234'
// Synthetic JWT built at runtime (no literal token in the source): header, an `exp`, a fake signature.
const b64 = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '')
const TOKEN = [b64({ alg: 'HS256' }), b64({ exp: 4_102_444_800 }), 'sig'].join('.')

const env = (overrides: Partial<HomeEnergyEnv> = {}): HomeEnergyEnv => ({
  HOME_ENERGY_SYNC_ENABLED: true,
  HOME_CONSO_API_BASE_URL: 'https://conso.example.test/api',
  HOME_CONSO_API_TOKEN: TOKEN,
  HOME_CONSO_API_PRM: PRM,
  HOME_CONSO_API_USER_AGENT: 'BigZoo-OS test',
  HOME_CONSO_API_TIMEOUT_MS: 1_000,
  HOME_LOAD_CURVE_ENABLED: false,
  HOME_BACKFILL_DAYS: 30,
  HOME_RECONCILIATION_DAYS: 14,
  HOME_SYNC_TICK_MS: 300_000,
  ...overrides,
})

const memoryRepository = () => {
  const rows = new Map<string, { energyWh: number; revision: number }>()
  const runs: SyncRunSummary[] = []
  const configs: HomeConfigState[] = []
  let state: HomeProviderStateRow | null = null
  const baseState = (): HomeProviderStateRow => ({
    provider: 'conso_api',
    enabled: false,
    configured: false,
    loadCurveEnabled: false,
    meterKey: null,
    consentExpiresAt: null,
    backfillCompletedAt: null,
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastErrorCode: null,
    lastErrorAt: null,
    latestDay: null,
    manualRequestedAt: null,
    updatedAt: new Date(0),
  })
  const store = (meterKey: string): HomeEnergyStoreShape => ({
    readCoverage: () =>
      Effect.sync(() => ({
        latestDay: [...rows.keys()].sort().at(-1) ?? null,
        backfillCompleted: state?.backfillCompletedAt != null && state.meterKey === meterKey,
      })),
    upsertDailyReadings: ({ readings }) =>
      Effect.sync(() => {
        const existing = readings.flatMap(r =>
          rows.has(r.day) ? [{ day: r.day, ...rows.get(r.day)! }] : []
        )
        const diff = diffDailyReadings(existing, readings)
        for (const r of diff.inserts) rows.set(r.day, { energyWh: r.energyWh, revision: 1 })
        for (const c of diff.corrections)
          rows.set(c.day, { energyWh: c.energyWh, revision: c.previousRevision + 1 })
        return {
          inserted: diff.inserts.length,
          corrected: diff.corrections.length,
          unchanged: diff.unchanged,
        }
      }),
    upsertLoadCurve: () => Effect.succeed({ inserted: 0, corrected: 0, unchanged: 0 }),
    recordRun: summary =>
      Effect.sync(() => {
        runs.push(summary)
        const finished = new Date(summary.finishedAt)
        state = {
          ...(state ?? baseState()),
          meterKey,
          lastAttemptAt: finished,
          lastErrorCode: summary.errorCode,
          latestDay: summary.latestDay,
          ...(summary.errorCode === null ? { lastSuccessAt: finished } : {}),
          ...(summary.backfillCompleted ? { backfillCompletedAt: finished } : {}),
        }
      }),
  })
  const repository: HomeEnergyRepository = {
    store,
    readProviderState: async () => state,
    saveConfigState: async config => {
      configs.push(config)
      state = {
        ...(state ?? baseState()),
        ...config,
        meterKey: config.meterKey ?? state?.meterKey ?? null,
      }
    },
  }
  return {
    repository,
    rows,
    runs,
    configs,
    setState: (patch: Partial<HomeProviderStateRow>) => {
      state = { ...(state ?? baseState()), ...patch }
    },
  }
}

const freeLock: LockRunner = async fn => ({
  status: 'completed',
  value: await fn({ signal: new AbortController().signal }),
})

const dailyFetch = () => {
  const calls: string[] = []
  const fetchImpl = async (url: string) => {
    calls.push(url)
    const query = new URL(url).searchParams
    const start = query.get('dateDebut') ?? ''
    const end = query.get('dateFin') ?? ''
    const points: Array<{ v: string; d: string }> = []
    for (
      let day = new Date(`${start}T00:00:00Z`);
      day.toISOString().slice(0, 10) < end;
      day.setUTCDate(day.getUTCDate() + 1)
    ) {
      points.push({ v: '9000', d: day.toISOString().slice(0, 10) })
    }
    return new Response(
      JSON.stringify({ grandeur: [{ grandeurMetier: 'CONS', unite: 'Wh', points }] }),
      { status: 200 }
    )
  }
  return { calls, fetchImpl }
}

const logs: Array<Record<string, unknown>> = []
const log = (
  event: Record<string, unknown> & { level: 'info' | 'warn' | 'error'; msg: string }
) => {
  logs.push(event)
}

describe('home energy job', () => {
  it('stays disabled without credentials and never calls the provider', async () => {
    const memory = memoryRepository()
    const { calls, fetchImpl } = dailyFetch()
    const job = createHomeEnergyJob({
      env: env({ HOME_CONSO_API_TOKEN: undefined, HOME_CONSO_API_PRM: undefined }),
      repository: memory.repository,
      withLock: freeLock,
      log,
      fetchImpl,
    })
    expect(await job.tick()).toEqual({ status: 'not_configured' })
    expect(calls).toHaveLength(0)
    expect(memory.configs[0]).toMatchObject({ configured: false, meterKey: null })
  })

  it('backfills on the first tick, then stays idle until the next slot', async () => {
    const memory = memoryRepository()
    const { calls, fetchImpl } = dailyFetch()
    let nowMs = Date.parse('2026-12-07T11:00:00Z')
    const job = createHomeEnergyJob({
      env: env(),
      repository: memory.repository,
      withLock: freeLock,
      log,
      fetchImpl,
      now: () => nowMs,
      pauseBetweenCallsMs: 0,
    })
    const first = await job.tick()
    expect(first.status).toBe('ran')
    if (first.status === 'ran') {
      expect(first.summary.trigger).toBe('backfill')
      expect(first.summary.daysInserted).toBe(30)
      expect(first.summary.requestId).toStartWith('wrk-home-')
    }
    expect(calls).toHaveLength(1)
    expect(await job.tick()).toEqual({ status: 'idle' })
    // Next morning after the slot: one incremental call.
    nowMs = Date.parse('2026-12-08T09:30:00Z')
    const next = await job.tick()
    expect(next.status === 'ran' && next.summary.trigger).toBe('daily')
    expect(calls).toHaveLength(2)
  })

  it('serves an owner refresh request and waits after a blocking error', async () => {
    const memory = memoryRepository()
    const { calls, fetchImpl } = dailyFetch()
    const nowMs = Date.parse('2026-12-07T11:00:00Z')
    memory.setState({
      meterKey: meterKeyFor(PRM),
      backfillCompletedAt: new Date(nowMs - 86_400_000),
      lastAttemptAt: new Date(nowMs - 3_600_000),
      lastErrorCode: 'InvalidCredentials',
      latestDay: '2026-12-06',
    })
    const job = createHomeEnergyJob({
      env: env(),
      repository: memory.repository,
      withLock: freeLock,
      log,
      fetchImpl,
      now: () => nowMs,
      pauseBetweenCallsMs: 0,
    })
    expect(await job.tick()).toEqual({ status: 'idle' })
    expect(calls).toHaveLength(0)
    memory.setState({ manualRequestedAt: new Date(nowMs - 60_000) })
    const outcome = await job.tick()
    expect(outcome.status === 'ran' && outcome.summary.trigger).toBe('manual')
    expect(calls).toHaveLength(1)
  })

  it('hands each finished provider run to onRun, and only those', async () => {
    const memory = memoryRepository()
    const { fetchImpl } = dailyFetch()
    const runs: string[] = []
    const job = createHomeEnergyJob({
      env: env(),
      repository: memory.repository,
      withLock: freeLock,
      log,
      fetchImpl,
      now: () => Date.parse('2026-12-07T11:00:00Z'),
      pauseBetweenCallsMs: 0,
      onRun: summary => runs.push(`${summary.trigger}:${summary.status}`),
    })
    expect((await job.tick()).status).toBe('ran')
    expect(await job.tick()).toEqual({ status: 'idle' })
    expect(runs).toEqual(['backfill:succeeded'])
  })

  it('skips when another worker holds the lock', async () => {
    const memory = memoryRepository()
    const { calls, fetchImpl } = dailyFetch()
    const job = createHomeEnergyJob({
      env: env(),
      repository: memory.repository,
      withLock: async () => ({ status: 'skipped' }),
      log,
      fetchImpl,
      now: () => Date.parse('2026-12-07T11:00:00Z'),
    })
    expect(await job.tick()).toEqual({ status: 'locked' })
    expect(calls).toHaveLength(0)
  })

  it('isolates storage failures and logs no secret', async () => {
    const memory = memoryRepository()
    const failing: HomeEnergyRepository = {
      ...memory.repository,
      readProviderState: async () => {
        throw new Error(`connection refused for ${TOKEN}`)
      },
    }
    const job = createHomeEnergyJob({
      env: env(),
      repository: failing,
      withLock: freeLock,
      log,
      fetchImpl: dailyFetch().fetchImpl,
    })
    const outcome = await job.tick()
    expect(outcome.status).toBe('error')
    expect(JSON.stringify(logs)).not.toContain(TOKEN)
    expect(JSON.stringify(logs)).not.toContain(PRM)
  })

  it('derives a stable meter key and the consent expiry without exposing the PRM', () => {
    const config = resolveHomeConfig(env())
    expect(config.meterKey).toBe(meterKeyFor(PRM))
    expect(config.meterKey).not.toContain(PRM)
    expect(config.consentExpiresAt?.toISOString()).toBe('2100-01-01T00:00:00.000Z')
  })

  it('does not overlap ticks', async () => {
    let release: () => void = () => {}
    let ticks = 0
    const handlers: Array<() => void> = []
    const scheduler = startHomeEnergyScheduler({
      job: {
        config: {
          enabled: true,
          configured: true,
          loadCurveEnabled: false,
          meterKey: 'k',
          consentExpiresAt: null,
        },
        tick: () => {
          ticks += 1
          return new Promise(resolve => {
            release = () => resolve({ status: 'idle' })
          })
        },
      },
      intervalMs: 1_000,
      log,
      setIntervalImpl: handler => {
        handlers.push(handler)
        return 0 as unknown as ReturnType<typeof setInterval>
      },
    })
    handlers[0]?.()
    expect(ticks).toBe(1)
    release()
    await Promise.resolve()
    await Promise.resolve()
    handlers[0]?.()
    expect(ticks).toBe(2)
    scheduler.stop()
  })
})
