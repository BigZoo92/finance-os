/**
 * Projection of the assertion journal into a real Neo4j, checked against the in-memory reference.
 * Runs only when TEST_DATABASE_URL (PostgreSQL, a fresh database is created per run) and
 * TEST_NEO4J_URL / TEST_NEO4J_PASSWORD (a disposable Neo4j whose `FoEntity` nodes may be
 * cleared) are set; skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { runMigrations } from '../migrate'
import { createGraphJournalRepository, type GraphAssertionInput } from '../research/repository'
import { createMemoryGraphReader } from './memory-reader'
import {
  assembleExposure,
  changesBetween,
  edgesAsKnownAt,
  historyAsKnownAt,
  historyOf,
  reachOf,
  toEdgeVersions,
  utcDay,
} from './model'
import { createNeo4jHttpClient } from './neo4j-http'
import { createGraphProjector } from './projector'
import { createGraphQueries } from './queries'

const baseUrl = process.env.TEST_DATABASE_URL
const neo4jUrl = process.env.TEST_NEO4J_URL
const neo4jPassword = process.env.TEST_NEO4J_PASSWORD
const run = `g${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_graph_${run}`

describe.skipIf(!baseUrl || !neo4jUrl || !neo4jPassword)('graph projection into Neo4j', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  let journal: ReturnType<typeof createGraphJournalRepository>
  const neo4j = createNeo4jHttpClient({
    url: neo4jUrl ?? 'http://127.0.0.1:7474',
    username: 'neo4j',
    password: neo4jPassword ?? '',
  })
  const queries = createGraphQueries(neo4j)
  let ids = 0
  const projector = () =>
    createGraphProjector({
      neo4j,
      journal,
      now: () => new Date(),
      newId: () => `${run}-snapshot-${(ids += 1)}`,
      batchSize: 3,
    })
  const marks: Record<'t0' | 't1' | 't2' | 't3', Date> = {
    t0: new Date(0),
    t1: new Date(0),
    t2: new Date(0),
    t3: new Date(0),
  }

  const databaseNow = async () => {
    const [row] = await client.sql<{ now: string | Date }[]>`select clock_timestamp() as now`
    return new Date(row?.now ?? Date.now())
  }

  const fact = (
    episodeId: string,
    input: Omit<GraphAssertionInput, 'episodeId' | 'partition' | 'method' | 'status'> &
      Partial<Pick<GraphAssertionInput, 'status' | 'method'>>
  ): GraphAssertionInput => ({
    partition: 'household',
    method: 'ledger',
    status: 'AUTHORITATIVE_FACT',
    episodeId,
    ...input,
  })

  const episode = async (id: string) => {
    const now = await databaseNow()
    await journal.recordEpisode({
      id,
      sourceKind: 'ledger',
      sourceRef: `decision:${id}`,
      title: `Décision ${id}`,
      availableAt: now,
      firstSeenAt: now,
      independenceGroup: 'ledger',
      partition: 'household',
    })
  }

  const allEdges = async () => {
    const rows = await journal.changelogSince({ afterId: 0, limit: 10_000 })
    // Public time comes from the source episodes, as the projector reads it.
    const episodes = new Map(
      (await journal.episodesByIds(rows.map(row => row.episodeId))).map(item => [
        item.id,
        item.availableAt,
      ])
    )
    return toEdgeVersions(rows, { episodeAvailableAt: id => episodes.get(id) })
  }

  beforeAll(async () => {
    if (!baseUrl || !neo4jUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
    journal = createGraphJournalRepository(client.db)

    // Another graph sharing the Neo4j database must survive the projection's rebuilds.
    await neo4j.run([
      {
        statement:
          'MERGE (a:KnowledgeNode {id: $a}) MERGE (b:KnowledgeNode {id: $b}) MERGE (a)-[:MENTIONS]->(b)',
        parameters: { a: `${run}-k1`, b: `${run}-k2` },
      },
    ])
    await createGraphProjector({
      neo4j,
      journal,
      now: () => new Date(),
      newId: () => `${run}-clear`,
    }).clear()

    marks.t0 = await databaseNow()
    await Bun.sleep(5)

    // Round 1: two accounts, two venues (one not known to be authorised), two holdings.
    await episode('e1')
    for (const input of [
      {
        subjectType: 'Account',
        subjectId: 'pea',
        predicate: 'IS_WRAPPER',
        objectType: 'Wrapper',
        objectId: 'PEA',
        properties: { name: 'PEA principal' },
      },
      {
        subjectType: 'Account',
        subjectId: 'cto',
        predicate: 'IS_WRAPPER',
        objectType: 'Wrapper',
        objectId: 'CTO',
        properties: { name: 'Compte crypto' },
      },
      {
        subjectType: 'Account',
        subjectId: 'pea',
        predicate: 'CUSTODIED_AT',
        objectType: 'Venue',
        objectId: 'broker',
      },
      {
        subjectType: 'Account',
        subjectId: 'cto',
        predicate: 'CUSTODIED_AT',
        objectType: 'Venue',
        objectId: 'exchange',
      },
      {
        subjectType: 'Venue',
        subjectId: 'broker',
        predicate: 'HAS_AUTHORIZATION',
        objectType: 'RegulatoryStatus',
        objectId: 'authorized',
        properties: { name: 'Courtier A' },
        status: 'VERIFIED_FACT' as const,
        method: 'registry' as const,
      },
      {
        subjectType: 'Venue',
        subjectId: 'exchange',
        predicate: 'HAS_AUTHORIZATION',
        objectType: 'RegulatoryStatus',
        objectId: 'unknown',
        properties: { name: 'Plateforme C' },
        status: 'REPORTED_CLAIM' as const,
        method: 'registry' as const,
      },
      {
        subjectType: 'Account',
        subjectId: 'pea',
        predicate: 'HOLDS',
        objectType: 'Instrument',
        objectId: 'etf-world',
        properties: { quantity: '10' },
      },
      {
        subjectType: 'Account',
        subjectId: 'cto',
        predicate: 'HOLDS',
        objectType: 'Instrument',
        objectId: 'token-x',
        properties: { quantity: '5' },
      },
      {
        subjectType: 'Instrument',
        subjectId: 'etf-world',
        predicate: 'HAS_ASSET_CLASS',
        objectType: 'AssetClass',
        objectId: 'equity',
        properties: { name: 'ETF Monde' },
        status: 'VERIFIED_FACT' as const,
      },
      {
        subjectType: 'Instrument',
        subjectId: 'token-x',
        predicate: 'HAS_ASSET_CLASS',
        objectType: 'AssetClass',
        objectId: 'crypto',
        properties: { name: 'Jeton X' },
        status: 'HYPOTHESIS' as const,
      },
    ]) {
      await journal.assert(fact('e1', input))
    }
    marks.t1 = await databaseNow()
    await Bun.sleep(5)

    // Round 2: the ETF line grows, the token is sold, the exchange is struck off.
    await episode('e2')
    const day2 = utcDay(await databaseNow())
    for (const input of [
      {
        subjectType: 'Account',
        subjectId: 'pea',
        predicate: 'HOLDS',
        objectType: 'Instrument',
        objectId: 'etf-world',
        properties: { quantity: '12' },
      },
      {
        subjectType: 'Account',
        subjectId: 'cto',
        predicate: 'HOLDS',
        objectType: 'Instrument',
        objectId: 'token-x',
        properties: { quantity: '5' },
        validTo: day2,
        status: 'OUTDATED' as const,
      },
      {
        subjectType: 'Venue',
        subjectId: 'exchange',
        predicate: 'HAS_AUTHORIZATION',
        objectType: 'RegulatoryStatus',
        objectId: 'unknown',
        properties: { name: 'Plateforme C' },
        validTo: day2,
        status: 'OUTDATED' as const,
        method: 'registry' as const,
      },
      {
        subjectType: 'Venue',
        subjectId: 'exchange',
        predicate: 'HAS_AUTHORIZATION',
        objectType: 'RegulatoryStatus',
        objectId: 'struck_off',
        properties: { name: 'Plateforme C' },
        status: 'VERIFIED_FACT' as const,
        method: 'registry' as const,
      },
    ]) {
      await journal.assert(fact('e2', input))
    }
    marks.t2 = await databaseNow()
    await Bun.sleep(5)

    // Round 3: the token's class hypothesis is retracted, a new token is bought, and an insurance
    // account appears at an insurer the registers say nothing about.
    await episode('e3')
    for (const input of [
      {
        subjectType: 'Account',
        subjectId: 'av',
        predicate: 'CUSTODIED_AT',
        objectType: 'Venue',
        objectId: 'insurer',
      },
      {
        subjectType: 'Account',
        subjectId: 'av',
        predicate: 'HOLDS',
        objectType: 'Instrument',
        objectId: 'fund-z',
        properties: { quantity: '3' },
      },
      {
        subjectType: 'Instrument',
        subjectId: 'token-x',
        predicate: 'HAS_ASSET_CLASS',
        objectType: 'AssetClass',
        objectId: 'crypto',
        properties: { name: 'Jeton X' },
        status: 'RETRACTED' as const,
      },
      {
        subjectType: 'Account',
        subjectId: 'cto',
        predicate: 'HOLDS',
        objectType: 'Instrument',
        objectId: 'token-y',
        properties: { quantity: '1' },
      },
    ]) {
      await journal.assert(fact('e3', input))
    }
    marks.t3 = await databaseNow()
  })

  afterAll(async () => {
    if (!client) return
    await neo4j.run([
      {
        statement: 'MATCH (n:KnowledgeNode) WHERE n.id STARTS WITH $run DETACH DELETE n',
        parameters: { run },
      },
    ])
    await client.close()
    await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
    await admin.close()
  })

  it('projects the journal in atomic batches and reports no lag', async () => {
    const graph = projector()
    await graph.ensureSchema()
    const result = await graph.catchUp()
    const edges = await allEdges()
    expect(result).toMatchObject({ status: 'projected', projected: edges.length })
    expect(await graph.status()).toMatchObject({ lag: 0, rebuildRequired: false })
    expect((await graph.catchUp()).status).toBe('up_to_date')
  })

  it('answers the household exposure as known at each instant, exactly like the journal', async () => {
    const edges = await allEdges()
    for (const knownAt of [marks.t0, marks.t1, marks.t2, marks.t3]) {
      const expected = assembleExposure({ knownAt, edges: edgesAsKnownAt(edges, knownAt) })
      expect(await queries.householdExposure({ knownAt })).toEqual(expected)
    }
    const before = await queries.householdExposure({ knownAt: marks.t0 })
    expect(before.accounts).toEqual([])

    // What was known after round 1 never shows round 2 (no look-ahead).
    const first = await queries.householdExposure({ knownAt: marks.t1 })
    expect(first.accounts.find(account => account.id === 'pea')?.holdings[0]?.quantity).toBe('10')
    expect(first.venuesAtRisk).toEqual([
      {
        venueId: 'exchange',
        authorization: 'unknown',
        accountIds: ['cto'],
        instrumentIds: ['token-x'],
      },
    ])
    expect(first.unclassifiedInstrumentIds).toEqual(['token-x'])

    const second = await queries.householdExposure({ knownAt: marks.t2 })
    expect(second.accounts.find(account => account.id === 'pea')?.holdings[0]?.quantity).toBe('12')
    expect(second.venuesAtRisk).toEqual([
      { venueId: 'exchange', authorization: 'struck_off', accountIds: ['cto'], instrumentIds: [] },
    ])

    const third = await queries.householdExposure({ knownAt: marks.t3 })
    expect(third.venuesAtRisk[0]?.instrumentIds).toEqual(['token-y'])
    // A venue without any authorisation statement is unknown, never presumed authorised.
    expect(third.venuesAtRisk[1]).toEqual({
      venueId: 'insurer',
      authorization: 'unknown',
      accountIds: ['av'],
      instrumentIds: ['fund-z'],
    })
    // A retracted class leaves the instrument unclassified; new lines have no class yet.
    expect(third.unclassifiedInstrumentIds).toEqual(['fund-z', 'token-y'])
  })

  it('lists changes, entity history and reach like the journal', async () => {
    const edges = await allEdges()
    const changes = await queries.changesBetween({ from: marks.t1, to: marks.t2, limit: 100 })
    expect(changes).toEqual(changesBetween(edges, { from: marks.t1, to: marks.t2 }))
    expect(changes).toHaveLength(4)

    const history = await queries.entityHistory({ key: 'Venue:exchange' })
    expect(history?.entity).toMatchObject({ type: 'Venue', id: 'exchange', name: 'Plateforme C' })
    expect(history?.edges).toEqual(historyOf(edges, 'Venue:exchange'))
    // The in-memory reader (demo, oracle) names entities like the projector.
    expect(history).toEqual(
      await createMemoryGraphReader({ edges }).entityHistory({ key: 'Venue:exchange' })
    )
    expect(await queries.entities({ limit: 100 })).toEqual(
      await createMemoryGraphReader({ edges }).entities({ limit: 100 })
    )
    expect(await queries.entityHistory({ key: 'Venue:nowhere' })).toBeNull()
    // As known after round 1: the struck-off status and the closing version did not exist yet.
    const known = await queries.entityHistory({ key: 'Venue:exchange', knownAt: marks.t1 })
    // ...and the versions it shows carry no closing instant recorded after that instant.
    expect(known?.edges).toEqual(historyAsKnownAt(edges, 'Venue:exchange', marks.t1))
    expect(known?.edges.every(edge => edge.recordedTo === null)).toBe(true)
    expect(known?.edges.length).toBeLessThan(history?.edges.length ?? 0)

    for (const knownAt of [marks.t1, marks.t3]) {
      expect(await queries.reach({ key: 'Venue:exchange', knownAt, maxHops: 2 })).toEqual(
        reachOf(edgesAsKnownAt(edges, knownAt), 'Venue:exchange', 2)
      )
    }
    const reachedFirst = await queries.reach({
      key: 'Venue:exchange',
      knownAt: marks.t1,
      maxHops: 2,
    })
    expect(reachedFirst.map(entity => entity.key)).toContain('Instrument:token-x')
  })

  it('resumes after a crash without duplicates, and verifies like a rebuild', async () => {
    const graph = projector()
    // A crash after the first batch: the checkpoint is behind what the graph already holds.
    const [third] = await journal.changelogSince({ afterId: 2, limit: 1 })
    await neo4j.run([
      {
        statement:
          'MATCH (state:FoProjectorState) SET state.lastAssertionId = $id, state.lastAssertionKey = $key',
        parameters: { id: third?.id, key: third?.assertionKey },
      },
    ])
    await graph.catchUp()
    const [count] = await neo4j.query<{ edges: number }>(
      'MATCH (:FoEntity)-[r]->(:FoEntity) RETURN count(r) AS edges'
    )
    expect(count?.edges).toBe((await allEdges()).length)

    const verified = await graph.verify()
    expect(verified.ok).toBe(true)
    const rebuilt = await graph.rebuild()
    expect(rebuilt.verification.ok).toBe(true)
    expect(rebuilt.verification.fingerprint).toBe(verified.fingerprint)
    const snapshots = await client.sql<{ status: string }[]>`
      select status from graph_snapshot order by built_at`
    expect(snapshots.map(row => row.status)).toEqual(['ready', 'ready'])

    // The other graph sharing the database is untouched.
    const [other] = await neo4j.query<{ nodes: number }>(
      'MATCH (n:KnowledgeNode) WHERE n.id STARTS WITH $run RETURN count(n) AS nodes',
      { run }
    )
    expect(other?.nodes).toBe(2)
  })

  it('never continues a projection built from another journal', async () => {
    const graph = projector()
    await neo4j.run([
      {
        statement:
          "MATCH (state:FoProjectorState) SET state.lastAssertionKey = 'from-another-database'",
      },
    ])
    expect((await graph.status()).rebuildRequired).toBe(true)
    expect((await graph.catchUp()).status).toBe('rebuild_required')
    await neo4j.run([
      { statement: 'MATCH (state:FoProjectorState) SET state.lastAssertionId = 100000' },
    ])
    expect((await graph.status()).rebuildRequired).toBe(true)
    expect((await graph.rebuild()).verification.ok).toBe(true)
    expect((await graph.status()).rebuildRequired).toBe(false)
  })

  it('detects a projection that drifted from the journal and one built by another version', async () => {
    const graph = projector()
    await neo4j.run([
      {
        statement:
          "MATCH (:FoEntity)-[r:HOLDS]->(:FoEntity) WITH r LIMIT 1 SET r.status = 'RETRACTED'",
      },
    ])
    expect((await graph.verify()).ok).toBe(false)
    await neo4j.run([
      { statement: "MATCH (state:FoProjectorState) SET state.projectorVersion = '0'" },
    ])
    expect((await graph.catchUp()).status).toBe('rebuild_required')
    expect((await graph.status()).rebuildRequired).toBe(true)
    expect((await graph.rebuild()).verification.ok).toBe(true)
    expect((await graph.status()).rebuildRequired).toBe(false)
  })
})
