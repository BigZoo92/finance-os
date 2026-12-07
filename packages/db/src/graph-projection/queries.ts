import {
  assembleExposure,
  byCodePoint,
  utcDay,
  type GraphEdgeVersion,
  type HouseholdExposure,
  type KnownAtOptions,
  type ReachedEntity,
  type VenueAtRisk,
} from './model'
import type { Neo4jHttpClient } from './neo4j-http'
import {
  clampHops,
  LOOK_THROUGH_PREDICATES,
  LOOK_THROUGH_TARGET_TYPES,
  MAX_PATH_RESULTS,
  pathWeight,
  PROPAGATION_PREDICATES,
  type LookThroughPath,
  type PathStep,
  type PropagationPath,
} from './paths'

/**
 * Read questions answered by the serving graph. Temporal filtering happens in Cypher, with the
 * same rules as the in-memory reference (`model.ts`): an edge counts when its version was known at
 * the instant and the statement was valid on that UTC day. Only `FoEntity` nodes are read.
 */

/**
 * Cypher condition for one relationship variable (a code constant, never user input), with the
 * clock and partition rules of `model.ts`: `recorded` keeps the version recorded and public by
 * the instant, `public` the version public at the instant; `research` only when asked for.
 */
const holdsAt = (r: string) =>
  `(($clock = 'public'
      AND ${r}.availableFrom <= datetime($knownAt)
      AND (${r}.availableTo IS NULL OR ${r}.availableTo > datetime($knownAt)))
    OR ($clock <> 'public'
      AND ${r}.availableFrom <= datetime($knownAt)
      AND ${r}.recordedFrom <= datetime($knownAt)
      AND (${r}.recordedTo IS NULL OR ${r}.recordedTo > datetime($knownAt))))
   AND ($includeResearch OR ${r}.partition <> 'research')
   AND ${r}.status <> 'RETRACTED'
   AND (${r}.validFrom IS NULL OR ${r}.validFrom <= date($day))
   AND (${r}.validTo IS NULL OR ${r}.validTo > date($day))`

/** No entity twice on a path (Cypher only forbids repeating a relationship). */
const simplePath = (path: string) =>
  `all(n IN nodes(${path}) WHERE single(m IN nodes(${path}) WHERE m = n))`

/**
 * Edge columns as known at the instant held by the Cypher parameter `horizon` (null: now). A
 * replacement recorded or published after that instant did not exist yet, so its closing
 * instants are not returned (`asKnownAt` in `model.ts`).
 */
const edgeFields = (horizon: 'knownAt' | 'to') => `
  r.assertionId AS assertionId, r.assertionKey AS assertionKey, r.version AS version,
  type(r) AS predicate, s.type AS subjectType, s.id AS subjectId,
  o.type AS objectType, o.id AS objectId, r.status AS status, r.partition AS partition,
  r.episodeId AS episodeId, r.method AS method, r.confidence AS confidence,
  toString(r.validFrom) AS validFrom, toString(r.validTo) AS validTo,
  toString(r.recordedFrom) AS recordedFrom,
  CASE WHEN $${horizon} IS NOT NULL AND r.recordedTo > datetime($${horizon}) THEN null
       ELSE toString(r.recordedTo) END AS recordedTo,
  toString(r.availableFrom) AS availableFrom,
  CASE WHEN $${horizon} IS NOT NULL AND r.availableTo > datetime($${horizon}) THEN null
       ELSE toString(r.availableTo) END AS availableTo,
  r.measure AS measure, r.propertiesJson AS propertiesJson`

type EdgeRow = {
  assertionId: number
  assertionKey: string
  version: number
  predicate: string
  subjectType: string
  subjectId: string
  objectType: string
  objectId: string
  status: GraphEdgeVersion['status']
  partition: GraphEdgeVersion['partition']
  episodeId: string
  method: string
  confidence: number | null
  validFrom: string | null
  validTo: string | null
  recordedFrom: string
  recordedTo: string | null
  availableFrom: string
  availableTo: string | null
  measure: number | null
  propertiesJson: string | null
}

