import { canonicalJson, sha256Hex } from '../ledger/canonical'
import type { GraphJournalRepository } from '../research/repository'
import {
  availableFromOf,
  entityKey,
  measureOf,
  PREDICATE_PATTERN,
  toEdgeVersions,
  type GraphEdgeVersion,
  type JournalAssertionRow,
} from './model'
import type { CypherStatement, Neo4jHttpClient } from './neo4j-http'

/**
 * Projects the assertion journal (PostgreSQL, the source of truth) into the serving graph
 * (Neo4j, 04 §3 and §16). The projection is rebuildable at any time from the journal.
 *
 * - Every projected node carries the `FoEntity` label and every edge links two of them, so the
 *   projection shares a Neo4j Community database (single database) with other graphs without
 *   reading or touching their nodes.
 * - One edge per assertion version, merged on its journal id: a replay never duplicates.
 * - A batch and the checkpoint that follows it are written in one transaction: after a crash the
 *   projector resumes from the last committed batch.
 */

/** 2: a version that only re-dates its predecessor closes it at its own public time (model.ts). */
export const PROJECTOR_VERSION = '2'
/**
 * `world-1` (alphafabric AF-07): the world, household and research partitions, the public clock
 * (`availableFrom`/`availableTo`) and the numeric measure on every edge. A projection built for
 * another ontology is rebuilt from the journal, never continued.
 */
export const ONTOLOGY_VERSION = 'world-1'
const STATE_ID = 'finance-os-graph'

export type GraphProjectorDeps = {
  neo4j: Neo4jHttpClient
  journal: Pick<
    GraphJournalRepository,
    'changelogSince' | 'headAssertionId' | 'recordSnapshot' | 'episodesByIds'
  >
  now: () => Date
  newId: () => string
  batchSize?: number
}

export type ProjectorState = {
  lastAssertionId: number
  /** Key of the statement at the checkpoint: ties the projection to the journal it came from. */
  lastAssertionKey: string | null
  projectorVersion: string
  ontologyVersion: string
} | null

type ProjectedEdgeRow = {
  assertionId: number
  predicate: string
  subjectKey: string
  objectKey: string
  status: string
  validFrom: string | null
  validTo: string | null
  recordedFrom: string
  recordedTo: string | null
  partition: string
  availableFrom: string
  availableTo: string | null
  measure: number | null
}

type EpisodeClock = (episodeId: string) => Date | null | undefined

const toCypherRow = (row: JournalAssertionRow, episodeAvailableAt: EpisodeClock) => {
  if (!PREDICATE_PATTERN.test(row.predicate)) {
    throw new Error(`Predicate outside the ontology: ${row.predicate.slice(0, 64)}`)
  }
  const name = row.properties?.name
  return {
    assertionId: row.id,
    supersedesId: row.supersedesId,
    assertionKey: row.assertionKey,
    version: row.version,
    predicate: row.predicate,
    subjectKey: entityKey({ type: row.subjectType, id: row.subjectId }),
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    subjectName: typeof name === 'string' ? name : null,
    objectKey: entityKey({ type: row.objectType, id: row.objectId ?? '' }),
    objectType: row.objectType,
    objectId: row.objectId ?? '',
    status: row.status,
    partition: row.partition,
    episodeId: row.episodeId,
    method: row.method,
    confidence: row.confidence === null ? null : Number(row.confidence),
    validFrom: row.validFrom,
    validTo: row.validTo,
    recordedFrom: row.recordedAt.toISOString(),
    availableFrom: availableFromOf(row, episodeAvailableAt),
    measure: measureOf(row.properties),
    // Canonical (sorted keys): the re-dating test compares it with the next version's.
    propertiesJson: row.properties === null ? null : canonicalJson(row.properties),
  }
}

const UPSERT_NODES = `
UNWIND $nodes AS node
MERGE (n:FoEntity {key: node.key})
  ON CREATE SET n.type = node.type, n.id = node.id
SET n.name = coalesce(node.name, n.name)`

