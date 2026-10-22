import {
  assembleExposure,
  byCodePoint,
  changesBetween,
  edgesAsKnownAt,
  entityKey,
  historyOf,
  reachOf,
  type GraphEdgeVersion,
} from './model'
import { eventPropagationOf, lookThroughOf } from './paths'
import {
  MAX_HISTORY_VERSIONS,
  MAX_REACH_HOPS,
  MAX_REACH_RESULTS,
  type GraphQueries,
} from './queries'

/**
 * The read questions of `queries.ts` answered from edge versions in memory, with the reference
 * rules of `model.ts` and `paths.ts`. Used for the deterministic demo (no database) and as the
 * oracle the Neo4j answers are compared with.
 */
export const createMemoryGraphReader = (input: {
  edges: readonly GraphEdgeVersion[]
}): GraphQueries => {
  const { edges } = input
  // Like the projector: an entity is named by the latest statement about it that carries a name.
  const names = new Map<string, string>()
  for (const edge of edges.toSorted((left, right) => left.assertionId - right.assertionId)) {
    const name = edge.properties?.name
    if (typeof name === 'string') names.set(entityKey(edge.subject), name)
  }
  const entityList = () => {
    const entities = new Map<
      string,
      { key: string; type: string; id: string; name: string | null }
    >()
    for (const edge of edges) {
      for (const ref of [edge.subject, edge.object]) {
        const key = entityKey(ref)
        if (!entities.has(key)) {
          entities.set(key, { key, type: ref.type, id: ref.id, name: names.get(key) ?? null })
        }
      }
    }
    return [...entities.values()].toSorted(
      (left, right) => byCodePoint(left.type, right.type) || byCodePoint(left.key, right.key)
    )
  }

  return {
    householdExposure: async ({ knownAt }) =>
      assembleExposure({ knownAt, edges: edgesAsKnownAt(edges, knownAt) }),
    changesBetween: async ({ from, to, limit }) =>
      changesBetween(edges, { from, to }).slice(0, limit),
    entityHistory: async ({ key, knownAt }) => {
      const entity = entityList().find(item => item.key === key)
      if (!entity) return null
      const known = historyOf(edges, key).filter(
        edge => knownAt === undefined || Date.parse(edge.recordedFrom) <= knownAt.getTime()
      )
      return { entity, edges: known.slice(-MAX_HISTORY_VERSIONS) }
    },
    reach: async ({ key, knownAt, maxHops, ...options }) =>
      reachOf(
        edgesAsKnownAt(edges, knownAt, options),
        key,
        Math.min(MAX_REACH_HOPS, Math.max(1, Math.trunc(maxHops)))
      ).slice(0, MAX_REACH_RESULTS),
    lookThrough: async ({ knownAt, maxHops, accountId, ...options }) =>
      lookThroughOf(edgesAsKnownAt(edges, knownAt, options), {
        maxHops,
        ...(accountId === undefined ? {} : { accountId }),
      }),
    eventPropagation: async ({ eventKey, knownAt, maxHops, ...options }) =>
      eventPropagationOf(edgesAsKnownAt(edges, knownAt, options), { eventKey, maxHops }),
    entities: async ({ type, limit }) =>
      entityList()
        .filter(entity => type === undefined || entity.type === type)
        .slice(0, limit),
  }
}
