import {
  householdProfileInputSchema,
  instrumentClassificationInputSchema,
  ownerResponseInputSchema,
  policyInputSchema,
} from '@finance-os/api-contract/intelligence'
import { Elysia, t } from 'elysia'
import { getAuth, getRequestMeta } from '../../../auth/context'
import { demoOrReal } from '../../../auth/demo-mode'
import {
  rejectInvalidCredentials,
  requireAdmin,
  requireAdminOrServiceAccess,
} from '../../../auth/guard'
import { hasServiceAccess } from '../../../auth/service-routes'
import type { IntelligenceUseCases } from '../domain/intelligence/create-intelligence-use-cases'
import {
  getDemoEpisodeList,
  getDemoEpisodeView,
  getDemoFlashList,
  getDemoHeldInstruments,
  getDemoInvestmentsView,
  getDemoPerformance,
  getDemoSettings,
} from '../domain/intelligence/demo-decision'

/**
 * Decision system endpoints. Visitors read a deterministic demo computed by
 * the same engine; the admin reads the stored decision episodes. Running a
 * cycle is admin-only, or the worker's private token on its service route.
 */

const forbidden = (requestId: string) => ({
  ok: false as const,
  code: 'DEMO_MODE_FORBIDDEN' as const,
  message: 'Admin session required',
  requestId,
})

const invalidBody = (requestId: string, message: string) => ({
  ok: false as const,
  code: 'INVALID_BODY' as const,
  message,
  requestId,
})

const notFound = (requestId: string, message: string) => ({
  ok: false as const,
  code: 'NOT_FOUND' as const,
  message,
  requestId,
})

export const createIntelligenceRoute = ({ useCases }: { useCases: IntelligenceUseCases }) =>
  new Elysia()
    .get('/intelligence/investments', context =>
      demoOrReal({
        context,
        demo: () => getDemoInvestmentsView(),
        real: () => {
          requireAdmin(context)
          return useCases.getInvestmentsView()
        },
      })
    )
    .get(
      '/intelligence/episodes',
      context => {
        const limit = context.query.limit ?? 24
        return demoOrReal({
          context,
          demo: () => getDemoEpisodeList(limit),
          real: () => {
            requireAdmin(context)
            return useCases.listDecisionEpisodes({ limit })
          },
        })
      },
      { query: t.Object({ limit: t.Optional(t.Numeric({ minimum: 1, maximum: 120 })) }) }
    )
    .get(
      '/intelligence/episodes/:episodeId',
      async context => {
        const { requestId } = getRequestMeta(context)
        const view = await demoOrReal({
          context,
          demo: () => getDemoEpisodeView(context.params.episodeId),
          real: () => {
            requireAdmin(context)
            return useCases.getEpisodeView(context.params.episodeId)
          },
        })
        if (!view) {
          context.set.status = 404
          return notFound(requestId, 'Decision episode not found')
        }
        return view
      },
      { params: t.Object({ episodeId: t.String({ minLength: 1, maxLength: 64 }) }) }
    )
    .get('/intelligence/flash', context =>
      demoOrReal({
        context,
        demo: () => getDemoFlashList(),
        real: () => {
          requireAdmin(context)
          return useCases.listFlash()
        },
      })
    )
    .get('/intelligence/performance', context =>
      demoOrReal({
        context,
        demo: () => getDemoPerformance(),
        real: () => {
          requireAdmin(context)
          return useCases.getPerformance()
        },
      })
    )
    .get('/intelligence/settings', context =>
      demoOrReal({
        context,
        demo: () => getDemoSettings(),
        real: () => {
          requireAdmin(context)
          return useCases.getSettings()
        },
      })
    )
    .post('/intelligence/settings/household', async context => {
      const { requestId } = getRequestMeta(context)
      return demoOrReal({
        context,
        demo: () => {
          context.set.status = 403
          return forbidden(requestId)
        },
        real: async () => {
          requireAdmin(context)
          const parsed = householdProfileInputSchema.safeParse(context.body)
          if (!parsed.success) {
            context.set.status = 400
            return invalidBody(requestId, 'Invalid household profile')
          }
          context.set.status = 201
          return { ...(await useCases.declareHousehold(parsed.data)), requestId }
        },
      })
    })
    .post('/intelligence/settings/policy', async context => {
      const { requestId } = getRequestMeta(context)
      return demoOrReal({
        context,
        demo: () => {
          context.set.status = 403
          return forbidden(requestId)
        },
        real: async () => {
          requireAdmin(context)
          const parsed = policyInputSchema.safeParse(context.body)
          if (!parsed.success) {
            context.set.status = 400
            return invalidBody(requestId, 'Invalid policy')
          }
          context.set.status = 201
          return { ...(await useCases.approvePolicy(parsed.data)), requestId }
        },
      })
    })
    .get('/intelligence/instruments', context =>
      demoOrReal({
        context,
        demo: () => getDemoHeldInstruments(),
        real: () => {
          requireAdmin(context)
          return useCases.listHeldInstruments()
        },
      })
    )
    .post(
      '/intelligence/instruments/:instrumentId/classification',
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
            const parsed = instrumentClassificationInputSchema.safeParse(context.body)
            if (!parsed.success) {
              context.set.status = 400
              return invalidBody(requestId, 'Invalid classification')
            }
            const result = await useCases.classifyInstrument({
              instrumentId: context.params.instrumentId,
              body: parsed.data,
            })
            if (!result.ok) {
              context.set.status = 404
              return notFound(requestId, 'Instrument not found')
            }
            context.set.status = 201
            return { ok: true as const, classificationId: result.classificationId, requestId }
          },
        })
      },
      { params: t.Object({ instrumentId: t.String({ minLength: 1, maxLength: 128 }) }) }
    )
    .post(
      '/intelligence/recommendations/:recommendationId/response',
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
            const parsed = ownerResponseInputSchema.safeParse(context.body)
            if (!parsed.success) {
              context.set.status = 400
              return invalidBody(requestId, 'Invalid owner response')
            }
            const result = await useCases.recordRecommendationResponse({
              recommendationId: context.params.recommendationId,
              body: parsed.data,
            })
            if (!result.ok) {
              context.set.status = 404
              return notFound(requestId, 'Recommendation not found')
            }
            context.set.status = 201
            return { ok: true as const, responseId: result.responseId, requestId }
          },
        })
      },
      { params: t.Object({ recommendationId: t.String({ minLength: 1, maxLength: 256 }) }) }
    )
    .post(
      '/intelligence/cycle',
      async context => {
        const { requestId } = getRequestMeta(context)
        rejectInvalidCredentials(context)
        return demoOrReal({
          context,
          isDemoMode: ctx => getAuth(ctx).mode !== 'admin' && !hasServiceAccess(ctx),
          demo: () => {
            context.set.status = 403
            return forbidden(requestId)
          },
          real: async () => {
            requireAdminOrServiceAccess(context)
            const result = await useCases.runDecisionCycle({
              cadence: context.body?.cadence ?? 'manual',
              requestId,
            })
            return { ok: true as const, requestId, ...result }
          },
        })
      },
      {
        body: t.Optional(
          t.Object({
            cadence: t.Optional(
              t.Union([t.Literal('monthly'), t.Literal('daily'), t.Literal('manual')])
            ),
          })
        ),
      }
    )