/** The relationship type is a validated predicate: the only text interpolated into Cypher. */
const upsertEdges = (predicate: string) => `
UNWIND $rows AS row
MATCH (s:FoEntity {key: row.subjectKey}), (o:FoEntity {key: row.objectKey})
MERGE (s)-[r:${predicate} {assertionId: row.assertionId}]->(o)
SET r.assertionKey = row.assertionKey,
    r.version = row.version,
    r.status = row.status,
    r.partition = row.partition,
    r.episodeId = row.episodeId,
    r.method = row.method,
    r.confidence = row.confidence,
    r.validFrom = CASE WHEN row.validFrom IS NULL THEN null ELSE date(row.validFrom) END,
    r.validTo = CASE WHEN row.validTo IS NULL THEN null ELSE date(row.validTo) END,
    r.recordedFrom = datetime(row.recordedFrom),
    r.availableFrom = datetime(row.availableFrom),
    r.measure = row.measure,
    r.propertiesJson = row.propertiesJson
WITH s, o, row
OPTIONAL MATCH (s)-[previous:${predicate}]->(o)
  WHERE previous.assertionId = row.supersedesId
FOREACH (closed IN CASE WHEN previous IS NULL THEN [] ELSE [previous] END |
  SET closed.recordedTo = datetime(row.recordedFrom),
      closed.availableTo = CASE
        WHEN closed.status = row.status AND closed.partition = row.partition
          AND coalesce(toString(closed.validFrom), '') = coalesce(row.validFrom, '')
          AND coalesce(toString(closed.validTo), '') = coalesce(row.validTo, '')
          AND coalesce(closed.propertiesJson, '') = coalesce(row.propertiesJson, '')
        THEN closed.availableFrom
        ELSE datetime(row.availableFrom) END)`

const SAVE_CHECKPOINT = `
MERGE (state:FoProjectorState {id: $id})
SET state.lastAssertionId = $lastAssertionId,
    state.lastAssertionKey = $lastAssertionKey,
    state.projectorVersion = $projectorVersion,
    state.ontologyVersion = $ontologyVersion,
    state.updatedAt = datetime($now)`

/** What the projection must contain, in a form both sides can be reduced to. */
export const fingerprintOf = (rows: ProjectedEdgeRow[]) =>
  sha256Hex(
    rows
      .toSorted((left, right) => left.assertionId - right.assertionId)
      .map(row =>
        [
          row.assertionId,
          row.predicate,
          row.subjectKey,
          row.objectKey,
          row.status,
          row.validFrom ?? '',
          row.validTo ?? '',
          Date.parse(row.recordedFrom),
          row.recordedTo === null ? '' : Date.parse(row.recordedTo),
          row.partition,
          Date.parse(row.availableFrom),
          row.availableTo === null ? '' : Date.parse(row.availableTo),
          row.measure ?? '',
        ].join('|')
      )
      .join('\n')
  )

const expectedRowOf = (edge: GraphEdgeVersion): ProjectedEdgeRow => ({
  assertionId: edge.assertionId,
  predicate: edge.predicate,
  subjectKey: entityKey(edge.subject),
  objectKey: entityKey(edge.object),
  status: edge.status,
  validFrom: edge.validFrom,
  validTo: edge.validTo,
  recordedFrom: edge.recordedFrom,
  recordedTo: edge.recordedTo,
  partition: edge.partition,
  availableFrom: edge.availableFrom,
  availableTo: edge.availableTo,
  measure: edge.measure,
})

