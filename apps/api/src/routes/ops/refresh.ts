import { Elysia, t } from 'elysia'
import { getAuth, getRequestMeta } from '../../auth/context'
import { requireAdminOrServiceAccess } from '../../auth/guard'
import type { DashboardRouteRuntime } from '../dashboard/types'
import { createRefreshJobRegistry } from './refresh-registry'

const jobParamsSchema = t.Object({
  jobId: t.String({ minLength: 1 }),
})

const runBodySchema = t.Optional(
  t.Object({
    trigger: t.Optional(
      t.Union([t.Literal('manual'), t.Literal('scheduled'), t.Literal('internal')])
    ),
    runKind: t.Optional(
      t.Union([t.Literal('night'), t.Literal('morning'), t.Literal('manual'), t.Literal('dry_run')])
    ),
    dryRun: t.Optional(t.Boolean()),
    staleAfterMs: t.Optional(t.Integer({ minimum: 60_000 })),
  })
)

const DEFAULT_STALE_AFTER_MS = 30 * 60 * 1000

const toTriggerSource = (
  trigger: string | undefined,
  fallback: 'manual-global' | 'manual-individual'
) => {
  if (trigger === 'scheduled') {
    return 'cron' as const
  }
  if (trigger === 'internal') {
    return 'internal' as const
  }
  return fallback
}

const demoResponse = (
  requestId: string,
  registry: ReturnType<typeof createRefreshJobRegistry>
) => ({
  requestId,
  mode: 'demo' as const,
  jobs: registry.getJobs(),
  latestRun: null,
  history: [],
})

const recoverStaleRunsBeforeRefresh = async ({
  runtime,
  requestId,
  staleAfterMs,
}: {
  runtime: DashboardRouteRuntime
  requestId: string
  staleAfterMs: number
}) => {
  await Promise.all([
    runtime.useCases.recoverStaleAdvisorManualOperations?.({
      mode: 'admin',
      requestId,
      staleAfterMs,
    }),
    runtime.useCases.recoverStaleBackgroundRuns?.({
      mode: 'admin',
      requestId,
      staleAfterMs,
    }),
  ])
}

