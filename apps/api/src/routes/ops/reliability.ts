import {
  buildOpsSnapshot,
  type IntegrationRuntimeLayer,
  IntegrationRegistryService,
  ReliabilityStore,
} from '@finance-os/integrations'
import { DEMO_RELIABILITY_SNAPSHOT } from '@finance-os/integrations/demo'
import type { EnvKillSwitches, RepairSettings } from '@finance-os/integrations/repair'
import { Effect, type Layer } from 'effect'
import { Elysia, t } from 'elysia'
import { getRequestMeta } from '../../auth/context'
import { demoOrReal } from '../../auth/demo-mode'
import { requireAdmin } from '../../auth/guard'

/**
 * Admin reliability console (docs/bigzoo-os/reliability.md): provider states,
 * freshness, runs, incidents, repair attempts, notices and kill switches.
 * Visitors get the deterministic demo fixture, never a database read.
 * Mutations (manual retry, kill switch) require the admin session; a manual
 * retry only flags the provider, the owning worker job picks it up.
 */
export const createOpsReliabilityRoutes = ({
  layer,
  repair,
  envKillSwitches,
}: {
  layer: IntegrationRuntimeLayer
  repair: RepairSettings
  /** Live getter (env is read again on every request). */
  envKillSwitches: () => EnvKillSwitches
}) => {
  const run = <A, E>(effect: Effect.Effect<A, E, Layer.Layer.Success<IntegrationRuntimeLayer>>) =>
    Effect.runPromise(Effect.provide(effect, layer))

  const knownScope = (scope: string) =>
    Effect.gen(function* () {
      const registry = yield* IntegrationRegistryService
      return (
        scope === 'global' ||
        scope === 'mode:A' ||
        scope === 'mode:B' ||
        scope === 'mode:C' ||
        registry.policyOf(scope) !== undefined
      )
    })

  return (
    new Elysia({ prefix: '/ops/reliability' })
      // Owner console data (demo fixture included): never cached by a browser or proxy.
      // Set at transform time so refused, invalid and error responses carry it too.
      .onTransform(context => {
        context.set.headers['cache-control'] = 'private, no-store'
      })
      .get('/', context =>
        demoOrReal({
          context,
          demo: () => ({
            mode: 'demo' as const,
            ...DEMO_RELIABILITY_SNAPSHOT,
            requestId: getRequestMeta(context).requestId,
          }),
          real: async () => {
            requireAdmin(context)
            const snapshot = await run(
              buildOpsSnapshot({ repair, envKillSwitches: envKillSwitches() })
            )
            return {
              mode: 'admin' as const,
              ...snapshot,
              requestId: getRequestMeta(context).requestId,
            }
          },
        })
      )
      .post(
        '/providers/:provider/retry',
        async context => {
          requireAdmin(context)
          const { provider } = context.params
          const result = await run(
            Effect.gen(function* () {
              if (!(yield* knownScope(provider)) || provider === 'global') return false
              const store = yield* ReliabilityStore
              yield* store.requestRetry(provider, new Date())
              return true
            })
          )
          if (!result) {
            context.set.status = 404
            return {
              ok: false,
              code: 'UNKNOWN_PROVIDER',
              message: 'Unknown provider',
              requestId: getRequestMeta(context).requestId,
            }
          }
          return { ok: true, provider, requestId: getRequestMeta(context).requestId }
        },
        {
          params: t.Object({
            provider: t.String({ minLength: 1, maxLength: 40, pattern: '^[a-z0-9-]+$' }),
          }),
        }
      )
      .post(
        '/kill-switch',
        async context => {
          requireAdmin(context)
          const { scope, stopped, reason } = context.body
          const result = await run(
            Effect.gen(function* () {
              if (!(yield* knownScope(scope))) return false
              const store = yield* ReliabilityStore
              yield* store.setKillSwitch({
                scope,
                stopped,
                reason: reason ?? null,
                updatedAt: new Date(),
              })
              return true
            })
          )
          if (!result) {
            context.set.status = 400
            return {
              ok: false,
              code: 'UNKNOWN_SCOPE',
              message: 'Unknown kill switch scope',
              requestId: getRequestMeta(context).requestId,
            }
          }
          return { ok: true, scope, stopped, requestId: getRequestMeta(context).requestId }
        },
        {
          body: t.Object({
            scope: t.String({ minLength: 1, maxLength: 40, pattern: '^[a-zA-Z0-9:-]+$' }),
            stopped: t.Boolean(),
            reason: t.Optional(t.String({ maxLength: 120 })),
          }),
        }
      )
      .get(
        '/repairs/:id/task',
        async context => {
          requireAdmin(context)
          const attempt = await run(
            Effect.gen(function* () {
              const store = yield* ReliabilityStore
              return yield* store.getRepairAttempt(context.params.id)
            })
          )
          const markdown = attempt?.task?.['markdown']
          if (typeof markdown !== 'string') {
            context.set.status = 404
            return {
              ok: false,
              code: 'TASK_NOT_FOUND',
              message: 'No task for this attempt',
              requestId: getRequestMeta(context).requestId,
            }
          }
          return {
            ok: true,
            attemptId: attempt?.id,
            markdown,
            requestId: getRequestMeta(context).requestId,
          }
        },
        { params: t.Object({ id: t.Numeric({ minimum: 1 }) }) }
      )
  )
}