export const createGraphProjector = (deps: GraphProjectorDeps) => {
  const batchSize = deps.batchSize ?? 500

  /** Constraints are schema operations: one transaction each, idempotent. */
  const ensureSchema = async () => {
    await deps.neo4j.run([
      {
        statement:
          'CREATE CONSTRAINT fo_entity_key IF NOT EXISTS FOR (n:FoEntity) REQUIRE n.key IS UNIQUE',
      },
    ])
    await deps.neo4j.run([
      {
        statement:
          'CREATE CONSTRAINT fo_projector_state_id IF NOT EXISTS FOR (n:FoProjectorState) REQUIRE n.id IS UNIQUE',
      },
    ])
  }

  const readState = async (): Promise<ProjectorState> => {
    const [row] = await deps.neo4j.query<{
      lastAssertionId: number
      lastAssertionKey: string | null
      projectorVersion: string
      ontologyVersion: string
    }>(
      `MATCH (state:FoProjectorState {id: $id})
       RETURN state.lastAssertionId AS lastAssertionId,
              state.lastAssertionKey AS lastAssertionKey,
              state.projectorVersion AS projectorVersion,
              state.ontologyVersion AS ontologyVersion`,
      { id: STATE_ID }
    )
    return row ?? null
  }

  /** Public time of the source episodes of statements that carry no `available_at` of their own. */
  const episodeClockOf = async (rows: readonly JournalAssertionRow[]): Promise<EpisodeClock> => {
    const ids = [...new Set(rows.filter(row => row.availableAt === null).map(row => row.episodeId))]
    const episodes = new Map<string, Date>()
    for (let index = 0; index < ids.length; index += 1_000) {
      for (const episode of await deps.journal.episodesByIds(ids.slice(index, index + 1_000))) {
        episodes.set(episode.id, episode.availableAt)
      }
    }
    return episodeId => episodes.get(episodeId)
  }

  const projectBatch = async (rows: JournalAssertionRow[]) => {
    const episodeClock = await episodeClockOf(rows)
    // A statement with a literal object has no second node: the graph keeps entity links only.
    const cypherRows = rows
      .filter(row => row.objectId !== null)
      .map(row => toCypherRow(row, episodeClock))
    const nodes = new Map<string, { key: string; type: string; id: string; name: string | null }>()
    for (const row of cypherRows) {
      const subject = nodes.get(row.subjectKey)
      nodes.set(row.subjectKey, {
        key: row.subjectKey,
        type: row.subjectType,
        id: row.subjectId,
        name: row.subjectName ?? subject?.name ?? null,
      })
      if (!nodes.has(row.objectKey)) {
        nodes.set(row.objectKey, {
          key: row.objectKey,
          type: row.objectType,
          id: row.objectId,
          name: null,
        })
      }
    }
    const byPredicate = new Map<string, typeof cypherRows>()
    for (const row of cypherRows) {
      byPredicate.set(row.predicate, [...(byPredicate.get(row.predicate) ?? []), row])
    }
    const last = rows.at(-1)
    const statements: CypherStatement[] = [
      { statement: UPSERT_NODES, parameters: { nodes: [...nodes.values()] } },
      ...[...byPredicate.entries()].map(([predicate, predicateRows]) => ({
        statement: upsertEdges(predicate),
        parameters: { rows: predicateRows },
      })),
      {
        statement: SAVE_CHECKPOINT,
        parameters: {
          id: STATE_ID,
          lastAssertionId: last?.id ?? 0,
          lastAssertionKey: last?.assertionKey ?? null,
          projectorVersion: PROJECTOR_VERSION,
          ontologyVersion: ONTOLOGY_VERSION,
          now: deps.now().toISOString(),
        },
      },
    ]
    await deps.neo4j.run(statements)
  }

  /**
   * Whether the projection can continue from its checkpoint: same projector and ontology versions,
   * and the journal still holds, at the checkpoint id, the statement the projection stopped at.
   * A projection built from another database, or from a journal later restored to an earlier point,
   * must be rebuilt rather than continued.
   */
  const continuable = async (state: NonNullable<ProjectorState>) => {
    if (
      state.projectorVersion !== PROJECTOR_VERSION ||
      state.ontologyVersion !== ONTOLOGY_VERSION
    ) {
      return false
    }
    if (state.lastAssertionId === 0) return true
    const [atCheckpoint] = await deps.journal.changelogSince({
      afterId: state.lastAssertionId - 1,
      limit: 1,
    })
    return (
      atCheckpoint?.id === state.lastAssertionId &&
      atCheckpoint.assertionKey === state.lastAssertionKey
    )
  }

  /**
   * Projects every journal version after the checkpoint, batch by batch. Refuses to mix: a
   * projection that cannot continue from its checkpoint must be rebuilt first.
   */
  const catchUp = async (): Promise<
    | { status: 'up_to_date' | 'projected'; projected: number; lastAssertionId: number }
    | { status: 'rebuild_required'; projected: 0; lastAssertionId: number }
  > => {
    const state = await readState()
    if (state && !(await continuable(state))) {
      return { status: 'rebuild_required', projected: 0, lastAssertionId: state.lastAssertionId }
    }
    let afterId = state?.lastAssertionId ?? 0
    let projected = 0
    for (;;) {
      const rows = await deps.journal.changelogSince({ afterId, limit: batchSize })
      if (rows.length === 0) break
      await projectBatch(rows)
      projected += rows.length
      afterId = rows.at(-1)?.id ?? afterId
      if (rows.length < batchSize) break
    }
    return {
      status: projected === 0 ? 'up_to_date' : 'projected',
      projected,
      lastAssertionId: afterId,
    }
  }

  const readProjectedEdges = async () =>
    deps.neo4j.query<ProjectedEdgeRow>(
      `MATCH (s:FoEntity)-[r]->(o:FoEntity)
       RETURN r.assertionId AS assertionId, type(r) AS predicate,
              s.key AS subjectKey, o.key AS objectKey, r.status AS status,
              toString(r.validFrom) AS validFrom, toString(r.validTo) AS validTo,
              toString(r.recordedFrom) AS recordedFrom, toString(r.recordedTo) AS recordedTo,
              r.partition AS partition, toString(r.availableFrom) AS availableFrom,
              toString(r.availableTo) AS availableTo, r.measure AS measure`
    )

  const journalUpTo = async (lastAssertionId: number) => {
    const rows: JournalAssertionRow[] = []
    let afterId = 0
    for (;;) {
      const page = await deps.journal.changelogSince({ afterId, limit: 5_000 })
      const kept = page.filter(row => row.id <= lastAssertionId)
      rows.push(...kept)
      if (page.length < 5_000 || kept.length < page.length) break
      afterId = page.at(-1)?.id ?? afterId
    }
    return rows
  }

  /**
   * Compares the projection with the journal up to the checkpoint (same edges, same temporal
   * bounds) and records the result as a graph snapshot.
   */
  const verify = async (input: { buildMs?: number } = {}) => {
    const started = Date.now()
    const state = await readState()
    const lastAssertionId = state?.lastAssertionId ?? 0
    const journalRows = await journalUpTo(lastAssertionId)
    const expectedEdges = toEdgeVersions(journalRows, {
      episodeAvailableAt: await episodeClockOf(journalRows),
    })
    const expected = fingerprintOf(expectedEdges.map(expectedRowOf))
    const projectedEdges = await readProjectedEdges()
    const actual = fingerprintOf(projectedEdges)
    const [counts] = await deps.neo4j.query<{ nodes: number }>(
      'MATCH (n:FoEntity) RETURN count(n) AS nodes'
    )
    const ok = expected === actual && expectedEdges.length === projectedEdges.length
    const recordedAsOf = expectedEdges.reduce(
      (latest, edge) => (edge.recordedFrom > latest ? edge.recordedFrom : latest),
      new Date(0).toISOString()
    )
    const snapshot = {
      id: deps.newId(),
      engine: 'neo4j',
      recordedAsOf: new Date(recordedAsOf),
      ontologyVersion: ONTOLOGY_VERSION,
      projectorVersion: PROJECTOR_VERSION,
      nodeCount: counts?.nodes ?? 0,
      edgeCount: projectedEdges.length,
      fingerprint: actual,
      location: `neo4j:FoEntity@${lastAssertionId}`,
      status: ok ? ('ready' as const) : ('failed' as const),
      buildMs: input.buildMs ?? Date.now() - started,
      builtAt: deps.now(),
    }
    await deps.journal.recordSnapshot(snapshot)
    return {
      ok,
      lastAssertionId,
      expectedEdges: expectedEdges.length,
      projectedEdges: projectedEdges.length,
      nodeCount: snapshot.nodeCount,
      fingerprint: actual,
      snapshotId: snapshot.id,
    }
  }

  /** Deletes in bounded transactions, relationships first (the bake-off's memory finding). */
  const clear = async () => {
    for (const statement of [
      'MATCH (:FoEntity)-[r]->(:FoEntity) WITH r LIMIT 5000 DELETE r RETURN count(r) AS deleted',
      'MATCH (n:FoEntity) WITH n LIMIT 5000 DETACH DELETE n RETURN count(n) AS deleted',
    ]) {
      for (;;) {
        const [row] = await deps.neo4j.query<{ deleted: number }>(statement)
        if (!row || row.deleted === 0) break
      }
    }
    await deps.neo4j.run([
      {
        statement: 'MATCH (state:FoProjectorState {id: $id}) DELETE state',
        parameters: { id: STATE_ID },
      },
    ])
  }

  /** Rebuilds the projection from the journal alone, then verifies it. */
  const rebuild = async () => {
    const started = Date.now()
    await ensureSchema()
    await clear()
    const result = await catchUp()
    const verification = await verify({ buildMs: Date.now() - started })
    return { ...result, verification }
  }

  /** How far the projection is behind the journal. */
  const status = async () => {
    const [state, head] = await Promise.all([readState(), deps.journal.headAssertionId()])
    return {
      lastAssertionId: state?.lastAssertionId ?? 0,
      journalHeadId: head,
      lag: Math.max(0, head - (state?.lastAssertionId ?? 0)),
      projectorVersion: state?.projectorVersion ?? null,
      ontologyVersion: state?.ontologyVersion ?? null,
      rebuildRequired: state !== null && !(await continuable(state)),
    }
  }

  return { ensureSchema, catchUp, verify, rebuild, status, clear }
}

export type GraphProjector = ReturnType<typeof createGraphProjector>
