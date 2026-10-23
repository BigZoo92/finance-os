/**
 * The knowledge pipeline against a real PostgreSQL (TEST_DATABASE_URL), in a
 * database created for this run: idempotent world seed, news captured as raw
 * episodes, model tiers not configured, then model claims (fake client) that
 * are resolved, quarantined, promoted by corroboration, retracted by an
 * authoritative source, and cascaded over dependencies, with history kept.
 * Skipped without TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import {
  createModelRouter,
  DETERMINISTIC_EXTRACTORS,
  type StructuredClient,
} from '@finance-os/ai/extraction'
import { createDbClient } from '@finance-os/db'
import {
  createGraphProjector,
  createGraphQueries,
  createNeo4jHttpClient,
} from '@finance-os/db/graph-projection'
import { createKnowledgeRepository } from '@finance-os/db/knowledge'
import { sha256Hex } from '@finance-os/db/ledger'
import { runMigrations } from '@finance-os/db/migrate'
import { createGraphJournalRepository } from '@finance-os/db/research'
import { newsArticle } from '@finance-os/db/schema'
import { captureNewsEpisodes, filingContent } from './capture'
import { extractFilingEvents, extractNewsClaims } from './extract'
import {
  createExtractionCacheStore,
  createPipelineRouter,
  runKnowledgePipelineOnce,
} from './pipeline'
import { PROMOTION_RULE, runPromotion } from './promotion'

const baseUrl = process.env.TEST_DATABASE_URL
// Optional: a disposable Neo4j whose `FoEntity` nodes may be cleared.
const neo4jUrl = process.env.TEST_NEO4J_URL
const neo4jPassword = process.env.TEST_NEO4J_PASSWORD
const run = `k${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_knowledge_${run}`
const NOW = new Date()

const usage = {
  provider: 'mock' as const,
  model: 'fake',
  feature: 'test',
  endpointType: 'fake',
  status: 'completed' as const,
  inputTokens: 300,
  outputTokens: 80,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  batch: false,
  latencyMs: 7,
  requestId: null,
  responseId: null,
  pricingVersion: 'test',
  estimatedCostUsd: 0.0012,
  estimatedCostEur: 0.0011,
  usdToEurRate: 0.92,
  rawUsage: null,
}

/** A fake model that quotes the document: supply relations, and a domicile claim when stated. */
const fakeModel: StructuredClient = {
  runStructured: async <T>(request: { userPrompt: string; schemaName: string }) => {
    const text = request.userPrompt
    const supplier = text.includes('Taiwan Widget Corp supplies Apple Inc.')
      ? 'Taiwan Widget Corp'
      : text.includes('Nordic Gears AB supplies Apple Inc.')
        ? 'Nordic Gears AB'
        : null
    const relations = supplier
      ? [
          {
            subject: { type: 'LegalEntity', name: supplier, identifiers: [] },
            predicate: 'SUPPLIES',
            object: {
              type: 'LegalEntity',
              name: 'Apple Inc.',
              identifiers: [{ scheme: 'CIK', value: '0000320193' }],
            },
            value: null,
            evidence: { quote: `${supplier} supplies Apple Inc.`, start: 0, end: 0 },
          },
        ]
      : []
    const claims = text.includes('Apple Inc. is domiciled in France')
      ? [
          {
            subject: {
              type: 'LegalEntity',
              name: 'Apple Inc.',
              identifiers: [{ scheme: 'CIK', value: '0000320193' }],
            },
            predicate: 'DOMICILED_IN',
            object: { type: 'Country', name: 'France', identifiers: [] },
            value: null,
            evidence: { quote: 'Apple Inc. is domiciled in France', start: 0, end: 0 },
          },
        ]
      : []
    const output =
      request.schemaName === 'extract_supply_chain'
        ? { relations }
        : request.schemaName === 'extract_claims'
          ? { claims }
          : { changes: [] }
    return { output: output as T, usage }
  },
}

