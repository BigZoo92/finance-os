import {
  assembleExposure,
  byCodePoint,
  utcDay,
  type GraphEdgeVersion,
  type HouseholdExposure,
  type ReachedEntity,
  type VenueAtRisk,
} from './model'
import type { Neo4jHttpClient } from './neo4j-http'

/**
 * Read questions answered by the serving graph. Temporal filtering happens in Cypher, with the
 * same rules as the in-memory reference (`model.ts`): an edge counts when its version was known at
 * the instant and the statement was valid on that UTC day. Only `FoEntity` nodes are read.
 */

/** Cypher condition for one relationship variable (a code constant, never user input). */
const holdsAt = (r: string) =>
  `${r}.recordedFrom <= datetime($knownAt)
   AND (${r}.recordedTo IS NULL OR ${r}.recordedTo > datetime($knownAt))
   AND ${r}.status <> 'RETRACTED'
   AND (${r}.validFrom IS NULL OR ${r}.validFrom <= date($day))
   AND (${r}.validTo IS NULL OR ${r}.validTo > date($day))`

/**
 * Edge columns as known at the instant held by the Cypher parameter `horizon` (null: now). A
 * replacement recorded after that instant did not exist yet, so its closing instant is not
 * returned (`asKnownAt` in `model.ts`).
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
  r.propertiesJson AS propertiesJson`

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
  properties: row.propertiesJson === null ? null : (JSON.parse(row.propertiesJson) as never),
})

const rowsOf = (result: { columns: string[]; rows: unknown[][] } | undefined) =>
  (result?.rows ?? []).map(
    row =>
      Object.fromEntries(
        result?.columns.map((column, index) => [column, row[index]]) ?? []
      ) as never
  )

export const MAX_REACH_HOPS = 3
/** Hard ceilings: an entity's history and its reach are bounded whatever the graph size. */
export const MAX_REACH_RESULTS = 500
export const MAX_HISTORY_VERSIONS = 500

export const createGraphQueries = (neo4j: Neo4jHttpClient) => {
  const at = (knownAt: Date) => ({ knownAt: knownAt.toISOString(), day: utcDay(knownAt) })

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
  const reach = async (input: {
    key: string
    knownAt: Date
    maxHops: number
  }): Promise<ReachedEntity[]> => {
    const hops = Math.min(MAX_REACH_HOPS, Math.max(1, Math.trunc(input.maxHops)))
    const rows = (await neo4j.query(
      `MATCH path = (start:FoEntity {key: $key})-[*1..${hops}]-(other:FoEntity)
       WHERE other <> start AND all(r IN relationships(path) WHERE ${holdsAt('r')})
       RETURN other.key AS key, other.type AS type, other.id AS id, min(length(path)) AS hops
       ORDER BY hops, key
       LIMIT $limit`,
      { key: input.key, limit: MAX_REACH_RESULTS, ...at(input.knownAt) }
    )) as ReachedEntity[]
    return rows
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

  return { householdExposure, changesBetween, entityHistory, reach, entities }
}

export type GraphQueries = ReturnType<typeof createGraphQueries>
