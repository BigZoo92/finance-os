import { describe, expect, it } from 'bun:test'
import { Elysia } from 'elysia'
import { DemoModeForbiddenError, InvalidCredentialsError } from '../../../auth/guard'
import type { ApiDb, DashboardRouteRuntime } from '../types'
import { createTradingLabRoute } from './trading-lab'

/**
 * `POST /dashboard/trading-lab/attention/rebuild` is a service route (worker
 * scheduler, private token) and an admin action. A demo visitor or a caller
 * with a wrong token used to get a fake `200 { ok: true, generated: 0 }`, so a
 * misconfigured worker looked healthy.
 */
const createApp = (input: { mode: 'admin' | 'demo'; token?: 'valid' | 'invalid' }) =>
  new Elysia({ prefix: '/dashboard' })
    .derive(() => ({
      auth: { mode: input.mode },
      internalAuth:
        input.token === undefined
          ? { hasValidToken: false, tokenSource: null }
          : { hasValidToken: input.token === 'valid', tokenSource: 'authorization' as const },
      requestMeta: { requestId: 'req-attention', startedAtMs: 0 },
    }))
    .onError(({ error, set }) => {
      if (error instanceof DemoModeForbiddenError) {
        set.status = 403
        return { code: error.code }
      }
      if (error instanceof InvalidCredentialsError) {
        set.status = 401
        return { code: error.code }
      }
      return undefined
    })
    .use(
      createTradingLabRoute({
        // The rebuild never reaches the database in these cases.
        db: {} as ApiDb,
        repositories: {} as Pick<
          DashboardRouteRuntime['repositories'],
          'tradingLab' | 'signalItems'
        >,
        quantServiceEnabled: false,
        quantServiceUrl: 'http://quant.invalid',
        quantServiceTimeoutMs: 1,
        knowledgeServiceEnabled: false,
        knowledgeServiceUrl: 'http://knowledge.invalid',
        internalServiceToken: undefined,
        graphIngestEnabled: false,
        marketDataDeps: {
          eodhdApiKey: undefined,
          twelveDataApiKey: undefined,
          marketDataEodhdEnabled: false,
          marketDataTwelveDataEnabled: false,
          forceFixtureFallback: true,
        },
      })
    )

const rebuild = (app: ReturnType<typeof createApp>) =>
  app.handle(
    new Request('http://api.internal/dashboard/trading-lab/attention/rebuild', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
  )

describe('attention rebuild service route', () => {
  it('refuses a demo visitor instead of reporting a fake success', async () => {
    const response = await rebuild(createApp({ mode: 'demo' }))
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ ok: false, code: 'DEMO_MODE_FORBIDDEN' })
  })

  it('rejects a wrong private token with 401 (a misconfigured worker is visible)', async () => {
    const response = await rebuild(createApp({ mode: 'demo', token: 'invalid' }))
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ code: 'INVALID_CREDENTIALS' })
  })
})
