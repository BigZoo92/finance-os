import { describe, expect, it } from 'bun:test'
import {
  homeEnergyOverviewSchema,
  homeTariffListSchema,
  type TariffInput,
  type TariffVersion,
} from '@finance-os/home/contracts'
import { Elysia } from 'elysia'
import type { HomeApiRepository, HomeProviderStateView } from './repository'
import { createHomeRoutes, type HomeRoutesDependencies } from './router'

const NOW = Date.parse('2026-12-07T12:00:00Z')

/** A database handle that fails on any access: proves the demo path never reaches it. */
const forbiddenDb = new Proxy(
  {},
  {
    get: () => {
      throw new Error('database must not be touched')
    },
  }
) as HomeRoutesDependencies['db']

const forbiddenRepository: HomeApiRepository = new Proxy({} as HomeApiRepository, {
  get: () => {
    throw new Error('repository must not be touched in demo mode')
  },
})

const ownerState = (patch: Partial<HomeProviderStateView> = {}): HomeProviderStateView => ({
  enabled: true,
  configured: true,
  lastAttemptAt: new Date('2026-12-07T06:40:00Z'),
  lastSuccessAt: new Date('2026-12-07T06:40:00Z'),
  lastErrorCode: null,
  latestDay: '2026-12-06',
  consentExpiresAt: new Date('2029-01-01T00:00:00Z'),
  loadCurveEnabled: false,
  manualRequestedAt: null,
  ...patch,
})

const fakeRepository = (state: HomeProviderStateView | null = ownerState()) => {
  const calls = { refresh: 0, created: [] as TariffInput[], retired: [] as number[] }
  const versions: TariffVersion[] = []
  const repository: HomeApiRepository = {
    readProviderState: async () => state,
    readDailyReadings: async () => [
      { day: '2026-12-05', energyWh: 12_000, revision: 1 },
      { day: '2026-12-06', energyWh: 13_500, revision: 2 },
    ],
    readLoadCurve: async () => [],
    listTariffs: async () => versions,
    createTariffVersion: async input => {
      calls.created.push(input)
    },
    retireTariffVersion: async id => {
      calls.retired.push(id)
      return id === 1
    },
    requestManualRefresh: async () => {
      calls.refresh += 1
    },
  }
  return { repository, calls }
}

const app = (
  mode: 'admin' | 'demo',
  repository: HomeApiRepository,
  log: HomeRoutesDependencies['log'] = () => {}
) =>
  new Elysia()
    .derive(() => ({
      auth: { mode } as const,
      internalAuth: { hasValidToken: false, tokenSource: null } as const,
      requestMeta: { requestId: 'req-home-test', startedAtMs: 0 },
    }))
    .use(
      createHomeRoutes({
        db: forbiddenDb,
        env: { HOME_MANUAL_REFRESH_COOLDOWN_SECONDS: 3_600 },
        repository,
        now: () => NOW,
        log,
      })
    )

const overviewOf = async (response: Response) =>
  homeEnergyOverviewSchema.parse(await response.json())
const jsonOf = async (response: Response) => (await response.json()) as Record<string, unknown>

const request = (path: string, init?: RequestInit) =>
  new Request(`http://bigzoo.local${path}`, init)

const validTariff: TariffInput = {
  label: 'Mon tarif',
  effectiveFrom: '2026-02-01',
  option: 'base',
  subscribedPowerKva: 6,
  subscriptionMicroEurPerMonth: 15_000_000,
  basePriceMicroEurPerKwh: 200_000,
  peakPriceMicroEurPerKwh: null,
  offPeakPriceMicroEurPerKwh: null,
  offPeakWindows: [],
  fallbackOffPeakShareBp: 0,
  taxes: [],
}

