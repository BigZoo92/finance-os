import { describe, expect, it } from 'bun:test'
import {
  graphChangesSchema,
  graphEntitySchema,
  graphExposureSchema,
  graphStatusSchema,
} from '@finance-os/api-contract/intelligence'
import {
  createMemoryGraphReader,
  GraphQueryError,
  type GraphQueries,
} from '@finance-os/db/graph-projection'
import { Elysia } from 'elysia'
import { DemoModeForbiddenError } from '../../../auth/guard'
import { createGraphExplorer, type GraphExplorer } from '../domain/intelligence/graph-explorer'
import { createGraphRoute } from './graph'

const createApp = (mode: 'admin' | 'demo', explorer: GraphExplorer | null) =>
  new Elysia({ prefix: '/dashboard' })
    .derive(() => ({
      auth: { mode },
      requestMeta: { requestId: 'req-graph', startedAtMs: 0 },
    }))
    .onError(({ error, set }) => {
      if (error instanceof DemoModeForbiddenError) {
        set.status = 403
        return { code: error.code }
      }
      return undefined
    })
    .use(createGraphRoute({ explorer }))

const get = async (app: ReturnType<typeof createApp>, path: string) => {
  const response = await app.handle(new Request(`http://api.internal/dashboard${path}`))
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

const adminExplorer = (reader: GraphQueries) =>
  createGraphExplorer({
    mode: 'admin',
    engine: 'neo4j',
    reader,
    sources: async () => [],
    projectionStatus: async () => ({
      lastAssertionId: 3,
      journalHeadId: 5,
      lag: 2,
      rebuildRequired: false,
    }),
    latestSnapshot: async () => null,
    now: () => new Date('2026-10-11T10:00:00Z'),
  })

describe('graph routes in demo mode', () => {
  it('answers from the demo graph built from the demo decisions, without any graph database', async () => {
    // A configured admin explorer that would fail is never reached by visitors.
    const unreachable = async () => {
      throw new Error('the admin graph must not be read in demo')
    }
    const app = createApp(
      'demo',
      adminExplorer({
        householdExposure: unreachable,
        changesBetween: unreachable,
        entityHistory: unreachable,
        reach: unreachable,
        lookThrough: unreachable,
        eventPropagation: unreachable,
        entities: unreachable,
      })
    )

    const status = graphStatusSchema.parse((await get(app, '/intelligence/graph/status')).body)
    expect(status).toMatchObject({
      mode: 'demo',
      enabled: true,
      lag: 0,
      engine: 'memory',
      entitiesTruncated: false,
    })
    expect(status.entities.map(entity => entity.key)).toContain('Venue:demo-platform-c')

    const exposure = graphExposureSchema.parse(
      (await get(app, '/intelligence/graph/exposure')).body
    )
    expect(exposure.mode).toBe('demo')
    expect(exposure.accounts.map(account => account.id)).toEqual([
      'demo-crypto',
      'demo-cto',
      'demo-current',
      'demo-livret-a',
      'demo-pea',
    ])
    const crypto = exposure.accounts.find(account => account.id === 'demo-crypto')
    expect(crypto?.venue).toMatchObject({ id: 'demo-platform-c', authorization: 'authorized' })
    expect(crypto?.holdings.map(holding => holding.instrumentId)).toEqual([
      'crypto:BTC',
      'crypto:USDX',
    ])
    // Cash is not a held instrument in the graph.
    expect(exposure.accounts.find(account => account.id === 'demo-current')?.holdings).toEqual([])

    const entity = graphEntitySchema.parse(
      (await get(app, '/intelligence/graph/entity?key=Venue:demo-platform-c&hops=2')).body
    )
    expect(entity.entity).toMatchObject({ type: 'Venue', name: 'Plateforme C (fictive)' })
    expect(entity.reach.map(reached => reached.key)).toContain('Instrument:crypto:USDX')
    expect(entity.sources.map(source => source.id)).toContain('decision:demo-2026-09')
  })

  it('lists what the October decision changed', async () => {
    const app = createApp('demo', null)
    const changes = graphChangesSchema.parse(
      (await get(app, '/intelligence/graph/changes?from=2026-09-15T00:00:00Z')).body
    )
    expect(changes.changes.length).toBeGreaterThan(0)
    expect(changes.changes.every(change => change.recordedFrom > '2026-09-15')).toBe(true)
    expect(changes.changes.some(change => change.predicate === 'RECOMMENDS')).toBe(true)
  })

  it('validates questions and reports unknown entities', async () => {
    const app = createApp('demo', null)
    expect((await get(app, '/intelligence/graph/exposure?knownAt=yesterday')).status).toBe(400)
    expect((await get(app, '/intelligence/graph/entity?key=nokey')).status).toBe(400)
    expect((await get(app, '/intelligence/graph/changes')).status).toBe(422)
    expect((await get(app, '/intelligence/graph/entity?key=Venue:nowhere')).status).toBe(404)
  })
})

describe('graph routes for the admin', () => {
  it('reports a disabled projection and answers no question without it', async () => {
    const app = createApp('admin', null)
    expect(
      graphStatusSchema.parse((await get(app, '/intelligence/graph/status')).body)
    ).toMatchObject({
      mode: 'admin',
      enabled: false,
    })
    const exposure = await get(app, '/intelligence/graph/exposure')
    expect(exposure.status).toBe(503)
    expect(exposure.body).toMatchObject({ ok: false, code: 'GRAPH_PROJECTION_DISABLED' })
  })

  it('reads the serving graph, with its lag', async () => {
    const app = createApp('admin', adminExplorer(createMemoryGraphReader({ edges: [] })))
    expect(
      graphStatusSchema.parse((await get(app, '/intelligence/graph/status')).body)
    ).toMatchObject({
      mode: 'admin',
      enabled: true,
      lag: 2,
    })
    expect(
      graphExposureSchema.parse((await get(app, '/intelligence/graph/exposure')).body).mode
    ).toBe('admin')
  })

  it('answers 503 for any read failure, the journal included', async () => {
    const app = createApp(
      'admin',
      adminExplorer({
        ...createMemoryGraphReader({ edges: [] }),
        householdExposure: async () => {
          throw new Error('connection terminated unexpectedly')
        },
      })
    )
    const response = await get(app, '/intelligence/graph/exposure')
    expect(response.status).toBe(503)
    expect(response.body).toMatchObject({ code: 'GRAPH_UNAVAILABLE' })
    expect(JSON.stringify(response.body)).not.toContain('connection terminated')
  })

  it('bounds the reach depth', async () => {
    const app = createApp('admin', adminExplorer(createMemoryGraphReader({ edges: [] })))
    for (const hops of ['0', '4', '1e1', 'NaN']) {
      expect((await get(app, `/intelligence/graph/entity?key=Venue:x&hops=${hops}`)).status).toBe(
        422
      )
    }
  })

  it('answers 503 without internal details when the graph database fails', async () => {
    const failing = async () => {
      throw new GraphQueryError('GRAPH_UNREACHABLE', 'Graph database unreachable')
    }
    const app = createApp(
      'admin',
      adminExplorer({
        householdExposure: failing,
        changesBetween: failing,
        entityHistory: failing,
        reach: failing,
        lookThrough: failing,
        eventPropagation: failing,
        entities: failing,
      })
    )
    const response = await get(app, '/intelligence/graph/exposure')
    expect(response.status).toBe(503)
    expect(response.body).toEqual({
      ok: false,
      code: 'GRAPH_UNAVAILABLE',
      message: 'The graph database is unavailable',
      requestId: 'req-graph',
    })
  })
})