const toEdge = (row: EdgeRow): GraphEdgeVersion => ({
  assertionId: row.assertionId,
  assertionKey: row.assertionKey,
  version: row.version,
  predicate: row.predicate,
  subject: { type: row.subjectType, id: row.subjectId },
  object: { type: row.objectType, id: row.objectId },
  status: row.status,
  partition: row.partition,
  episodeId: row.episodeId,
  method: row.method,
  confidence: row.confidence,
  validFrom: row.validFrom,
  validTo: row.validTo,
  recordedFrom: new Date(row.recordedFrom).toISOString(),
  recordedTo: row.recordedTo === null ? null : new Date(row.recordedTo).toISOString(),
  availableFrom: new Date(row.availableFrom).toISOString(),
  availableTo: row.availableTo === null ? null : new Date(row.availableTo).toISOString(),
  measure: row.measure,
  properties: row.propertiesJson === null ? null : (JSON.parse(row.propertiesJson) as never),
})

const rowsOf = (result: { columns: string[]; rows: unknown[][] } | undefined) =>
  (result?.rows ?? []).map(
    row =>
      Object.fromEntries(
        result?.columns.map((column, index) => [column, row[index]]) ?? []
      ) as never
  )

const byPath = (left: { path: string[] }, right: { path: string[] }) =>
  byCodePoint(left.path.join('>'), right.path.join('>'))

export const MAX_REACH_HOPS = 3
/** Hard ceilings: an entity's history and its reach are bounded whatever the graph size. */
export const MAX_REACH_RESULTS = 500
export const MAX_HISTORY_VERSIONS = 500