describe('home routes, visitor (demo)', () => {
  it('serves deterministic fixtures without touching storage', async () => {
    const visitor = app('demo', forbiddenRepository)
    const first = await visitor.handle(request('/home/energy/overview'))
    const second = await visitor.handle(request('/home/energy/overview'))
    expect(first.status).toBe(200)
    const body = await overviewOf(first)
    expect(body.provenance).toBe('demo')
    expect(body.integration.state).toBe('demo')
    expect(body.cost.label).toBe('Estimation')
    expect(JSON.stringify(body)).toBe(JSON.stringify(await overviewOf(second)))
    expect(first.headers.get('cache-control')).toBe('private, no-store')
  })

  it('serves demo tariffs and status', async () => {
    const visitor = app('demo', forbiddenRepository)
    const tariffs = homeTariffListSchema.parse(
      await (await visitor.handle(request('/home/tariffs'))).json()
    )
    expect(tariffs.provenance).toBe('demo')
    expect(tariffs.versions.every((v: TariffVersion) => v.fictional)).toBe(true)
    const status = await jsonOf(await visitor.handle(request('/home/status')))
    expect(status).toEqual({ ok: true, domain: 'home', scope: 'visitor', provenance: 'demo' })
  })

  it('refuses every mutation with DEMO_MODE_FORBIDDEN', async () => {
    const visitor = app('demo', forbiddenRepository)
    const mutations = [
      request('/home/energy/refresh', { method: 'POST' }),
      request('/home/tariffs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(validTariff),
      }),
      request('/home/tariffs/1', { method: 'DELETE' }),
    ]
    for (const mutation of mutations) {
      const response = await visitor.handle(mutation)
      expect(response.status).toBe(403)
      expect((await jsonOf(response)).code).toBe('DEMO_MODE_FORBIDDEN')
    }
  })

  it('bounds the history window', async () => {
    const visitor = app('demo', forbiddenRepository)
    const body = await overviewOf(
      await visitor.handle(request('/home/energy/overview?historyDays=5'))
    )
    expect(body.days).toHaveLength(30)
  })
})

