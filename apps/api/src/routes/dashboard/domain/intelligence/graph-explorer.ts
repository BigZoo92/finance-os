import type {
  GraphChangesDto,
  GraphEntityDto,
  GraphExposureDto,
  GraphStatementDto,
  GraphStatusDto,
} from '@finance-os/api-contract/intelligence'
import {
  changeKindOf,
  MAX_REACH_HOPS,
  type GraphEdgeVersion,
  type GraphQueries,
} from '@finance-os/db/graph-projection'

/**
 * Read-only explorer of the temporal graph (docs/finance-os-intelligence/04 §3, §14). Admin reads
 * the serving graph (Neo4j); the demo reads the same questions answered in memory from fictional
 * decisions. Nothing here decides: the graph explains what the ledger and the decisions recorded,
 * as they were known at a chosen instant.
 */

export const GRAPH_CHANGES_LIMIT = 200
const ENTITY_INDEX_LIMIT = 300

type GraphSource = {
  id: string
  sourceKind: string
  title: string
  url: string | null
  availableAt: Date
}

type ProjectionStatus = {
  lastAssertionId: number
  journalHeadId: number
  lag: number
  rebuildRequired: boolean
}

type GraphSnapshotRow = {
  id: string
  builtAt: Date
  status: 'ready' | 'failed' | 'retired'
  nodeCount: number
  edgeCount: number
  fingerprint: string
}

export type GraphExplorerDeps = {
  mode: 'demo' | 'admin'
  engine: GraphStatusDto['engine']
  reader: GraphQueries
  sources: (ids: readonly string[]) => Promise<GraphSource[]>
  projectionStatus: () => Promise<ProjectionStatus>
  latestSnapshot: () => Promise<GraphSnapshotRow | null>
  now: () => Date
}

export const toStatementDto = (edge: GraphEdgeVersion): GraphStatementDto => ({
  assertionId: edge.assertionId,
  version: edge.version,
  predicate: edge.predicate,
  subject: edge.subject,
  object: edge.object,
  status: edge.status,
  method: edge.method,
  confidence: edge.confidence,
  validFrom: edge.validFrom,
  validTo: edge.validTo,
  recordedFrom: edge.recordedFrom,
  recordedTo: edge.recordedTo,
  episodeId: edge.episodeId,
  properties: edge.properties,
  change: changeKindOf(edge),
})

export const createGraphExplorer = (deps: GraphExplorerDeps) => {
  const exposure = async (input: { knownAt?: Date }): Promise<GraphExposureDto> => ({
    mode: deps.mode,
    ...(await deps.reader.householdExposure({ knownAt: input.knownAt ?? deps.now() })),
  })

  const entity = async (input: {
    key: string
    knownAt?: Date
    hops?: number
  }): Promise<GraphEntityDto | null> => {
    const knownAt = input.knownAt ?? deps.now()
    const [history, reach] = await Promise.all([
      deps.reader.entityHistory({ key: input.key, knownAt }),
      deps.reader.reach({ key: input.key, knownAt, maxHops: input.hops ?? 2 }),
    ])
    if (!history) return null
    const sources = await deps.sources(history.edges.map(edge => edge.episodeId))
    return {
      mode: deps.mode,
      entity: history.entity,
      statements: history.edges.map(toStatementDto),
      sources: sources
        .map(source => ({
          id: source.id,
          sourceKind: source.sourceKind,
          title: source.title,
          url: source.url,
          availableAt: source.availableAt.toISOString(),
        }))
        .toSorted((left, right) => left.availableAt.localeCompare(right.availableAt)),
      knownAt: knownAt.toISOString(),
      reach,
    }
  }

  const changes = async (input: { from: Date; to?: Date }): Promise<GraphChangesDto> => {
    const to = input.to ?? deps.now()
    const edges = await deps.reader.changesBetween({
      from: input.from,
      to,
      limit: GRAPH_CHANGES_LIMIT + 1,
    })
    return {
      mode: deps.mode,
      from: input.from.toISOString(),
      to: to.toISOString(),
      changes: edges.slice(0, GRAPH_CHANGES_LIMIT).map(toStatementDto),
      truncated: edges.length > GRAPH_CHANGES_LIMIT,
    }
  }

  const status = async (): Promise<GraphStatusDto> => {
    const [projection, snapshot, entities] = await Promise.all([
      deps.projectionStatus(),
      deps.latestSnapshot(),
      deps.reader.entities({ limit: ENTITY_INDEX_LIMIT + 1 }),
    ])
    return {
      mode: deps.mode,
      engine: deps.engine,
      enabled: true,
      ...projection,
      lastSnapshot: snapshot
        ? {
            id: snapshot.id,
            builtAt: snapshot.builtAt.toISOString(),
            status: snapshot.status,
            nodeCount: snapshot.nodeCount,
            edgeCount: snapshot.edgeCount,
            fingerprint: snapshot.fingerprint,
          }
        : null,
      entities: entities.slice(0, ENTITY_INDEX_LIMIT),
      entitiesTruncated: entities.length > ENTITY_INDEX_LIMIT,
    }
  }

  return { exposure, entity, changes, status, maxHops: MAX_REACH_HOPS }
}

export type GraphExplorer = ReturnType<typeof createGraphExplorer>

/** What the admin sees while the projection is switched off: no graph question is answered. */
export const disabledGraphStatus = (): GraphStatusDto => ({
  mode: 'admin',
  engine: 'neo4j',
  enabled: false,
  lastAssertionId: 0,
  journalHeadId: 0,
  lag: 0,
  rebuildRequired: false,
  lastSnapshot: null,
  entities: [],
  entitiesTruncated: false,
})
