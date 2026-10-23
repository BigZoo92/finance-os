/**
 * World knowledge graph persistence against a real PostgreSQL. Runs only
 * when TEST_DATABASE_URL points at a disposable database. Append-only, so
 * every run uses unique identifiers.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { runMigrations } from '../migrate'
import { createGraphJournalRepository } from '../research/repository'
import {
  createKnowledgeRepository,
  episodeIdOf,
  extractionCacheKey,
  type KnowledgeRepository,
} from './repository'

const databaseUrl = process.env.TEST_DATABASE_URL
const run = `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`

describe.skipIf(!databaseUrl)('knowledge repository against PostgreSQL', () => {
  let client: ReturnType<typeof createDbClient>
  let knowledge: KnowledgeRepository
  let journal: ReturnType<typeof createGraphJournalRepository>

  beforeAll(async () => {
    if (!databaseUrl) return
    await runMigrations({ databaseUrl })
    client = createDbClient(databaseUrl)
    knowledge = createKnowledgeRepository(client.db)
    journal = createGraphJournalRepository(client.db)
  })

  afterAll(async () => {
    await client?.close()
  })

  const capture = (ref: string, group: string, partition: 'world' | 'research') =>
    knowledge.captureEpisode({
      sourceKind: 'news',
      sourceRef: `${run}:${ref}`,
      title: ref,
      availableAt: new Date('2026-10-01T08:00:00Z'),
      firstSeenAt: new Date('2026-10-01T09:00:00Z'),
      rawArtifactSha256: null,
      independenceGroup: group,
      partition,
    })

  it('captures an episode once, content-addressed', async () => {
    const first = await capture('a', 'news:a', 'research')
    const again = await capture('a', 'news:a', 'research')
    expect(first).toEqual({
      id: episodeIdOf({ sourceKind: 'news', sourceRef: `${run}:a`, rawArtifactSha256: null }),
      created: true,
    })
    expect(again.created).toBe(false)
  })

  it('stores the independence fingerprint of an episode, which stays as first captured', async () => {
    const fingerprint = { version: 'independence-v1', kind: 'news', keys: ['publisher:fp'] }
    const input = {
      sourceKind: 'news' as const,
      sourceRef: `${run}:fp`,
      title: 'fp',
      availableAt: new Date('2026-10-01T08:00:00Z'),
      firstSeenAt: new Date('2026-10-01T09:00:00Z'),
      rawArtifactSha256: null,
      independenceGroup: 'news:fp',
      independence: fingerprint,
      partition: 'research' as const,
    }
    const episode = await knowledge.captureEpisode(input)
    // Same content, same episode: a later fingerprint never replaces the first (append-only).
    await knowledge.captureEpisode({ ...input, independence: { ...fingerprint, keys: ['x'] } })
    const [row] = await client.sql<{ independence: unknown }[]>`
      select independence from graph_episode where id = ${episode.id}`
    expect(row?.independence).toEqual(fingerprint)
    await journal.assert({
      subjectType: 'LegalEntity',
      subjectId: `test:${run}:fp`,
      predicate: 'DOMICILED_IN',
      objectType: 'Country',
      objectId: 'country:FR',
      status: 'REPORTED_CLAIM',
      partition: 'research',
      episodeId: episode.id,
      method: 'llm_extraction',
      extractorVersion: 'x1',
    })
    const [live] = await knowledge.liveStatements({
      subjects: [{ type: 'LegalEntity', id: `test:${run}:fp` }],
    })
    expect(live).toMatchObject({ sourceKind: 'news', independence: fingerprint })
    // An episode captured without a fingerprint reads back as unassessed (null).
    const legacy = await capture('legacy', 'news:legacy', 'research')
    const [legacyRow] = await client.sql<{ independence: unknown }[]>`
      select independence from graph_episode where id = ${legacy.id}`
    expect(legacyRow?.independence ?? null).toBeNull()
  })

  it('stores entities with aliases for resolution', async () => {
    await knowledge.upsertEntities([
      { id: `test:${run}:acme`, type: 'LegalEntity', name: 'Acme SA', source: 'test' },
    ])
    await knowledge.addAliases([
      {
        entityId: `test:${run}:acme`,
        scheme: 'LEI',
        value: `LEI${run}`.toUpperCase(),
        source: 'test',
      },
      { entityId: `test:${run}:acme`, scheme: 'NAME', value: 'Acme Holding', source: 'test' },
    ])
    // Adding the same aliases again records nothing (their null `valid_from` is not a key).
    const again = await knowledge.addAliases([
      {
        entityId: `test:${run}:acme`,
        scheme: 'LEI',
        value: `LEI${run}`.toUpperCase(),
        source: 'test',
      },
      { entityId: `test:${run}:acme`, scheme: 'NAME', value: 'Acme Holding', source: 'test' },
      { entityId: `test:${run}:acme`, scheme: 'NAME', value: 'Acme Holding', source: 'test' },
    ])
    expect(again.created).toBe(0)
    const [count] = await client.sql<{ count: number }[]>`
      select count(*)::int as count from kg_entity_alias where entity_id = ${`test:${run}:acme`}`
    expect(count?.count).toBe(2)
    const entities = await knowledge.entitiesForResolution('LegalEntity')
    const acme = entities.find(entity => entity.id === `test:${run}:acme`)
    expect(acme?.names).toEqual(['Acme SA', 'Acme Holding'])
    expect(acme?.identifiers).toEqual([{ scheme: 'LEI', value: `LEI${run}`.toUpperCase() }])
  })

  it('keeps LLM claims in quarantine at the database level unless promoted', async () => {
    const episode = await capture('b', 'news:b', 'research')
    const evidenceId = await knowledge.recordEvidence({
      episodeId: episode.id,
      locator: 'p1',
      quote: 'Acme est domiciliée en France.',
    })
    const claim = {
      subjectType: 'LegalEntity',
      subjectId: `test:${run}:acme`,
      predicate: 'DOMICILED_IN',
      objectType: 'Country',
      objectId: 'FR',
      status: 'REPORTED_CLAIM' as const,
      episodeId: episode.id,
      method: 'llm_extraction' as const,
      extractorVersion: 'x1',
      evidenceId,
    }
    await journal.assert({ ...claim, partition: 'research' })
    let refused = 'none'
    try {
      await journal.assert({ ...claim, partition: 'world', status: 'VERIFIED_FACT' })
    } catch (error) {
      refused = String(
        (error as { cause?: { code?: string }; code?: string }).cause?.code ??
          (error as { code?: string }).code
      )
    }
    expect(refused).toBe('23514')
    const promoted = await journal.assert({
      ...claim,
      partition: 'world',
      status: 'VERIFIED_FACT',
      confidenceMethod: 'promotion:corroboration-v1',
    })
    expect(promoted.version).toBe(2)
    const [live] = await knowledge.liveStatements({
      subjects: [{ type: 'LegalEntity', id: `test:${run}:acme` }],
    })
    expect(live).toMatchObject({
      version: 2,
      partition: 'world',
      status: 'VERIFIED_FACT',
      independenceGroup: 'news:b',
    })
    const bitemporal = await client.sql<{ version: number; known_to: Date | null }[]>`
      select version, known_to from graph_assertion_bitemporal where assertion_key = ${live?.assertionKey ?? ''} order by version
    `
    expect(bitemporal[0]?.known_to).not.toBeNull()
    expect(bitemporal[1]?.known_to).toBeNull()
  })

  it('records contradiction state changes and dependency invalidations once', async () => {
    const contradiction = {
      leftKey: `${run}:l`,
      rightKey: `${run}:r`,
      subject: 's',
      predicate: 'DOMICILED_IN',
      rule: 'functional_conflict' as const,
      detail: 'FR ≠ DE',
    }
    expect(
      (await knowledge.recordContradictions([{ ...contradiction, state: 'open' }], new Date()))
        .recorded
    ).toBe(1)
    expect(
      (await knowledge.recordContradictions([{ ...contradiction, state: 'open' }], new Date()))
        .recorded
    ).toBe(0)
    expect((await knowledge.openContradictions()).some(row => row.leftKey === `${run}:l`)).toBe(
      true
    )
    await knowledge.recordContradictions(
      [{ ...contradiction, state: 'resolved', resolution: 'registre GLEIF' }],
      new Date()
    )
    expect((await knowledge.openContradictions()).some(row => row.leftKey === `${run}:l`)).toBe(
      false
    )

    await knowledge.recordDependencies([
      { dependentKind: 'thesis', dependentId: `${run}:th`, assertionKey: `${run}:l` },
    ])
    const invalidation = {
      dependentKind: 'thesis' as const,
      dependentId: `${run}:th`,
      causeAssertionKey: `${run}:l`,
      causeVersion: 2,
      path: [`${run}:l`, `thesis:${run}:th`],
      reason: 'rétractée',
    }
    expect((await knowledge.recordInvalidations([invalidation], new Date())).created).toBe(1)
    expect((await knowledge.recordInvalidations([invalidation], new Date())).created).toBe(0)
    expect(await knowledge.invalidationsOf('thesis', `${run}:th`)).toHaveLength(1)
  })

  it('records mention resolutions as states and lists the quarantine', async () => {
    const episode = await capture('m', 'news:m', 'research')
    const mention = {
      episodeId: episode.id,
      mentionType: 'LegalEntity',
      mentionName: `Acme ${run}`,
      identifiers: [],
      extractorVersion: 'claims-llm-v1',
      resolverVersion: 'resolve-v1',
    }
    const ambiguous = {
      ...mention,
      resolution: 'ambiguous' as const,
      candidates: [
        { entityId: 'a', score: 0.96 },
        { entityId: 'b', score: 0.95 },
      ],
      reason: 'no clearly leading candidate',
    }
    expect((await knowledge.recordMentionResolutions([ambiguous])).created).toBe(1)
    expect((await knowledge.recordMentionResolutions([ambiguous])).created).toBe(0)
    const quarantined = () =>
      knowledge
        .quarantinedMentions(10_000)
        .then(rows => rows.filter(row => row.mentionName === mention.mentionName))
    expect(await quarantined()).toMatchObject([{ resolution: 'ambiguous', episodeId: episode.id }])
    await knowledge.recordMentionResolutions([
      { ...mention, resolution: 'matched', entityId: 'a', candidates: [] },
    ])
    expect(await quarantined()).toEqual([])
    let refused = 'none'
    try {
      await client.sql`update kg_mention set reason = 'edited' where mention_name = ${mention.mentionName}`
    } catch {
      refused = 'refused'
    }
    expect(refused).toBe('refused')
  })

  it('caches an extraction by document, task, versions and model', async () => {
    const input = {
      documentSha256: `${run}doc`,
      task: 'supply_chain',
      extractorVersion: 'x1',
      schemaVersion: 's1',
      modelId: 'deterministic',
      tier: 'deterministic' as const,
      output: { relations: [] },
      status: 'ok' as const,
    }
    const key = await knowledge.storeExtraction(input)
    expect(await knowledge.storeExtraction(input)).toBe(key)
    // The key is the document, task, versions and model: a lookup never needs the output.
    expect(key).toBe(
      extractionCacheKey({
        documentSha256: input.documentSha256,
        task: input.task,
        extractorVersion: input.extractorVersion,
        schemaVersion: input.schemaVersion,
        modelId: input.modelId,
      })
    )
    expect((await knowledge.cachedExtraction(key))?.output).toEqual({ relations: [] })
    await knowledge.logExtractionCall({
      cacheKey: key,
      task: 'supply_chain',
      tier: 'deterministic',
      modelId: 'deterministic',
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: 3,
      costUsd: '0',
      cacheHit: true,
      outcome: 'ok',
    })
    const summary = await knowledge.extractionCostSummary(new Date(Date.now() - 60_000))
    expect(summary.find(row => row.task === 'supply_chain')?.cacheHits).toBeGreaterThanOrEqual(1)
  })
})