export const createOpsRefreshRoute = ({
  runtime,
  config,
}: {
  runtime: DashboardRouteRuntime
  config: {
    externalInvestmentsEnabled: boolean
    ibkrFlexEnabled: boolean
    binanceSpotEnabled: boolean
    newsEnabled: boolean
    marketsEnabled: boolean
    advisorEnabled: boolean
    socialEnabled: boolean
    assetValuationEnabled: boolean
    legacyAdvisorRecommendationsEnabled: boolean
  }
}) => {
  const registry = createRefreshJobRegistry({ runtime, config })

  return new Elysia({ prefix: '/ops/refresh' })
    .get('/jobs', context => {
      const requestId = getRequestMeta(context).requestId
      return {
        requestId,
        mode: getAuth(context).mode,
        jobs: registry.getJobs(),
      }
    })
    .get('/runs', async context => {
      const requestId = getRequestMeta(context).requestId
      const auth = getAuth(context)
      if (auth.mode !== 'admin') {
        return demoResponse(requestId, registry)
      }
      requireAdminOrServiceAccess(context)
      return registry.getStatus({ requestId, mode: 'admin' })
    })
    .get(
      '/runs/:runId',
      async context => {
        const requestId = getRequestMeta(context).requestId
        const auth = getAuth(context)
        if (auth.mode !== 'admin') {
          context.set.status = 404
          return {
            ok: false,
            code: 'REFRESH_RUN_NOT_FOUND',
            message: 'Refresh run not found in demo mode.',
            requestId,
          }
        }
        requireAdminOrServiceAccess(context)
        const run = runtime.useCases.getAdvisorManualOperationById
          ? await runtime.useCases.getAdvisorManualOperationById({
              mode: 'admin',
              requestId,
              operationId: context.params.runId,
            })
          : null
        if (!run) {
          context.set.status = 404
          return {
            ok: false,
            code: 'REFRESH_RUN_NOT_FOUND',
            message: 'Refresh run not found.',
            requestId,
          }
        }
        return run
      },
      {
        params: t.Object({ runId: t.String({ minLength: 1 }) }),
      }
    )
    .get('/status', async context => {
      const requestId = getRequestMeta(context).requestId
      const auth = getAuth(context)
      if (auth.mode !== 'admin') {
        return demoResponse(requestId, registry)
      }
      requireAdminOrServiceAccess(context)
      return registry.getStatus({ requestId, mode: 'admin' })
    })
    .post(
      '/all',
      async context => {
        const requestId = getRequestMeta(context).requestId
        try {
          requireAdminOrServiceAccess(context)
        } catch {
          context.set.status = 403
          return {
            ok: false,
            code: 'DEMO_MODE_FORBIDDEN',
            message: 'Admin session or internal token required.',
            requestId,
          }
        }
        if (context.body?.dryRun !== true) {
          await recoverStaleRunsBeforeRefresh({
            runtime,
            requestId,
            staleAfterMs: context.body?.staleAfterMs ?? DEFAULT_STALE_AFTER_MS,
          })
        }
        return registry.runAll({
          requestId,
          triggerSource: toTriggerSource(context.body?.trigger, 'manual-global'),
          runKind: context.body?.dryRun
            ? 'dry_run'
            : (context.body?.runKind ??
              (context.body?.trigger === 'scheduled' ? 'morning' : 'manual')),
          dryRun: context.body?.dryRun === true,
        })
      },
      { body: runBodySchema }
    )
    .post(
      '/jobs/:jobId/run',
      async context => {
        const requestId = getRequestMeta(context).requestId
        const auth = getAuth(context)
        if (auth.mode !== 'admin') {
          context.set.status = 403
          return {
            ok: false,
            code: 'DEMO_MODE_FORBIDDEN',
            message: 'Admin session or internal token required.',
            requestId,
          }
        }
        requireAdminOrServiceAccess(context)
        await recoverStaleRunsBeforeRefresh({
          runtime,
          requestId,
          staleAfterMs: context.body?.staleAfterMs ?? DEFAULT_STALE_AFTER_MS,
        })
        return registry.runJob({
          jobId: context.params.jobId,
          requestId,
          triggerSource: toTriggerSource(context.body?.trigger, 'manual-individual'),
        })
      },
      {
        params: jobParamsSchema,
        body: runBodySchema,
      }
    )
    .post(
      '/stale-runs/recover',
      async context => {
        const requestId = getRequestMeta(context).requestId
        const auth = getAuth(context)
        if (auth.mode !== 'admin') {
          context.set.status = 403
          return {
            ok: false,
            code: 'DEMO_MODE_FORBIDDEN',
            message: 'Admin session or internal token required.',
            requestId,
          }
        }
        requireAdminOrServiceAccess(context)

        const staleAfterMs = context.body?.staleAfterMs ?? DEFAULT_STALE_AFTER_MS

        const manualRecovery = runtime.useCases.recoverStaleAdvisorManualOperations
          ? await runtime.useCases.recoverStaleAdvisorManualOperations({
              mode: 'admin',
              requestId,
              staleAfterMs,
            })
          : null
        const backgroundRecovery = runtime.useCases.recoverStaleBackgroundRuns
          ? await runtime.useCases.recoverStaleBackgroundRuns({
              mode: 'admin',
              requestId,
              staleAfterMs,
            })
          : null

        if (manualRecovery || backgroundRecovery) {
          const recovered = [
            ...(manualRecovery?.recovered ?? []),
            ...(backgroundRecovery?.recovered ?? []),
          ]
          const skipped = [
            ...(manualRecovery?.skipped ?? []),
            ...(backgroundRecovery?.skipped ?? []),
          ]
          return {
            ok: true,
            requestId,
            recoveredCount: recovered.length,
            skippedCount: skipped.length,
            manualRecoveredCount: manualRecovery?.recovered.length ?? 0,
            manualSkippedCount: manualRecovery?.skipped.length ?? 0,
            backgroundRecoveredCount: backgroundRecovery?.recovered.length ?? 0,
            backgroundSkippedCount: backgroundRecovery?.skipped.length ?? 0,
            recovered,
            skipped,
          }
        }

        // Fallback: when no recovery use case is registered, list current
        // running ops + flag stale candidates so admins can see them.
        const history = runtime.useCases.listAdvisorManualOperations
          ? await runtime.useCases.listAdvisorManualOperations({
              mode: 'admin',
              requestId,
              limit: 50,
            })
          : []
        const now = Date.now()
        const stale = history.filter(op => {
          if (op.status !== 'running' && op.status !== 'queued') return false
          const startedAt = new Date(op.startedAt).getTime()
          return Number.isFinite(startedAt) && now - startedAt >= staleAfterMs
        })

        return {
          ok: true,
          requestId,
          recoveredCount: 0,
          skippedCount: stale.length,
          recovered: [],
          skipped: stale,
          warning:
            'recoverStaleAdvisorManualOperations use case is not wired; returning stale candidates only.',
        }
      },
      {
        body: t.Optional(
          t.Object({
            staleAfterMs: t.Optional(t.Integer({ minimum: 60_000 })),
          })
        ),
      }
    )
    .post(
      '/runs/:runId/cancel',
      async context => {
        const requestId = getRequestMeta(context).requestId
        const auth = getAuth(context)
        if (auth.mode !== 'admin') {
          context.set.status = 403
          return {
            ok: false,
            code: 'DEMO_MODE_FORBIDDEN',
            message: 'Admin session or internal token required.',
            requestId,
          }
        }
        requireAdminOrServiceAccess(context)

        if (!runtime.useCases.cancelAdvisorManualOperation) {
          context.set.status = 501
          return {
            ok: false,
            code: 'REFRESH_CANCEL_NOT_IMPLEMENTED',
            message:
              'cancelAdvisorManualOperation use case is not wired in this runtime; cancellation must be performed via DB or stale-run recovery for now.',
            requestId,
          }
        }

        const cancelled = await runtime.useCases.cancelAdvisorManualOperation({
          mode: 'admin',
          requestId,
          operationId: context.params.runId,
        })
        if (!cancelled) {
          context.set.status = 404
          return {
            ok: false,
            code: 'REFRESH_RUN_NOT_FOUND',
            message: 'Refresh run not found.',
            requestId,
          }
        }
        return { ok: true, requestId, run: cancelled }
      },
      {
        params: t.Object({ runId: t.String({ minLength: 1 }) }),
      }
    )
}
