import { describe, expect, it } from 'bun:test'
import {
  createIntegrationRuntimeLayer,
  createMemoryStoreState,
  dryRunNoticeSink,
  MemoryReliabilityStoreLayer,
  ReliabilityStore,
  type ReliabilityStoreService,
} from '@finance-os/integrations'
import { DEFAULT_REPAIR_SETTINGS } from '@finance-os/integrations/repair'
import { Effect, Layer } from 'effect'
import { Elysia } from 'elysia'
import { DemoModeForbiddenError } from '../../auth/guard'
import { createOpsReliabilityRoutes } from './reliability'

const createApp = (mode: 'admin' | 'demo', storeOverride?: ReliabilityStoreService) => {
  const state = createMemoryStoreState()
  const store = storeOverride
    ? Layer.succeed(ReliabilityStore, storeOverride)
    : MemoryReliabilityStoreLayer(state)
  const app = new Elysia()
    .derive(() => ({ auth: { mode }, requestMeta: { requestId: 'req-rel', startedAtMs: 0 } }))
    .onError(({ error, set }) => {
      if (error instanceof DemoModeForbiddenError) {
        set.status = 403
        return { code: error.code }
      }
      return undefined
    })
    .use(
      createOpsReliabilityRoutes({
        layer: createIntegrationRuntimeLayer({
          store,
          settings: { discordMode: 'dry_run', noticeCapPerProviderPerHour: 4 },
          sink: dryRunNoticeSink,
          log: () => {},
        }),
        repair: DEFAULT_REPAIR_SETTINGS,
        envKillSwitches: () => ({ global: false, providers: ['riot'] }),
      })
    )
  return { app, state }
}

const call = async (
  app: { handle: (r: Request) => Promise<Response> },
  path: string,
  init?: RequestInit
) => {
  const response = await app.handle(
    new Request(`http://api.internal${path}`, {
      ...init,
      headers: { 'content-type': 'application/json' },
    })
  )
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

/** A store that fails the test if the demo path ever reads or writes it. */
const forbiddenStore = new Proxy({} as ReliabilityStoreService, {
  get: () => () => Effect.die('demo must not touch the reliability store'),
})

describe('ops reliability cache headers', () => {
  const headerOf = async (
    app: { handle: (r: Request) => Promise<Response> },
    path: string,
    init?: RequestInit
  ) =>
    (
      await app.handle(
        new Request(`http://api.internal${path}`, {
          ...init,
          headers: { 'content-type': 'application/json' },
        })
      )
    ).headers.get('cache-control')

  it('marks every response private, no-store (demo, admin, refused, invalid)', async () => {
    const demo = createApp('demo', forbiddenStore).app
    const admin = createApp('admin').app
    expect(await headerOf(demo, '/ops/reliability')).toBe('private, no-store')
    expect(await headerOf(demo, '/ops/reliability/')).toBe('private, no-store')
    expect(await headerOf(admin, '/ops/reliability')).toBe('private, no-store')
    expect(
      await headerOf(demo, '/ops/reliability/providers/enedis/retry', { method: 'POST' })
    ).toBe('private, no-store')
    expect(
      await headerOf(admin, '/ops/reliability/kill-switch', {
        method: 'POST',
        body: JSON.stringify({ scope: 'nope', stopped: true }),
      })
    ).toBe('private, no-store')
    expect(await headerOf(admin, '/ops/reliability/repairs/9/task')).toBe('private, no-store')
  })

  it('does not leak the header to sibling routes of the host app', async () => {
    const host = new Elysia().use(createApp('demo', forbiddenStore).app).get('/other', () => 'ok')
    expect(await headerOf(host, '/other')).toBeNull()
  })
})

describe('ops reliability routes', () => {
  it('serves visitors the labelled demo fixture without touching the store', async () => {
    const { app } = createApp('demo', forbiddenStore)
    const response = await call(app, '/ops/reliability')
    expect(response.status).toBe(200)
    expect(response.body['mode']).toBe('demo')
    expect((response.body['providers'] as unknown[]).length).toBeGreaterThan(5)
    expect(response.body['requestId']).toBe('req-rel')
  })

  it('refuses demo mutations', async () => {
    const { app } = createApp('demo', forbiddenStore)
    expect(
      (
        await call(app, '/ops/reliability/kill-switch', {
          method: 'POST',
          body: JSON.stringify({ scope: 'global', stopped: true }),
        })
      ).status
    ).toBe(403)
    expect(
      (await call(app, '/ops/reliability/providers/enedis/retry', { method: 'POST' })).status
    ).toBe(403)
  })

  it('gives the admin a live snapshot with env and database kill switches', async () => {
    const { app, state } = createApp('admin')
    const set = await call(app, '/ops/reliability/kill-switch', {
      method: 'POST',
      body: JSON.stringify({ scope: 'enedis', stopped: true, reason: 'maintenance' }),
    })
    expect(set.status).toBe(200)
    expect(state.killSwitches.get('enedis')?.stopped).toBe(true)
    const response = await call(app, '/ops/reliability')
    expect(response.body['mode']).toBe('admin')
    const switches = response.body['killSwitches'] as {
      scopes: { scope: string; source: string }[]
    }
    expect(switches.scopes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ scope: 'riot', source: 'env' }),
        expect.objectContaining({ scope: 'enedis', source: 'db' }),
      ])
    )
  })

  it('validates kill switch scopes and providers', async () => {
    const { app } = createApp('admin')
    expect(
      (
        await call(app, '/ops/reliability/kill-switch', {
          method: 'POST',
          body: JSON.stringify({ scope: 'nope', stopped: true }),
        })
      ).status
    ).toBe(400)
    expect(
      (await call(app, '/ops/reliability/providers/nope/retry', { method: 'POST' })).status
    ).toBe(404)
    expect((await call(app, '/ops/reliability/repairs/9/task')).status).toBe(404)
  })

  it('flags a manual retry on a known provider', async () => {
    const { app, state } = createApp('admin')
    state.providers.set('enedis', {
      provider: 'enedis',
      state: 'unavailable',
      stateSince: new Date(0),
      consecutiveFailures: 4,
      sameClassFailures: 4,
      consecutiveSuccesses: 0,
      lastRunAt: null,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastErrorClass: 'network',
      lastRequestId: null,
      retryRequestedAt: null,
    })
    expect(
      (await call(app, '/ops/reliability/providers/enedis/retry', { method: 'POST' })).status
    ).toBe(200)
    expect(state.providers.get('enedis')?.retryRequestedAt).toBeInstanceOf(Date)
  })
})
