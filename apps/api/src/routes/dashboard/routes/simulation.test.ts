import { describe, expect, it } from 'bun:test'
import { simulationStateSchema } from '@finance-os/api-contract/intelligence'
import { Elysia } from 'elysia'
import { DemoModeForbiddenError } from '../../../auth/guard'
import type { SimulationUseCases } from '../domain/simulation/create-simulation-use-cases'
import { createSimulationRoute } from './simulation'

const createUseCases = () => {
  const calls = { getState: 0, setKillSwitch: 0, propose: 0, approve: 0, execute: 0 }
  const useCases: SimulationUseCases = {
    getState: async () => {
      calls.getState += 1
      return {
        mode: 'admin',
        environment: 'simulation',
        killSwitch: 'ARMED',
        killSwitchReason: 'test',
        limits: {} as never,
        intents: [],
        shadowPositions: [],
      }
    },
    setKillSwitch: async input => {
      calls.setKillSwitch += 1
      return { ok: true, state: input.state }
    },
    proposeFromRecommendation: async id => {
      calls.propose += 1
      return id === 'hold'
        ? { ok: false, code: 'NOT_AN_ORDER' }
        : { ok: true, intentId: 'i-1', state: 'AWAITING_APPROVAL', canonicalHash: 'h', checks: [] }
    },
    approve: async () => {
      calls.approve += 1
      return { ok: false, code: 'HASH_MISMATCH' }
    },
    execute: async () => {
      calls.execute += 1
      return { ok: true, state: 'FILLED' }
    },
  }
  return { useCases, calls }
}

const createApp = (mode: 'admin' | 'demo', useCases: SimulationUseCases) =>
  new Elysia({ prefix: '/dashboard' })
    .derive(() => ({
      auth: { mode },
      requestMeta: { requestId: 'req-sim', startedAtMs: 0 },
    }))
    .onError(({ error, set }) => {
      if (error instanceof DemoModeForbiddenError) {
        set.status = 403
        return { code: error.code }
      }
      return undefined
    })
    .use(createSimulationRoute({ useCases }))

const post = (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
  app.handle(
    new Request(`http://api.internal${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  )

describe('simulation routes', () => {
  it('shows visitors an empty simulation and refuses every mutation', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp('demo', useCases)
    const state = simulationStateSchema.parse(
      await (await app.handle(new Request('http://api.internal/dashboard/simulation/state'))).json()
    )
    expect(state).toMatchObject({
      mode: 'demo',
      environment: 'simulation',
      intents: [],
      killSwitch: null,
    })
    expect(
      (await post(app, '/dashboard/simulation/kill-switch', { state: 'ARMED', reason: 'go now' }))
        .status
    ).toBe(403)
    expect(
      (await post(app, '/dashboard/simulation/intents', { recommendationId: 'r' })).status
    ).toBe(403)
    expect((await post(app, '/dashboard/simulation/intents/i-1/execute', {})).status).toBe(403)
    expect(Object.values(calls).every(count => count === 0)).toBe(true)
  })

  it('maps use case outcomes to statuses for the admin', async () => {
    const { useCases, calls } = createUseCases()
    const app = createApp('admin', useCases)
    expect(
      (await post(app, '/dashboard/simulation/intents', { recommendationId: 'r' })).status
    ).toBe(201)
    expect(
      (await post(app, '/dashboard/simulation/intents', { recommendationId: 'hold' })).status
    ).toBe(400)
    expect(
      (
        await post(app, '/dashboard/simulation/intents/i-1/approve', {
          challengeHash: 'a'.repeat(64),
        })
      ).status
    ).toBe(400)
    expect(
      (await post(app, '/dashboard/simulation/intents/i-1/approve', { challengeHash: 'short' }))
        .status
    ).toBe(422)
    expect((await post(app, '/dashboard/simulation/intents/i-1/execute', {})).status).toBe(200)
    expect([calls.propose, calls.approve, calls.execute]).toEqual([2, 1, 1])
  })
})
