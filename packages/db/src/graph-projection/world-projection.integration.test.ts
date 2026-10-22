/**
 * Ontology `world-1` in a real Neo4j: the world, household and research partitions projected
 * from the journal, the public clock, look-through and event propagation answered in Cypher
 * exactly like the in-memory reference, and the look-ahead canary. Runs only when
 * TEST_DATABASE_URL (a fresh database is created per run) and TEST_NEO4J_URL /
 * TEST_NEO4J_PASSWORD (a disposable Neo4j whose `FoEntity` nodes may be cleared) are set.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { runMigrations } from '../migrate'
import { createGraphJournalRepository } from '../research/repository'
import { graphAssertion, graphEpisode } from '../schema/graph'
import {
  WORLD_FIXTURE_EPISODES,
  WORLD_FIXTURE_PROBES,
  worldFixtureRows,
} from './__fixtures__/world'
import { createMemoryGraphReader } from './memory-reader'
import { toEdgeVersions } from './model'
import { createNeo4jHttpClient } from './neo4j-http'
import { createGraphProjector, ONTOLOGY_VERSION } from './projector'
import { createGraphQueries } from './queries'

const baseUrl = process.env.TEST_DATABASE_URL
const neo4jUrl = process.env.TEST_NEO4J_URL
const neo4jPassword = process.env.TEST_NEO4J_PASSWORD
const run = `w${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_world_${run}`

describe.skipIf(!baseUrl || !neo4jUrl || !neo4jPassword)('world-1 projection into Neo4j', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  let journal: ReturnType<typeof createGraphJournalRepository>
  const neo4j = createNeo4jHttpClient({
    url: neo4jUrl ?? 'http://127.0.0.1:7474',
    username: 'neo4j',
    password: neo4jPassword ?? '',
  })
  const queries = createGraphQueries(neo4j)
  const projector = () =>
    createGraphProjector({
      neo4j,
      journal,
      now: () => new Date(),
      newId: () => `${run}-snapshot-${crypto.randomUUID()}`,
      batchSize: 4,
    })

  const reference = async () => {
    const rows = await journal.changelogSince({ afterId: 0, limit: 10_000 })
    const episodes = new Map(
      (await journal.episodesByIds(rows.map(row => row.episodeId))).map(episode => [
        episode.id,
        episode.availableAt,
      ])
    )
    return createMemoryGraphReader({
      edges: toEdgeVersions(rows, { episodeAvailableAt: id => episodes.get(id) }),
    })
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
    for (const episode of WORLD_FIXTURE_EPISODES) {
      await client.db.insert(graphEpisode).values({
        id: episode.id,
        sourceKind: 'curated',
        sourceRef: episode.id,
        title: episode.id,
        availableAt: new Date(episode.availableAt),
        firstSeenAt: new Date(episode.availableAt),
        independenceGroup: episode.independenceGroup,
        partition: episode.partition,
      })
    }
    // The fixture's recording instants are kept: the rows are the journal as it would have been.
    for (const row of worldFixtureRows()) {
      const { id: _id, ...values } = row
      await client.db.insert(graphAssertion).values({
        ...values,
        confidenceMethod: row.method === 'llm_extraction' ? null : row.confidenceMethod,
      })
    }
    await projector().rebuild()
  })

  afterAll(async () => {
    if (!client) return
    await projector().clear()
    await client.close()
    await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
    await admin.close()
  })

  it('rebuilds under ontology world-1 and verifies against the journal', async () => {
    const graph = projector()
    expect(await graph.status()).toMatchObject({
      lag: 0,
      ontologyVersion: ONTOLOGY_VERSION,
      rebuildRequired: false,
    })
    const verified = await graph.verify()
    expect(verified.ok).toBe(true)
    expect(ONTOLOGY_VERSION).toBe('world-1')
    // A drifted public clock is detected (it is part of the fingerprint).
    await neo4j.run([
      {
        statement:
          "MATCH (:FoEntity)-[r:TRANSITS]->(:FoEntity) SET r.availableFrom = datetime('2026-10-15T09:00:00Z')",
      },
    ])
    expect((await graph.verify()).ok).toBe(false)
    expect((await graph.rebuild()).verification.ok).toBe(true)
  })

  it('answers look-through and propagation in Cypher exactly like the reference', async () => {
    const memory = await reference()
    for (const knownAt of Object.values(WORLD_FIXTURE_PROBES)) {
      for (const clock of ['recorded', 'public'] as const) {
        for (const includeResearch of [false, true]) {
          const options = { knownAt, clock, includeResearch }
          for (const maxHops of [2, 3, 4]) {
            expect(await queries.lookThrough({ ...options, maxHops })).toEqual(
              await memory.lookThrough({ ...options, maxHops })
            )
            for (const eventKey of [
              'Event:event:apple',
              'Event:event:gold',
              'Event:event:hormuz',
            ]) {
              expect(await queries.eventPropagation({ ...options, maxHops, eventKey })).toEqual(
                await memory.eventPropagation({ ...options, maxHops, eventKey })
              )
            }
          }
          expect(await queries.reach({ ...options, key: 'Index:index:world', maxHops: 2 })).toEqual(
            await memory.reach({ ...options, key: 'Index:index:world', maxHops: 2 })
          )
        }
      }
      expect(await queries.householdExposure({ knownAt })).toEqual(
        await memory.householdExposure({ knownAt })
      )
    }
  })

  it('LOOK-AHEAD CANARY: Neo4j never answers at T with an edge recorded or public after T', async () => {
    const { early, late } = WORLD_FIXTURE_PROBES
    for (const clock of ['recorded', 'public'] as const) {
      for (const includeResearch of [false, true]) {
        const paths = await queries.lookThrough({
          knownAt: early,
          clock,
          includeResearch,
          maxHops: 4,
        })
        const reached = await queries.reach({
          key: 'Index:index:world',
          knownAt: early,
          clock,
          includeResearch,
          maxHops: 1,
        })
        for (const canary of ['CANARY_PUBLIC_LATER', 'CANARY_RECORDED_LATER']) {
          expect(paths.map(path => path.target.id)).not.toContain(canary)
          expect(reached.map(entity => entity.id)).not.toContain(canary)
        }
      }
    }
    const later = await queries.lookThrough({ knownAt: late, maxHops: 3 })
    expect(later.map(path => path.target.id)).toEqual(
      expect.arrayContaining(['CANARY_PUBLIC_LATER', 'CANARY_RECORDED_LATER'])
    )
    // The backfilled transit share: publicly known on 2026-10-05, recorded only on 2026-10-15.
    const hormuz = (clock: 'recorded' | 'public') =>
      queries.eventPropagation({
        eventKey: 'Event:event:hormuz',
        knownAt: early,
        clock,
        maxHops: 4,
      })
    expect(await hormuz('recorded')).toEqual([])
    expect((await hormuz('public'))[0]?.weight).toBeCloseTo(0.12, 12)
    // Research claims are flagged and excluded by default.
    const research = await queries.lookThrough({
      knownAt: early,
      includeResearch: true,
      maxHops: 3,
    })
    expect(
      research.find(path => path.target.id === 'TW')?.steps.map(step => step.partition)
    ).toEqual(['household', 'world', 'research'])
    expect(
      (await queries.lookThrough({ knownAt: early, maxHops: 3 })).map(path => path.target.id)
    ).not.toContain('TW')
  })
})
