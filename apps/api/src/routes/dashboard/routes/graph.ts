import { Elysia, t } from 'elysia'
import { getRequestMeta } from '../../../auth/context'
import { demoOrReal } from '../../../auth/demo-mode'
import { requireAdmin } from '../../../auth/guard'
import { logApiEvent, toErrorLogFields } from '../../../observability/logger'
import { getDemoGraphExplorer } from '../domain/intelligence/demo-decision'
import { disabledGraphStatus, type GraphExplorer } from '../domain/intelligence/graph-explorer'

/**
 * Read-only temporal graph explorer. Visitors read the demo graph built in memory from the
 * fictional decisions; the admin reads the serving graph (Neo4j), a projection of the assertion
 * journal. Every question can be asked "as known at" an instant. No route writes.
 */

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/
const ENTITY_KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}:.{1,200}$/

const invalidQuery = (requestId: string, message: string) => ({
  ok: false as const,
  code: 'INVALID_QUERY' as const,
  message,
  requestId,
})

const parseInstant = (value: string | undefined) => {
  if (value === undefined) return { ok: true as const, value: undefined }
  const parsed = Date.parse(value)
  return INSTANT.test(value) && Number.isFinite(parsed)
    ? { ok: true as const, value: new Date(parsed) }
    : { ok: false as const }
}

export const createGraphRoute = ({ explorer }: { explorer: GraphExplorer | null }) => {
  /** Admin graph reads: disabled projection and an unreachable graph answer 503, never data. */
  const adminRead = async <TValue>(
    context: Parameters<typeof getRequestMeta>[0] & { set: { status?: number | string } },
    operation: string,
    read: (graph: GraphExplorer) => Promise<TValue>
  ) => {
    const { requestId } = getRequestMeta(context)
    if (!explorer) {
      context.set.status = 503
      return {
        ok: false as const,
        code: 'GRAPH_PROJECTION_DISABLED' as const,
        message: 'The graph projection is switched off',
        requestId,
      }
    }
    try {
      return await read(explorer)
    } catch (error) {
      // Neo4j or the journal (PostgreSQL) failing: the explorer is unavailable, the rest of the
      // cockpit is not. Database messages are withheld from the log fields by the logger.
      logApiEvent({
        level: 'warn',
        msg: 'graph explorer unavailable',
        requestId,
        graph_operation: operation,
        ...toErrorLogFields({ error, includeStack: false }),
      })
      context.set.status = 503
      return {
        ok: false as const,
        code: 'GRAPH_UNAVAILABLE' as const,
        message: 'The graph database is unavailable',
        requestId,
      }
    }
  }

  return new Elysia()
    .get('/intelligence/graph/status', context =>
      demoOrReal({
        context,
        demo: () => getDemoGraphExplorer().status(),
        real: async () => {
          requireAdmin(context)
          if (!explorer) return disabledGraphStatus()
          return adminRead(context, 'status', graph => graph.status())
        },
      })
    )
    .get(
      '/intelligence/graph/exposure',
      async context => {
        const knownAt = parseInstant(context.query.knownAt)
        if (!knownAt.ok) {
          context.set.status = 400
          return invalidQuery(getRequestMeta(context).requestId, 'knownAt must be an ISO instant')
        }
        const input = knownAt.value ? { knownAt: knownAt.value } : {}
        return demoOrReal({
          context,
          demo: () => getDemoGraphExplorer().exposure(input),
          real: () => {
            requireAdmin(context)
            return adminRead(context, 'exposure', graph => graph.exposure(input))
          },
        })
      },
      { query: t.Object({ knownAt: t.Optional(t.String({ maxLength: 40 })) }) }
    )
    .get(
      '/intelligence/graph/entity',
      async context => {
        const { requestId } = getRequestMeta(context)
        const key = context.query.key
        const knownAt = parseInstant(context.query.knownAt)
        if (!ENTITY_KEY.test(key) || !knownAt.ok) {
          context.set.status = 400
          return invalidQuery(requestId, 'key must be Type:id and knownAt an ISO instant')
        }
        const input = {
          key,
          ...(knownAt.value ? { knownAt: knownAt.value } : {}),
          ...(context.query.hops ? { hops: context.query.hops } : {}),
        }
        const notFound = () => {
          context.set.status = 404
          return {
            ok: false as const,
            code: 'NOT_FOUND' as const,
            message: 'No such entity in the graph',
            requestId,
          }
        }
        return demoOrReal({
          context,
          demo: async () => (await getDemoGraphExplorer().entity(input)) ?? notFound(),
          real: () => {
            requireAdmin(context)
            return adminRead(
              context,
              'entity',
              async graph => (await graph.entity(input)) ?? notFound()
            )
          },
        })
      },
      {
        query: t.Object({
          key: t.String({ minLength: 3, maxLength: 270 }),
          knownAt: t.Optional(t.String({ maxLength: 40 })),
          hops: t.Optional(t.Numeric({ minimum: 1, maximum: 3 })),
        }),
      }
    )
    .get(
      '/intelligence/graph/changes',
      async context => {
        const from = parseInstant(context.query.from)
        const to = parseInstant(context.query.to)
        if (!from.ok || !to.ok || !from.value) {
          context.set.status = 400
          return invalidQuery(
            getRequestMeta(context).requestId,
            'from (required) and to must be ISO instants'
          )
        }
        const input = { from: from.value, ...(to.value ? { to: to.value } : {}) }
        return demoOrReal({
          context,
          demo: () => getDemoGraphExplorer().changes(input),
          real: () => {
            requireAdmin(context)
            return adminRead(context, 'changes', graph => graph.changes(input))
          },
        })
      },
      {
        query: t.Object({
          from: t.String({ maxLength: 40 }),
          to: t.Optional(t.String({ maxLength: 40 })),
        }),
      }
    )
}
