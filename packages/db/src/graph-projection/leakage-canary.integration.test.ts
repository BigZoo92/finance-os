/**
 * LEAKAGE CANARY on the serving graph: the journal in PostgreSQL and its
 * Neo4j projection answer "as known at the cutoff" identically before and
 * after the journal learns of future news (a world episode published after
 * the cutoff and the claim it carries), a post-event edge, and later
 * revisions and retractions of statements known at the cutoff. The pure
 * version, with its leaky-reader mutant, is `leakage-canary.test.ts`.
 *
 * Runs only when TEST_DATABASE_URL (a fresh database is created per run) and
 * TEST_NEO4J_URL / TEST_NEO4J_PASSWORD (a disposable Neo4j whose `FoEntity`
 * nodes may be cleared) are set; skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { runMigrations } from '../migrate'
import { createGraphJournalRepository, type GraphAssertionInput } from '../research/repository'
import { createMemoryGraphReader } from './memory-reader'
import { toEdgeVersions } from './model'
import { createNeo4jHttpClient } from './neo4j-http'
import { createGraphProjector } from './projector'
import { createGraphQueries, type GraphQueries } from './queries'

const baseUrl = process.env.TEST_DATABASE_URL
const neo4jUrl = process.env.TEST_NEO4J_URL
const neo4jPassword = process.env.TEST_NEO4J_PASSWORD
const run = `k${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_graph_canary_${run}`

describe.skipIf(!baseUrl || !neo4jUrl || !neo4jPassword)(
  'LEAKAGE CANARY: graph reads on Neo4j and the PostgreSQL journal',
  () => {
    let admin: ReturnType<typeof createDbClient>
    let client: ReturnType<typeof createDbClient>
    let journal: ReturnType<typeof createGraphJournalRepository>
    const neo4j = createNeo4jHttpClient({
      url: neo4jUrl ?? 'http://127.0.0.1:7474',
      username: 'neo4j',
      password: neo4jPassword ?? '',
    })
    const queries = createGraphQueries(neo4j)
    let snapshots = 0
    const projector = () =>
      createGraphProjector({
        neo4j,
        journal,
        now: () => new Date(),
        newId: () => `${run}-snapshot-${(snapshots += 1)}`,
      })
    let start = new Date(0)
    let cutoff = new Date(0)

    const databaseNow = async () => {
      const [row] = await client.sql<{ now: string | Date }[]>`select clock_timestamp() as now`
      return new Date(row?.now ?? Date.now())
    }

    const episode = async (input: {
      id: string
      sourceKind: 'ledger' | 'news'
      partition: 'household' | 'world' | 'research'
      availableAt: Date
    }) =>
      journal.recordEpisode({
        id: input.id,
        sourceKind: input.sourceKind,
        sourceRef: input.id,
        title: input.id,
        availableAt: input.availableAt,
        firstSeenAt: await databaseNow(),
        independenceGroup: input.sourceKind,
        partition: input.partition,
      })

    const household = (
      input: Omit<GraphAssertionInput, 'episodeId' | 'partition' | 'method' | 'status'> &
        Partial<Pick<GraphAssertionInput, 'status' | 'method' | 'episodeId'>>
    ): GraphAssertionInput => ({
      partition: 'household',
      method: 'ledger',
      status: 'AUTHORITATIVE_FACT',
      episodeId: 'e1',
      ...input,
    })

    const known = [
      household({
        subjectType: 'Account',
        subjectId: 'pea',
        predicate: 'CUSTODIED_AT',
        objectType: 'Venue',
        objectId: 'broker',
      }),
      household({
        subjectType: 'Account',
        subjectId: 'cto',
        predicate: 'CUSTODIED_AT',
        objectType: 'Venue',
        objectId: 'exchange',
      }),
      household({
        subjectType: 'Venue',
        subjectId: 'exchange',
        predicate: 'HAS_AUTHORIZATION',
        objectType: 'RegulatoryStatus',
        objectId: 'authorized',
        status: 'VERIFIED_FACT',
        method: 'registry',
      }),
      household({
        subjectType: 'Account',
        subjectId: 'pea',
        predicate: 'HOLDS',
        objectType: 'Instrument',
        objectId: 'etf-world',
        properties: { quantity: '10' },
      }),
      household({
        subjectType: 'Instrument',
        subjectId: 'etf-world',
        predicate: 'HAS_ASSET_CLASS',
        objectType: 'AssetClass',
        objectId: 'equity',
        status: 'VERIFIED_FACT',
      }),
    ]

    /** Every "as known at" read the serving graph answers, plus the journal's own. */
    const readsAt = async (reader: GraphQueries, knownAt: Date) =>
      JSON.stringify({
        exposure: await reader.householdExposure({ knownAt }),
        reachExchange: await reader.reach({ key: 'Venue:exchange', knownAt, maxHops: 3 }),
        reachPea: await reader.reach({ key: 'Account:pea', knownAt, maxHops: 3 }),
        reachPublicWithResearch: await reader.reach({
          key: 'Venue:exchange',
          knownAt,
          maxHops: 3,
          clock: 'public',
          includeResearch: true,
        }),
        lookThrough: await reader.lookThrough({ knownAt, maxHops: 3 }),
        historyExchange: (await reader.entityHistory({ key: 'Venue:exchange', knownAt }))?.edges,
        historyPea: (await reader.entityHistory({ key: 'Account:pea', knownAt }))?.edges,
        changes: await reader.changesBetween({ from: start, to: knownAt, limit: 500 }),
      })
    const journalAt = async (knownAt: Date) =>
      JSON.stringify(await journal.assertionsAsOf({ knownAt }))
    const oracle = async () => {
      const rows = await journal.changelogSince({ afterId: 0, limit: 10_000 })
      // Public time comes from the source episodes, as the projector reads it.
      const episodes = new Map(
        (await journal.episodesByIds(rows.map(row => row.episodeId))).map(item => [
          item.id,
          item.availableAt,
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
      await createGraphProjector({
        neo4j,
        journal,
        now: () => new Date(),
        newId: () => `${run}-clear`,
      }).clear()

      start = await databaseNow()
      await Bun.sleep(5)
      await episode({
        id: 'e1',
        sourceKind: 'ledger',
        partition: 'household',
        availableAt: await databaseNow(),
      })
      for (const statement of known) await journal.assert(statement)
      await projector().catchUp()
      await Bun.sleep(5)
      cutoff = await databaseNow()
      await Bun.sleep(5)
    })

    afterAll(async () => {
      if (!client) return
      await client.close()
      await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
      await admin.close()
    })

    it('answers at the cutoff exactly as before the journal learnt what came after it', async () => {
      const neo4jBefore = await readsAt(queries, cutoff)
      const journalBefore = await journalAt(cutoff)
      expect(JSON.parse(neo4jBefore).exposure.accounts).toHaveLength(2)
      expect(neo4jBefore).toBe(await readsAt(await oracle(), cutoff))

      const later = new Date(cutoff.getTime() + 3_600_000)
      // future news: a world episode published after the cutoff and the claim it carries.
      await episode({ id: 'news-1', sourceKind: 'news', partition: 'research', availableAt: later })
      await journal.assert({
        subjectType: 'Venue',
        subjectId: 'exchange',
        predicate: 'HAS_AUTHORIZATION',
        objectType: 'RegulatoryStatus',
        objectId: 'struck_off',
        status: 'REPORTED_CLAIM',
        partition: 'research',
        method: 'llm_extraction',
        episodeId: 'news-1',
        availableAt: later,
        extractorVersion: 'canary',
      })
      // post-event graph edge, and later revisions of statements known at the cutoff.
      await episode({ id: 'e2', sourceKind: 'ledger', partition: 'household', availableAt: later })
      for (const statement of [
        household({
          subjectType: 'Account',
          subjectId: 'cto',
          predicate: 'HOLDS',
          objectType: 'Instrument',
          objectId: 'token-x',
          properties: { quantity: '5' },
          episodeId: 'e2',
        }),
        { ...(known[3] as GraphAssertionInput), properties: { quantity: '12' }, episodeId: 'e2' },
        { ...(known[4] as GraphAssertionInput), status: 'RETRACTED' as const, episodeId: 'e2' },
        {
          ...(known[2] as GraphAssertionInput),
          status: 'OUTDATED' as const,
          validTo: later.toISOString().slice(0, 10),
          episodeId: 'e2',
        },
      ]) {
        await journal.assert(statement)
      }
      await projector().catchUp()

      expect(await readsAt(queries, cutoff)).toBe(neo4jBefore)
      expect(await readsAt(await oracle(), cutoff)).toBe(neo4jBefore)
      expect(await journalAt(cutoff)).toBe(journalBefore)

      // Not vacuous: the same reads now see what was learnt.
      const now = await databaseNow()
      expect(await readsAt(queries, now)).not.toBe(neo4jBefore)
      expect(await readsAt(queries, now)).toBe(await readsAt(await oracle(), now))
      expect(await journalAt(now)).not.toBe(journalBefore)
    })
  }
)
