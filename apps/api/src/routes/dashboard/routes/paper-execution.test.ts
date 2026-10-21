import { describe, expect, it } from 'bun:test'
import { Elysia } from 'elysia'
import { DemoModeForbiddenError } from '../../../auth/guard'
import type { PaperBoundaryUseCases, StoreAuthorizationResult } from '../domain/execution'
import { createPaperExecutionRoute } from './paper-execution'

const NONCE = 'test-nonce-not-random-0001'

const createUseCases = (storeResult: StoreAuthorizationResult) => {
  const calls = { status: 0, store: 0, revoke: 0, executor: 0 }
  const useCases: PaperBoundaryUseCases = {
    status: async () => {
      calls.status += 1
      return {
        mode: 'admin',
        environment: 'simulation',
        paper: { configured: false, problems: ['BROKER_ENVIRONMENT'], account: null },
        killSwitch: 'ARMED',
        authorization: null,
        submission: 'not_wired',
        live: 'does_not_exist',
      }
    },
    storeAuthorization: async () => {
      calls.store += 1
      return storeResult
    },
    revokeAuthorization: async ({ nonce }) => {
      calls.revoke += 1
      return nonce === NONCE ? 'revoked' : 'not_found'
    },
    createPaperExecutor: async () => {
      calls.executor += 1
      throw new Error('no route may build a paper executor')
    },
  }
  return { useCases, calls }
}

const createApp = (mode: 'admin' | 'demo', useCases: PaperBoundaryUseCases) =>
  new Elysia({ prefix: '/dashboard' })
    .derive(() => ({
      auth: { mode },
      requestMeta: { requestId: 'req-paper', startedAtMs: 0 },
    }))
    .onError(({ error, set }) => {
      if (error instanceof DemoModeForbiddenError) {
        set.status = 403
        return { code: error.code }
      }
      return undefined
    })
    .use(createPaperExecutionRoute({ useCases }))

const request = (app: ReturnType<typeof createApp>, path: string, body?: unknown) =>
  app.handle(
    new Request(`http://api.internal${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
  )

const document = { authorization: { version: 1 }, signature: 'c2lnbmF0dXJl' }

describe('paper execution routes', () => {
  it('serves visitors a deterministic disabled status and refuses every mutation', async () => {
    const { useCases, calls } = createUseCases({
      ok: true,
      status: 'stored',
      validFrom: '',
      validTo: '',
    })
    const app = createApp('demo', useCases)
    const response = await request(app, '/dashboard/execution/paper/status')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      mode: 'demo',
      environment: 'simulation',
      paper: { configured: false, problems: [], account: null },
      killSwitch: null,
      authorization: null,
      submission: 'not_wired',
      live: 'does_not_exist',
    })
    expect((await request(app, '/dashboard/execution/paper/authorizations', document)).status).toBe(
      403
    )
    expect(
      (
        await request(app, `/dashboard/execution/paper/authorizations/${NONCE}/revoke`, {
          reason: 'owner',
        })
      ).status
    ).toBe(403)
    expect(Object.values(calls).every(count => count === 0)).toBe(true)
  })

  it('maps the admin outcomes to statuses, never building an executor', async () => {
    const stored = createUseCases({ ok: true, status: 'stored', validFrom: 'a', validTo: 'b' })
    const admin = createApp('admin', stored.useCases)
    expect((await request(admin, '/dashboard/execution/paper/status')).status).toBe(200)
    expect(
      (await request(admin, '/dashboard/execution/paper/authorizations', document)).status
    ).toBe(201)
    const duplicate = createApp(
      'admin',
      createUseCases({ ok: true, status: 'duplicate', validFrom: 'a', validTo: 'b' }).useCases
    )
    expect(
      (await request(duplicate, '/dashboard/execution/paper/authorizations', document)).status
    ).toBe(200)
    const notConfigured = createApp(
      'admin',
      createUseCases({ ok: false, code: 'paper_not_configured', problems: ['BROKER_ENVIRONMENT'] })
        .useCases
    )
    const refusedResponse = await request(
      notConfigured,
      '/dashboard/execution/paper/authorizations',
      document
    )
    expect(refusedResponse.status).toBe(409)
    expect(await refusedResponse.json()).toMatchObject({
      ok: false,
      code: 'paper_not_configured',
      requestId: 'req-paper',
    })
    const refused = createApp(
      'admin',
      createUseCases({ ok: false, code: 'authorization_refused', reason: 'bad_signature' }).useCases
    )
    expect(
      (await request(refused, '/dashboard/execution/paper/authorizations', document)).status
    ).toBe(422)
    // A body without a signature never reaches the use case.
    expect(
      (await request(admin, '/dashboard/execution/paper/authorizations', { authorization: {} }))
        .status
    ).toBe(422)

    expect(
      (
        await request(admin, `/dashboard/execution/paper/authorizations/${NONCE}/revoke`, {
          reason: 'owner',
        })
      ).status
    ).toBe(200)
    expect(
      (
        await request(
          admin,
          '/dashboard/execution/paper/authorizations/unknown-nonce-0000000000000/revoke',
          {
            reason: 'owner',
          }
        )
      ).status
    ).toBe(404)
    expect(
      (
        await request(admin, '/dashboard/execution/paper/authorizations/short/revoke', {
          reason: 'owner',
        })
      ).status
    ).toBe(422)
    expect(stored.calls).toEqual({ status: 1, store: 1, revoke: 2, executor: 0 })
  })

  it('exposes no route that submits, approves or proposes a paper order', async () => {
    const { useCases, calls } = createUseCases({
      ok: true,
      status: 'stored',
      validFrom: '',
      validTo: '',
    })
    const app = createApp('admin', useCases)
    for (const path of [
      '/dashboard/execution/paper/intents',
      '/dashboard/execution/paper/intents/i-1/approve',
      '/dashboard/execution/paper/intents/i-1/execute',
      '/dashboard/execution/paper/orders',
      '/dashboard/execution/live/orders',
    ]) {
      expect((await request(app, path, {})).status).toBe(404)
    }
    expect(calls.executor).toBe(0)
  })
})