describe('home routes, owner (admin)', () => {
  it('returns private data built from storage with no-store caching', async () => {
    const { repository } = fakeRepository()
    const response = await app('admin', repository).handle(request('/home/energy/overview'))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const body = await overviewOf(response)
    expect(body.provenance).toBe('private')
    expect(body.integration.state).toBe('healthy')
    expect(body.latest).toMatchObject({
      day: '2026-12-06',
      energyWh: 13_500,
      previousEnergyWh: 12_000,
    })
    expect(body.cost.state).toBe('missing_tariff')
    expect(body.days.find(d => d.day === '2026-12-06')?.status).toBe('corrected')
  })

  it('reports Non configuré state without falling back to fixtures', async () => {
    const { repository } = fakeRepository(null)
    const body = await overviewOf(
      await app('admin', repository).handle(request('/home/energy/overview'))
    )
    expect(body.provenance).toBe('private')
    expect(body.integration.state).toBe('not_configured')
    expect(body.integration.manualRefresh).toEqual({
      allowed: false,
      reason: 'not_configured',
      nextAllowedAt: null,
    })
  })

  it('queues a manual refresh, then throttles', async () => {
    const fresh = fakeRepository()
    const queued = await app('admin', fresh.repository).handle(
      request('/home/energy/refresh', { method: 'POST' })
    )
    expect(queued.status).toBe(202)
    expect(await queued.json()).toMatchObject({ ok: true, status: 'queued' })
    expect(fresh.calls.refresh).toBe(1)

    const pending = fakeRepository(ownerState({ manualRequestedAt: new Date(NOW - 60_000) }))
    const refused = await app('admin', pending.repository).handle(
      request('/home/energy/refresh', { method: 'POST' })
    )
    expect(refused.status).toBe(429)
    expect(await refused.json()).toEqual({ ok: false, status: 'pending', nextAllowedAt: null })
    expect(pending.calls.refresh).toBe(0)

    const unconfigured = fakeRepository(ownerState({ configured: false }))
    const conflict = await app('admin', unconfigured.repository).handle(
      request('/home/energy/refresh', { method: 'POST' })
    )
    expect(conflict.status).toBe(409)
  })

  it('validates and stores tariff versions', async () => {
    const { repository, calls } = fakeRepository()
    const owner = app('admin', repository)
    const created = await owner.handle(
      request('/home/tariffs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(validTariff),
      })
    )
    expect(created.status).toBe(201)
    expect(calls.created).toEqual([validTariff])
    const invalid = await owner.handle(
      request('/home/tariffs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...validTariff, basePriceMicroEurPerKwh: 0.2 }),
      })
    )
    expect(invalid.status).toBe(400)
    expect(calls.created).toHaveLength(1)
    expect((await owner.handle(request('/home/tariffs/1', { method: 'DELETE' }))).status).toBe(200)
    expect((await owner.handle(request('/home/tariffs/99', { method: 'DELETE' }))).status).toBe(404)
  })

  it('fails soft with a normalized retryable error when storage is down', async () => {
    const broken: HomeApiRepository = {
      ...fakeRepository().repository,
      readProviderState: async () => {
        throw new Error('connection refused')
      },
    }
    const response = await app('admin', broken).handle(request('/home/energy/overview'))
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      ok: false,
      code: 'HOME_UNAVAILABLE',
      message: 'Home data is temporarily unavailable',
      retryable: true,
      requestId: 'req-home-test',
    })
  })

  it('answers the owner reads within the deadline when storage hangs (database unreachable)', async () => {
    const hang = () => new Promise<never>(() => {})
    const hanging: HomeApiRepository = {
      ...fakeRepository().repository,
      readProviderState: hang,
      readDailyReadings: hang,
      readLoadCurve: hang,
      listTariffs: hang,
    }
    const logs: Record<string, unknown>[] = []
    const server = app('admin', hanging, entry => logs.push(entry as Record<string, unknown>))
    const started = performance.now()
    const responses = await Promise.all(
      ['/home/energy/overview', '/home/tariffs', '/home/status'].map(path =>
        server.handle(request(path))
      )
    )
    const elapsed = performance.now() - started
    // The default deadline: the owner page renders its unavailable state in under 2 s.
    expect(elapsed).toBeLessThan(2_000)
    for (const response of responses) {
      expect(response.status).toBe(503)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(((await response.json()) as { code: string; retryable: boolean }).retryable).toBe(true)
    }
    expect(logs.map(entry => entry.errName)).toEqual([
      'HomeStorageDeadlineError',
      'HomeStorageDeadlineError',
      'HomeStorageDeadlineError',
    ])
  })

  it('logs every owner storage failure with the request id and error class only', async () => {
    const fail = async () => {
      throw new Error('password=hunter2 connection refused')
    }
    const broken: HomeApiRepository = {
      ...fakeRepository().repository,
      readProviderState: fail,
      listTariffs: fail,
      createTariffVersion: fail,
      retireTariffVersion: fail,
    }
    const events: Record<string, unknown>[] = []
    const owner = app('admin', broken, event => {
      events.push(event)
    })
    const requests = [
      request('/home/status'),
      request('/home/energy/overview'),
      request('/home/tariffs'),
      request('/home/tariffs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(validTariff),
      }),
      request('/home/tariffs/1', { method: 'DELETE' }),
      request('/home/energy/refresh', { method: 'POST' }),
    ]
    const responses: Response[] = []
    for (const next of requests) responses.push(await owner.handle(next))
    expect(responses.map(response => response.status)).toEqual([503, 503, 503, 503, 503, 503])
    expect(events.map(event => event.operation)).toEqual([
      'status',
      'overview',
      'tariffs.list',
      'tariffs.create',
      'tariffs.retire',
      'refresh',
    ])
    for (const event of events) {
      expect(event).toMatchObject({
        level: 'warn',
        msg: 'home owner operation failed',
        requestId: 'req-home-test',
        errName: 'Error',
      })
    }
    expect(JSON.stringify(events)).not.toContain('hunter2')
  })

  it('exposes the typed provider health on status', async () => {
    const { repository } = fakeRepository(ownerState({ lastErrorCode: 'ConsentExpired' }))
    const body = await jsonOf(await app('admin', repository).handle(request('/home/status')))
    expect(body.scope).toBe('owner')
    expect(body.health).toMatchObject({
      provider: 'conso_api',
      domain: 'home',
      state: 'auth_required',
    })
  })
})