describe.skipIf(!baseUrl)('knowledge pipeline against PostgreSQL', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  const logs: Array<Record<string, unknown>> = []
  const log = (event: { level: string; msg: string; [key: string]: unknown }) => {
    logs.push(event)
  }

  const insertNews = async (
    id: string,
    sourceDomain: string,
    title: string,
    summary: string | null = null
  ) => {
    await client.db.insert(newsArticle).values({
      provider: 'test',
      providerArticleId: `${run}-${id}`,
      dedupeKey: `${run}-${id}`,
      title,
      summary,
      url: `https://${sourceDomain}/${id}`,
      sourceName: sourceDomain,
      sourceDomain,
      topic: 'markets',
      publishedAt: new Date(NOW.getTime() - 3_600_000),
      ingestedAt: NOW,
    })
  }

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
    await insertNews(
      'a',
      'wire-one.example',
      'Taiwan Widget Corp supplies Apple Inc. with displays, a supplier said.'
    )
    await insertNews(
      'b',
      'paper-two.example',
      'Report: Taiwan Widget Corp supplies Apple Inc. for its new phone.'
    )
    await insertNews('c', 'blog-three.example', 'A blog claims Apple Inc. is domiciled in France.')
  })

  afterAll(async () => {
    if (!client) return
    await client.close()
    await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
    await admin.close()
  })

  const config = {
    http: null,
    secUserAgent: null,
    rawStore: null,
    secLookbackDays: 30,
    newsLookbackHours: 48,
    newsLimit: 100,
  }

  it('seeds the world once, captures news, and writes no claim without a model', async () => {
    const router = createPipelineRouter({
      db: client.db,
      tiers: {},
      budget: { dailyUsd: 1, monthlyUsd: 20 },
      now: () => NOW,
    })
    const first = await runKnowledgePipelineOnce({
      db: client.db,
      router,
      config,
      now: () => NOW,
      log,
    })
    expect(first.seed?.statementsCreated).toBe(first.seed?.statements)
    expect(first.seed?.statements).toBeGreaterThan(150)
    expect(first.sec).toEqual({ skipped: 'SEC_EDGAR_USER_AGENT missing' })
    expect(first.news).toEqual({ episodes: 3, newEpisodes: 3 })
    expect(first.claims).toMatchObject({ calls: 9, notConfigured: 9, claimsWritten: 0 })
    expect(first.promotion).toMatchObject({ researchClaims: 0, promoted: 0 })
    const again = await runKnowledgePipelineOnce({
      db: client.db,
      router,
      config,
      now: () => NOW,
      log,
    })
    expect(again.seed).toMatchObject({
      statementsCreated: 0,
      episodesCreated: 0,
      entitiesCreated: 0,
    })
    expect(again.news).toEqual({ episodes: 3, newEpisodes: 0 })
    const [research] = await client.sql<{ count: number }[]>`
      select count(*)::int as count from graph_assertion where partition = 'research'`
    expect(research?.count).toBe(0)
    // The seed is world-only and dated by its sources.
    const [dated] = await client.sql<{ early: Date }[]>`
      select min(e.available_at) as early from graph_assertion a join graph_episode e on e.id = a.episode_id`
    expect(new Date(dated?.early ?? 0).toISOString()).toBe('2017-08-12T03:59:59.000Z')
  })

  it('quarantines claims, promotes corroborated ones only with a measured extractor, retracts and cascades', async () => {
    const knowledge = createKnowledgeRepository(client.db)
    const journal = createGraphJournalRepository(client.db)
    const router = createModelRouter({
      cache: createExtractionCacheStore(knowledge),
      tiers: {
        cheap: { provider: 'mock', model: 'fake', client: fakeModel },
        medium: { provider: 'mock', model: 'fake', client: fakeModel },
      },
    })
    const captured = await captureNewsEpisodes({
      knowledge,
      ledger: { recordRawArtifact: async () => ({ created: false }) },
      now: () => NOW,
      db: client.db,
      lookbackHours: 48,
      limit: 100,
    })
    const counters = await extractNewsClaims(
      { router, knowledge, journal, requestId: `req-${run}`, tasks: ['claims', 'supply_chain'] },
      captured.news
    )
    expect(counters).toMatchObject({ ok: 6, claimsWritten: 3, quarantined: 0 })
    const research = await knowledge.liveStatements({ partition: 'research' })
    const supplies = research.filter(item => item.predicate === 'SUPPLIES')
    // Two publishers, two claims of the same triple: distinct keys, distinct independence groups.
    expect(new Set(supplies.map(item => item.assertionKey)).size).toBe(2)
    expect(supplies.map(item => item.independenceGroup).sort()).toEqual([
      'news:paper-two.example',
      'news:wire-one.example',
    ])
    // The cache answers a second extraction of the same documents.
    await extractNewsClaims(
      { router, knowledge, journal, requestId: `req-${run}`, tasks: ['supply_chain'] },
      captured.news
    )
    const calls = await client.sql<
      { cache_hit: boolean }[]
    >`select cache_hit from extraction_call where task = 'supply_chain'`
    expect(calls.filter(call => call.cache_hit)).toHaveLength(3)

    // A thesis rests on the domicile claim.
    const domicile = research.find(item => item.predicate === 'DOMICILED_IN')
    expect(domicile?.objectId).toBe('country:FR')
    await knowledge.recordDependencies([
      {
        dependentKind: 'thesis',
        dependentId: `${run}:thesis`,
        assertionKey: domicile?.assertionKey ?? '',
      },
    ])

    // No measured precision on the predicate: nothing leaves quarantine; the domicile is overruled.
    const unmeasured = await runPromotion({ knowledge, journal, now: () => NOW, qualities: [] })
    expect(unmeasured).toMatchObject({
      researchClaims: 3,
      promoted: 0,
      retracted: 1,
      contradictionsOpened: 1,
    })
    expect(Object.keys(unmeasured.keptReasons)).toEqual([
      'précision de l’extracteur non mesurée sur ce prédicat',
    ])
    const [retracted] = await knowledge.liveStatements({
      assertionKeys: [domicile?.assertionKey ?? ''],
    })
    expect(retracted).toMatchObject({ status: 'RETRACTED', partition: 'research', version: 2 })
    expect(await knowledge.invalidationsOf('thesis', `${run}:thesis`)).toHaveLength(1)

    // Measured on a gold set: the earliest corroborated claim is promoted, as a new version.
    const quality = {
      extractorVersion: 'supply-chain-llm-v1',
      predicate: 'SUPPLIES',
      precision: 0.95,
      sampleSize: 40,
    }
    const promoted = await runPromotion({
      knowledge,
      journal,
      now: () => NOW,
      qualities: [quality],
    })
    expect(promoted).toMatchObject({ promoted: 1, retracted: 0, contradictionsResolved: 1 })
    const live = await knowledge.liveStatements({
      assertionKeys: supplies.map(item => item.assertionKey),
    })
    const world = live.find(item => item.partition === 'world')
    expect(world).toMatchObject({
      status: 'VERIFIED_FACT',
      confidenceMethod: PROMOTION_RULE,
      version: 2,
    })
    expect(live.filter(item => item.partition === 'research')).toHaveLength(1)
    const history = await client.sql<{ version: number; partition: string }[]>`
      select version, partition from graph_assertion where assertion_key = ${world?.assertionKey ?? ''} order by version`
    expect([...history]).toEqual([
      { version: 1, partition: 'research' },
      { version: 2, partition: 'world' },
    ])
    // Idempotent: a second run promotes nothing more.
    expect(
      (await runPromotion({ knowledge, journal, now: () => NOW, qualities: [quality] })).promoted
    ).toBe(0)

    // The corroborating claim is retracted: the promoted statement is flagged, never edited.
    const corroborator = live.find(item => item.partition === 'research')
    await journal.assert({
      subjectType: corroborator?.subjectType ?? '',
      subjectId: corroborator?.subjectId ?? '',
      predicate: 'SUPPLIES',
      objectType: corroborator?.objectType ?? '',
      objectId: corroborator?.objectId ?? null,
      properties: corroborator?.properties ?? null,
      status: 'RETRACTED',
      partition: 'research',
      episodeId: corroborator?.episodeId ?? '',
      method: 'llm_extraction',
      extractorVersion: 'supply-chain-llm-v1',
    })
    const cascaded = await runPromotion({
      knowledge,
      journal,
      now: () => NOW,
      qualities: [quality],
    })
    expect(cascaded.invalidations).toBe(1)
    const flagged = await knowledge.invalidationsOf('assertion', world?.assertionKey ?? '')
    expect(flagged[0]).toMatchObject({
      causeAssertionKey: corroborator?.assertionKey,
      causeVersion: 2,
    })
    const [stillWorld] = await knowledge.liveStatements({
      assertionKeys: [world?.assertionKey ?? ''],
    })
    expect(stillWorld).toMatchObject({ partition: 'world', status: 'VERIFIED_FACT', version: 2 })
  })

  it('never promotes a syndicated wire story carried by two domains (synthetic items)', async () => {
    const knowledge = createKnowledgeRepository(client.db)
    const journal = createGraphJournalRepository(client.db)
    const router = createModelRouter({
      cache: createExtractionCacheStore(knowledge),
      tiers: { medium: { provider: 'mock', model: 'fake', client: fakeModel } },
    })
    const wire =
      'STOCKHOLM, Oct 21 (Reuters) - Nordic Gears AB supplies Apple Inc. with hinges for its folding phone, two people familiar with the contract told Reuters. Reporting by Jane Doe; Editing by John Roe'
    await insertNews('d', 'reuters.com', 'Nordic Gears wins Apple hinge order - sources', wire)
    await insertNews('e', 'usnews.com', 'Nordic Gears wins Apple hinge order - sources', wire)
    const captured = await captureNewsEpisodes({
      knowledge,
      ledger: { recordRawArtifact: async () => ({ created: false }) },
      now: () => NOW,
      db: client.db,
      lookbackHours: 48,
      limit: 100,
    })
    const fresh = captured.news.filter(item => item.created)
    expect(fresh).toHaveLength(2)
    const episodes = await client.sql<{ independence_group: string; independence: unknown }[]>`
      select independence_group, independence from graph_episode
      where id in ${client.sql(fresh.map(item => item.episodeId))}`
    // Two domains, one origin: the dateline names the wire.
    expect(episodes.map(row => row.independence_group)).toEqual(['news:reuters', 'news:reuters'])
    expect(episodes.every(row => row.independence !== null)).toBe(true)
    await extractNewsClaims(
      { router, knowledge, journal, requestId: `req-${run}`, tasks: ['supply_chain'] },
      fresh
    )
    const nordic = (await knowledge.liveStatements({ partition: 'research' })).filter(
      item => item.predicate === 'SUPPLIES' && item.properties?.subjectMention === 'Nordic Gears AB'
    )
    expect(nordic).toHaveLength(2)
    const summary = await runPromotion({
      knowledge,
      journal,
      now: () => NOW,
      qualities: [
        {
          extractorVersion: 'supply-chain-llm-v1',
          predicate: 'SUPPLIES',
          precision: 0.95,
          sampleSize: 40,
        },
      ],
    })
    expect(summary.promoted).toBe(0)
    expect(
      summary.keptReasons['1 source(s) indépendante(s), 2 requises (reprises fusionnées)']
    ).toBe(2)
    const after = await knowledge.liveStatements({
      assertionKeys: nordic.map(item => item.assertionKey),
    })
    expect(after.every(item => item.partition === 'research')).toBe(true)
  })

  it('restates a re-captured filing whose public time was corrected, keeping history', async () => {
    const knowledge = createKnowledgeRepository(client.db)
    const journal = createGraphJournalRepository(client.db)
    const router = createModelRouter({
      cache: createExtractionCacheStore(knowledge),
      deterministic: DETERMINISTIC_EXTRACTORS,
    })
    // The record of a real 10-Q (Broadcom, dated 2026-09-10) as first read 4 h early, then corrected.
    const record = (availableAt: string) => ({
      source: 'sec_edgar' as const,
      cik: '0001730168',
      accessionNumber: `0001730168-26-${run}`,
      form: '10-Q',
      filingDate: '2026-09-10',
      reportDate: '2026-08-02',
      primaryDocument: 'avgo-20260802.htm',
      items: '',
      isXbrl: true,
      availableAt,
      recordedAt: NOW.toISOString(),
    })
    const capture = async (availableAt: string) => {
      const filing = record(availableAt)
      const sha256 = sha256Hex(filingContent(filing))
      const episode = await knowledge.captureEpisode({
        sourceKind: 'document',
        sourceRef: `sec:${filing.cik}:${filing.accessionNumber}`,
        title: `10-Q ${run}`,
        availableAt: new Date(availableAt),
        firstSeenAt: NOW,
        rawArtifactSha256: sha256,
        independenceGroup: `sec:${filing.cik}`,
        partition: 'world',
      })
      return {
        episodeId: episode.id,
        created: episode.created,
        sha256,
        registrantName: 'Broadcom Inc.',
        filing,
      }
    }
    const deps = { router, knowledge, journal, requestId: `req-${run}` }
    const early = await capture('2026-09-09T17:56:42.000Z')
    expect((await extractFilingEvents(deps, [early])).created).toBe(1)
    const corrected = await capture('2026-09-09T21:56:42.000Z')
    expect(corrected.episodeId).not.toBe(early.episodeId)
    expect((await extractFilingEvents(deps, [corrected])).created).toBe(1)
    // Idempotent once corrected.
    expect((await extractFilingEvents(deps, [corrected])).created).toBe(0)
    const versions = await client.sql<
      { version: number; episode_id: string; available_at: string | Date | null }[]
    >`select version, episode_id, available_at from graph_assertion
      where subject_id = ${`event:sec:0001730168-26-${run}`} order by version`
    expect(
      versions.map(row => [
        row.version,
        row.episode_id,
        row.available_at === null ? null : new Date(row.available_at).toISOString(),
      ])
    ).toEqual([
      [1, early.episodeId, null],
      [2, corrected.episodeId, '2026-09-09T21:56:42.000Z'],
    ])
  })

  it.skipIf(!neo4jUrl || !neo4jPassword)(
    'projects the seeded world with the household into Neo4j and looks through holdings',
    async () => {
      const journal = createGraphJournalRepository(client.db)
      const knowledge = createKnowledgeRepository(client.db)
      const episode = await knowledge.captureEpisode({
        sourceKind: 'ledger',
        sourceRef: `${run}:household`,
        title: 'household',
        availableAt: new Date(NOW.getTime() - 60_000),
        firstSeenAt: new Date(NOW.getTime() - 60_000),
        independenceGroup: 'ledger',
        partition: 'household',
      })
      for (const instrument of ['isin:DE000A0S9GB0', 'isin:LU1681043599']) {
        await journal.assert({
          subjectType: 'Account',
          subjectId: 'cto',
          predicate: 'HOLDS',
          objectType: 'Instrument',
          objectId: instrument,
          properties: { quantity: '1' },
          status: 'AUTHORITATIVE_FACT',
          partition: 'household',
          episodeId: episode.id,
          method: 'ledger',
        })
      }
      const neo4j = createNeo4jHttpClient({
        url: neo4jUrl ?? '',
        username: 'neo4j',
        password: neo4jPassword ?? '',
      })
      const projector = createGraphProjector({
        neo4j,
        journal,
        now: () => new Date(),
        newId: () => crypto.randomUUID(),
      })
      try {
        const rebuilt = await projector.rebuild()
        expect(rebuilt.verification.ok).toBe(true)
        const knownAt = new Date()
        const paths = await createGraphQueries(neo4j).lookThrough({ knownAt, maxHops: 4 })
        // The gold ETC is fully exposed to gold; the MSCI World tracker reaches no weighted target:
        // no licence-clean index weights are seeded.
        expect(paths.map(path => [path.instrumentId, path.target.id, path.weight])).toEqual([
          ['isin:DE000A0S9GB0', 'commodity:gold', 1],
        ])
        const reached = await createGraphQueries(neo4j).reach({
          key: 'Instrument:isin:LU1681043599',
          knownAt,
          maxHops: 1,
        })
        expect(reached.map(entity => entity.key)).toEqual(
          expect.arrayContaining(['Index:index:msci-world', 'Country:country:LU', 'Account:cto'])
        )
      } finally {
        await projector.clear()
      }
    }
  )
})
