import {
  householdProfileInputSchema,
  hypothesisInputSchema,
  hypothesisResolutionInputSchema,
  instrumentClassificationInputSchema,
  ownerResponseInputSchema,
  policyInputSchema,
  thesisInputSchema,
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
import { logApiEvent } from '../../../observability/logger'
import type { IntelligenceUseCases } from '../domain/intelligence/create-intelligence-use-cases'
import {
  getDemoEpisodeList,
  getDemoEpisodeView,
  getDemoFlashList,
  getDemoHeldInstruments,
  getDemoInvestmentsView,
  DEMO_REPORT_MONTH,
  getDemoLab,
  getDemoMonthlyReport,
  getDemoPerformance,
  getDemoSettings,
} from '../domain/intelligence/demo-decision'
import type { LabUseCases } from '../domain/intelligence/lab'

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

export const createIntelligenceRoute = ({
  useCases,
  lab,
}: {
  useCases: IntelligenceUseCases
  lab: LabUseCases
}) =>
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
    .post(
      '/intelligence/episodes/:episodeId/narrative',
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
            const result = await useCases.writeNarrative(context.params.episodeId)
            if (!result.ok) {
              // NARRATOR_UNAVAILABLE: the language model is down; the decision stays readable.
              if (result.code === 'NARRATOR_UNAVAILABLE') {
                logApiEvent({
                  level: 'warn',
                  msg: 'intelligence narrator unavailable',
                  requestId,
                  errorName: result.errorName,
                })
              }
              context.set.status =
                result.code === 'NOT_FOUND'
                  ? 404
                  : result.code === 'NARRATOR_UNAVAILABLE'
                    ? 503
                    : 409
              return { ok: false as const, code: result.code, requestId }
            }
            context.set.status = 201
            return { ...result, requestId }
          },
        })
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
    .get(
      '/intelligence/report',
      context =>
        demoOrReal({
          context,
          demo: () => getDemoMonthlyReport(context.query.month ?? DEMO_REPORT_MONTH),
          real: () => {
            requireAdmin(context)
            return useCases.getMonthlyReport({
              month: context.query.month ?? new Date().toISOString().slice(0, 7),
            })
          },
        }),
      // A calendar month (01-12): `2026-13` is a 400, never a RangeError (500) downstream.
      { query: t.Object({ month: t.Optional(t.String({ pattern: '^\\d{4}-(0[1-9]|1[0-2])$' })) }) }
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
    .get('/intelligence/lab', context =>
      demoOrReal({
        context,
        demo: () => getDemoLab(),
        real: () => {
          requireAdmin(context)
          return lab.getLab()
        },
      })
    )
    .post('/intelligence/lab/hypotheses', async context => {
      const { requestId } = getRequestMeta(context)
      return demoOrReal({
        context,
        demo: () => {
          context.set.status = 403
          return forbidden(requestId)
        },
        real: async () => {
          requireAdmin(context)
          const parsed = hypothesisInputSchema.safeParse(context.body)
          if (!parsed.success) {
            context.set.status = 400
            return invalidBody(requestId, 'Invalid hypothesis')
          }
          const result = await lab.registerHypothesis(parsed.data)
          if (!result.ok) {
            context.set.status = 400
            return {
              ok: false as const,
              code: result.code,
              message: 'The resolution date must be in the future',
              requestId,
            }
          }
          context.set.status = 201
          return { ...result, requestId }
        },
      })
    })
    .post(
      '/intelligence/lab/hypotheses/:hypothesisId/resolution',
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
            const parsed = hypothesisResolutionInputSchema.safeParse(context.body)
            if (!parsed.success) {
              context.set.status = 400
              return invalidBody(requestId, 'Invalid resolution')
            }
            const result = await lab.resolveHypothesis({
              hypothesisId: context.params.hypothesisId,
              body: parsed.data,
            })
            if (!result.ok) {
              context.set.status = result.code === 'NOT_FOUND' ? 404 : 409
              return { ok: false as const, code: result.code, requestId }
            }
            return { ...result, requestId }
          },
        })
      },
      { params: t.Object({ hypothesisId: t.String({ minLength: 1, maxLength: 64 }) }) }
    )
    .post('/intelligence/lab/theses', async context => {
      const { requestId } = getRequestMeta(context)
      return demoOrReal({
        context,
        demo: () => {
          context.set.status = 403
          return forbidden(requestId)
        },
        real: async () => {
          requireAdmin(context)
          const parsed = thesisInputSchema.safeParse(context.body)
          if (!parsed.success) {
            context.set.status = 400
            return invalidBody(requestId, 'Invalid thesis')
          }
          context.set.status = 201
          return { ...(await lab.addThesis(parsed.data)), requestId }
        },
      })
    })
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
            const cadence = context.body?.cadence ?? 'manual'
            // The worker token only schedules: a manual cycle (always a new episode) needs the owner.
            if (getAuth(context).mode !== 'admin' && cadence === 'manual') {
              context.set.status = 403
              return forbidden(requestId)
            }
            const result = await useCases.runDecisionCycle({ cadence, requestId })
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
