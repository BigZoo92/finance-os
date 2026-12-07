import type { SimulationStateDto } from '@finance-os/api-contract/intelligence'
import { DEFAULT_AUTOMATION_LIMITS } from '@finance-os/finance-engine/automation'
import { Elysia, t } from 'elysia'
import { getRequestMeta } from '../../../auth/context'
import { demoOrReal } from '../../../auth/demo-mode'
import { requireAdmin } from '../../../auth/guard'
import type { SimulationUseCases } from '../domain/simulation/create-simulation-use-cases'

/**
 * Simulated execution only (07 §9-12): no route here can reach a broker, and
 * the database refuses any intent outside the `simulation` environment.
 * Every mutation is admin-only; visitors see an empty, read-only state.
 */

const forbidden = (requestId: string) => ({
  ok: false as const,
  code: 'DEMO_MODE_FORBIDDEN' as const,
  message: 'Admin session required',
  requestId,
})

const DEMO_STATE: SimulationStateDto = {
  mode: 'demo',
  environment: 'simulation',
  killSwitch: null,
  killSwitchReason: null,
  limits: DEFAULT_AUTOMATION_LIMITS,
  intents: [],
  shadowPositions: [],
}

const failureStatus = (code: string) =>
  code === 'NOT_FOUND' ? 404 : code === 'DUPLICATE' || code === 'WRONG_STATE' ? 409 : 400

export const createSimulationRoute = ({ useCases }: { useCases: SimulationUseCases }) =>
  new Elysia()
    .get('/simulation/state', context =>
      demoOrReal({
        context,
        demo: () => DEMO_STATE,
        real: () => {
          requireAdmin(context)
          return useCases.getState()
        },
      })
    )
    .post(
      '/simulation/kill-switch',
      async context => {
        const { requestId } = getRequestMeta(context)
        return demoOrReal({
          context,
          demo: () => {
            context.set.status = 403
            return forbidden(requestId)
          },
          real: async () => {
            requireAdmin(context)
            return { ...(await useCases.setKillSwitch(context.body)), requestId }
          },
        })
      },
      {
        body: t.Object({
          state: t.Union([t.Literal('ARMED'), t.Literal('TRIPPED')]),
          reason: t.String({ minLength: 3, maxLength: 280 }),
        }),
      }
    )
    .post(
      '/simulation/intents',
      async context => {
        const { requestId } = getRequestMeta(context)
        return demoOrReal({
          context,
          demo: () => {
            context.set.status = 403
            return forbidden(requestId)
          },
          real: async () => {
            requireAdmin(context)
            const result = await useCases.proposeFromRecommendation(context.body.recommendationId)
            if (!result.ok) context.set.status = failureStatus(result.code)
            else context.set.status = 201
            return { ...result, requestId }
          },
        })
      },
      { body: t.Object({ recommendationId: t.String({ minLength: 1, maxLength: 256 }) }) }
    )
    .post(
      '/simulation/intents/:intentId/approve',
      async context => {
        const { requestId } = getRequestMeta(context)
        return demoOrReal({
          context,
          demo: () => {
            context.set.status = 403
            return forbidden(requestId)
          },
          real: async () => {
            requireAdmin(context)
            const result = await useCases.approve({
              intentId: context.params.intentId,
              challengeHash: context.body.challengeHash,
            })
            if (!result.ok) context.set.status = failureStatus(result.code)
            return { ...result, requestId }
          },
        })
      },
      {
        params: t.Object({ intentId: t.String({ minLength: 1, maxLength: 64 }) }),
        body: t.Object({ challengeHash: t.String({ minLength: 64, maxLength: 64 }) }),
      }
    )
    .post(
      '/simulation/intents/:intentId/execute',
      async context => {
        const { requestId } = getRequestMeta(context)
        return demoOrReal({
          context,
          demo: () => {
            context.set.status = 403
            return forbidden(requestId)
          },
          real: async () => {
            requireAdmin(context)
            const result = await useCases.execute(context.params.intentId)
            if (!result.ok) context.set.status = failureStatus(result.code)
            return { ...result, requestId }
          },
        })
      },
      { params: t.Object({ intentId: t.String({ minLength: 1, maxLength: 64 }) }) }
    )