export const createGraphQueries = (neo4j: Neo4jHttpClient) => {
  const at = (knownAt: Date, options: KnownAtOptions = {}) => ({
    knownAt: knownAt.toISOString(),
    day: utcDay(knownAt),
    clock: options.clock ?? 'recorded',
    includeResearch: options.includeResearch === true,
  })

  /** The household as known at an instant, and the venues at risk found by path. */
  const householdExposure = async (input: { knownAt: Date }): Promise<HouseholdExposure> => {
    const [edgesResult, riskResult] = await neo4j.run([
      {
        statement: `MATCH (s:FoEntity)-[r]->(o:FoEntity)
          WHERE r.partition = 'household' AND ${holdsAt('r')}
          RETURN ${edgeFields('knownAt')}
          ORDER BY r.assertionId`,
        parameters: at(input.knownAt),
      },
      {
        // A venue with no authorisation statement holding at the instant counts as unknown.
        statement: `MATCH (a:FoEntity {type: 'Account'})-[c:CUSTODIED_AT]->(v:FoEntity {type: 'Venue'})
          WHERE c.partition = 'household' AND ${holdsAt('c')}
          OPTIONAL MATCH (v)-[h:HAS_AUTHORIZATION]->(status:FoEntity {type: 'RegulatoryStatus'})
            WHERE h.partition = 'household' AND ${holdsAt('h')}
          WITH a, v, coalesce(status.id, 'unknown') AS authorization
          WHERE authorization <> 'authorized'
          OPTIONAL MATCH (a)-[holds:HOLDS]->(i:FoEntity {type: 'Instrument'})
            WHERE ${holdsAt('holds')}
          RETURN v.id AS venueId, authorization, a.id AS accountId,
                 collect(i.id) AS instrumentIds`,
        parameters: at(input.knownAt),
      },
    ])
    const byVenue = new Map<string, VenueAtRisk>()
    for (const row of rowsOf(riskResult) as Array<{
      venueId: string
      authorization: string
      accountId: string
      instrumentIds: string[]
    }>) {
      const entry = byVenue.get(row.venueId) ?? {
        venueId: row.venueId,
        authorization: row.authorization,
        accountIds: [],
        instrumentIds: [],
      }
      entry.accountIds = [...new Set([...entry.accountIds, row.accountId])].toSorted()
      entry.instrumentIds = [...new Set([...entry.instrumentIds, ...row.instrumentIds])].toSorted()
      byVenue.set(row.venueId, entry)
    }
    return assembleExposure({
      knownAt: input.knownAt,
      edges: (rowsOf(edgesResult) as EdgeRow[]).map(toEdge),
      venuesAtRisk: [...byVenue.values()].toSorted((left, right) =>
        byCodePoint(left.venueId, right.venueId)
      ),
    })
  }

  /** Every version recorded in `(from, to]`, oldest first. */
  const changesBetween = async (input: { from: Date; to: Date; limit: number }) =>
    (
      (await neo4j.query(
        `MATCH (s:FoEntity)-[r]->(o:FoEntity)
         WHERE r.recordedFrom > datetime($from) AND r.recordedFrom <= datetime($to)
         RETURN ${edgeFields('to')}
         ORDER BY r.recordedFrom, r.assertionId
         LIMIT $limit`,
        { from: input.from.toISOString(), to: input.to.toISOString(), limit: input.limit }
      )) as EdgeRow[]
    ).map(toEdge)

  /**
   * An entity and every version of every statement touching it, oldest first; with `knownAt`, only
   * the versions recorded by then (what was known at that instant).
   */
  const entityHistory = async (input: { key: string; knownAt?: Date }) => {
    const [entityResult, edgesResult] = await neo4j.run([
      {
        statement:
          'MATCH (n:FoEntity {key: $key}) RETURN n.key AS key, n.type AS type, n.id AS id, n.name AS name',
        parameters: { key: input.key },
      },
      {
        // The latest versions when an entity has more than the ceiling, returned oldest first.
        statement: `MATCH (:FoEntity {key: $key})-[r]-(:FoEntity)
          WHERE $knownAt IS NULL OR r.recordedFrom <= datetime($knownAt)
          WITH DISTINCT r
          ORDER BY r.recordedFrom DESC, r.assertionId DESC
          LIMIT $limit
          WITH r, startNode(r) AS s, endNode(r) AS o
          RETURN ${edgeFields('knownAt')}
          ORDER BY r.recordedFrom, r.assertionId`,
        parameters: {
          key: input.key,
          knownAt: input.knownAt?.toISOString() ?? null,
          limit: MAX_HISTORY_VERSIONS,
        },
      },
    ])
    const [entity] = rowsOf(entityResult) as Array<{
      key: string
      type: string
      id: string
      name: string | null
    }>
    return entity ? { entity, edges: (rowsOf(edgesResult) as EdgeRow[]).map(toEdge) } : null
  }

  /**
   * Entities linked to `key` within `maxHops` statements that all hold at the instant (variable
   * length path with a parameterised temporal filter on every edge).
   */
  const reach = async (
    input: { key: string; knownAt: Date; maxHops: number } & KnownAtOptions
  ): Promise<ReachedEntity[]> => {
    const hops = Math.min(MAX_REACH_HOPS, Math.max(1, Math.trunc(input.maxHops)))
    const rows = (await neo4j.query(
      `MATCH path = (start:FoEntity {key: $key})-[*1..${hops}]-(other:FoEntity)
       WHERE other <> start AND all(r IN relationships(path) WHERE ${holdsAt('r')})
       RETURN other.key AS key, other.type AS type, other.id AS id, min(length(path)) AS hops
       ORDER BY hops, key
       LIMIT $limit`,
      { key: input.key, limit: MAX_REACH_RESULTS, ...at(input.knownAt, input) }
    )) as ReachedEntity[]
    return rows
  }

  /**
   * Look-through of the household's holdings: Account -HOLDS-> Instrument, then TRACKS,
   * EXPOSED_TO and HOLDS outwards to countries, industries, companies, commodities, currencies
   * and chokepoints, every statement holding at the instant (2 to 4 statements per path).
   */
  const lookThrough = async (
    input: { knownAt: Date; maxHops: number; accountId?: string } & KnownAtOptions
  ): Promise<LookThroughPath[]> => {
    const exposureHops = clampHops(input.maxHops) - 1
    const rows = (await neo4j.query(
      `MATCH (a:FoEntity {type: 'Account'})-[h:HOLDS]->(i:FoEntity {type: 'Instrument'})
       WHERE h.partition = 'household' AND ${holdsAt('h')}
         AND ($accountId IS NULL OR a.id = $accountId)
       MATCH path = (i)-[rs:${LOOK_THROUGH_PREDICATES.join('|')}*1..${exposureHops}]->(t:FoEntity)
       WHERE t.type IN $targetTypes
         AND NOT a IN nodes(path) AND ${simplePath('path')}
         AND all(r IN rs WHERE ${holdsAt('r')})
       RETURN a.id AS accountId, i.id AS instrumentId, t.type AS targetType, t.id AS targetId,
              [n IN nodes(path) | n.key] AS keys,
              [r IN [h] + rs | {assertionKey: r.assertionKey, predicate: type(r), status: r.status,
                               partition: r.partition, measure: r.measure}] AS steps
       LIMIT $limit`,
      {
        accountId: input.accountId ?? null,
        targetTypes: [...LOOK_THROUGH_TARGET_TYPES],
        limit: MAX_PATH_RESULTS,
        ...at(input.knownAt, input),
      }
    )) as Array<{
      accountId: string
      instrumentId: string
      targetType: string
      targetId: string
      keys: string[]
      steps: PathStep[]
    }>
    return rows
      .map(row => ({
        accountId: row.accountId,
        instrumentId: row.instrumentId,
        target: { type: row.targetType, id: row.targetId },
        weight: pathWeight(row.steps.slice(1)),
        hops: row.steps.length,
        path: [`Account:${row.accountId}`, ...row.keys],
        steps: row.steps,
      }))
      .toSorted(byPath)
  }

  /**
   * Household holdings an event reaches: Event -AFFECTS-> X, then backwards along EXPOSED_TO,
   * TRACKS, HOLDS, TRANSITS and DEPENDS_ON to a held Instrument (2 to 4 statements per path).
   */
  const eventPropagation = async (
    input: { eventKey: string; knownAt: Date; maxHops: number } & KnownAtOptions
  ): Promise<PropagationPath[]> => {
    const backwardHops = clampHops(input.maxHops) - 2
    const rows = (await neo4j.query(
      `MATCH (e:FoEntity {key: $eventKey})-[af:AFFECTS]->(x:FoEntity)
       WHERE ${holdsAt('af')}
       MATCH path = (x)<-[rs:${PROPAGATION_PREDICATES.join('|')}*0..${backwardHops}]-(i:FoEntity {type: 'Instrument'})
       WHERE NOT e IN nodes(path) AND ${simplePath('path')}
         AND all(r IN rs WHERE ${holdsAt('r')}
           AND NOT (type(r) = 'HOLDS' AND r.partition = 'household' AND startNode(r).type = 'Account'))
       MATCH (a:FoEntity {type: 'Account'})-[h:HOLDS]->(i)
       WHERE h.partition = 'household' AND ${holdsAt('h')} AND NOT a IN nodes(path)
       RETURN e.id AS eventId, x.type AS affectedType, x.id AS affectedId, a.id AS accountId,
              i.id AS instrumentId, [n IN nodes(path) | n.key] AS keys,
              [r IN [af] + rs + [h] | {assertionKey: r.assertionKey, predicate: type(r),
                                       status: r.status, partition: r.partition,
                                       measure: r.measure}] AS steps
       LIMIT $limit`,
      { eventKey: input.eventKey, limit: MAX_PATH_RESULTS, ...at(input.knownAt, input) }
    )) as Array<{
      eventId: string
      affectedType: string
      affectedId: string
      accountId: string
      instrumentId: string
      keys: string[]
      steps: PathStep[]
    }>
    return rows
      .map(row => ({
        eventId: row.eventId,
        affected: { type: row.affectedType, id: row.affectedId },
        accountId: row.accountId,
        instrumentId: row.instrumentId,
        weight: pathWeight(row.steps.slice(0, -1)),
        hops: row.steps.length,
        path: [input.eventKey, ...row.keys, `Account:${row.accountId}`],
        steps: row.steps,
      }))
      .toSorted(byPath)
  }

  /** Entities to start from, by type then key (the explorer's index). */
  const entities = async (input: { type?: string; limit: number }) =>
    neo4j.query<{ key: string; type: string; id: string; name: string | null }>(
      `MATCH (n:FoEntity)
       WHERE $type IS NULL OR n.type = $type
       RETURN n.key AS key, n.type AS type, n.id AS id, n.name AS name
       ORDER BY n.type, n.key
       LIMIT $limit`,
      { type: input.type ?? null, limit: input.limit }
    )

  return {
    householdExposure,
    changesBetween,
    entityHistory,
    reach,
    lookThrough,
    eventPropagation,
    entities,
  }
}

export type GraphQueries = ReturnType<typeof createGraphQueries>
