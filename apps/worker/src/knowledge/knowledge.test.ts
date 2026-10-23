import { describe, expect, it } from 'bun:test'
import {
  createModelRouter,
  DETERMINISTIC_EXTRACTORS,
  type ExtractionCacheStore,
  type StructuredClient,
} from '@finance-os/ai/extraction'
import type { EpisodeCapture } from '@finance-os/db/knowledge'
import { episodeIdOf } from '@finance-os/db/knowledge'
import type { GraphAssertionInput } from '@finance-os/db/research'
import { MarketDataError, type HttpClient, type RawPayload } from '@finance-os/market-data'
import { captureSecFilings, filingUrl, newsFingerprintOf, newsIndependenceGroup } from './capture'
import { extractFilingEvents, extractNewsClaims } from './extract'

const NOW = new Date('2026-10-21T20:00:00.000Z')

const submissions = {
  cik: '0000320193',
  name: 'Apple Inc.',
  tickers: ['AAPL'],
  filings: {
    recent: {
      accessionNumber: [
        '0000320193-26-000101',
        '0000320193-26-000090',
        '0001140361-26-040127',
        '0000320193-25-000010',
      ],
      filingDate: ['2026-10-16', '2026-08-01', '2026-10-19', '2025-01-30'],
      reportDate: ['2026-10-16', '2026-06-27', '2026-10-15', '2024-12-28'],
      acceptanceDateTime: [
        '2026-10-17T00:30:00.000Z',
        '2026-08-01T22:05:00.000Z',
        '2026-10-20T02:32:55.000Z',
        '2025-01-31T03:00:00.000Z',
      ],
      form: ['8-K', '10-Q', '4', '10-Q'],
      primaryDocument: [
        'aapl-20261016.htm',
        'aapl-20260627.htm',
        'xslF345X06/form4.xml',
        'aapl-20241228.htm',
      ],
      items: ['2.02,9.01', '', '', ''],
      isXBRL: [1, 1, 0, 1],
    },
    files: [],
  },
}

const payloadOf = (body: string): RawPayload => ({
  source: 'sec_edgar',
  label: 'CIK0000320193',
  status: 200,
  contentType: 'application/json',
  body: new TextEncoder().encode(body),
  sha256: 'test',
  receivedAt: NOW.toISOString(),
})

const memoryKnowledge = () => {
  const episodes = new Map<string, EpisodeCapture>()
  const entities = new Map<string, { id: string; type: string; name: string }>()
  const aliases: Array<{ entityId: string; scheme: string; value: string }> = []
  const evidence: Array<{ episodeId: string; quote: string | null }> = []
  const mentions: Array<{ mentionName: string; resolution: string; entityId?: string | null }> = []
  return {
    episodes,
    entities,
    aliases,
    evidence,
    mentions,
    repo: {
      captureEpisode: async (input: EpisodeCapture) => {
        const id = episodeIdOf(input)
        const created = !episodes.has(id)
        if (created) episodes.set(id, input)
        return { id, created }
      },
      upsertEntities: async (inputs: ReadonlyArray<{ id: string; type: string; name: string }>) => {
        let created = 0
        for (const input of inputs) {
          if (entities.has(input.id)) continue
          entities.set(input.id, input)
          created += 1
        }
        return { created }
      },
      addAliases: async (
        inputs: ReadonlyArray<{ entityId: string; scheme: string; value: string }>
      ) => {
        aliases.push(...inputs)
        return { created: inputs.length }
      },
      entitiesForResolution: async (type: string) =>
        [...entities.values()]
          .filter(entity => entity.type === type)
          .map(entity => ({
            id: entity.id,
            type: entity.type,
            names: [
              entity.name,
              ...aliases
                .filter(alias => alias.entityId === entity.id && alias.scheme === 'NAME')
                .map(alias => alias.value),
            ],
            identifiers: aliases
              .filter(alias => alias.entityId === entity.id && alias.scheme !== 'NAME')
              .map(alias => ({ scheme: alias.scheme, value: alias.value })),
          })),
      recordEvidence: async (input: { episodeId: string; quote?: string | null }) => {
        evidence.push({ episodeId: input.episodeId, quote: input.quote ?? null })
        return `ev:${evidence.length}`
      },
      recordMentionResolutions: async (
        inputs: ReadonlyArray<{ mentionName: string; resolution: string; entityId?: string | null }>
      ) => {
        mentions.push(...inputs)
        return { created: inputs.length }
      },
    },
  }
}

const memoryJournal = () => {
  const asserted: GraphAssertionInput[] = []
  // Latest version per triple, as the journal would find it (promotion is simulated by the tests).
  const latest = new Map<
    string,
    { partition: string; status: string; episodeId: string; availableAt: Date | null }
  >()
  const tripleOf = (input: GraphAssertionInput) =>
    `${input.subjectType}:${input.subjectId}|${input.predicate}|${input.objectType}:${input.objectId}`
  return {
    asserted,
    latest,
    tripleOf,
    assert: async (input: GraphAssertionInput) => {
      asserted.push(input)
      latest.set(tripleOf(input), {
        partition: input.partition,
        status: input.status,
        episodeId: input.episodeId,
        availableAt: input.availableAt ?? null,
      })
      return { key: `k${asserted.length}`, version: 1, created: true }
    },
    latestVersionOf: async (input: GraphAssertionInput) =>
      (latest.get(tripleOf(input)) ?? null) as never,
  }
}

const memoryCache = (): ExtractionCacheStore => {
  const entries = new Map<string, { output: unknown; status: 'ok' | 'invalid' | 'refused' }>()
  const store: ExtractionCacheStore = {
    keyOf: input => JSON.stringify(input),
    get: async key => entries.get(key) ?? null,
    put: async input => {
      entries.set(store.keyOf(input), { output: input.output, status: input.status })
    },
    logCall: async () => undefined,
  }
  return store
}

describe('capture', () => {
  it('captures recent reports of the watchlist as content-addressed episodes, once', async () => {
    const knowledge = memoryKnowledge()
    const calls: string[] = []
    const http: HttpClient = {
      get: async request => {
        calls.push(request.label)
        if (request.label === 'CIK0000789019') {
          throw new MarketDataError({
            source: 'sec_edgar',
            code: 'UPSTREAM_UNAVAILABLE',
            label: request.label,
            detail: '503',
          })
        }
        expect(request.headers?.['user-agent']).toBe('Finance-OS test contact@example.invalid')
        return payloadOf(JSON.stringify(submissions))
      },
    }
    const deps = {
      knowledge: knowledge.repo,
      ledger: { recordRawArtifact: async () => ({ created: true }) },
      now: () => NOW,
      http,
      userAgent: 'Finance-OS test contact@example.invalid',
      watchlist: [
        { cik: '0000320193', name: 'Apple Inc.' },
        { cik: '0000789019', name: 'MICROSOFT CORP' },
      ],
      lookbackDays: 120,
    }
    const first = await captureSecFilings(deps)
    // The Form 4 and the 2025 10-Q are outside the captured forms or the lookback.
    expect(first.filings.map(item => [item.filing.form, item.created])).toEqual([
      ['8-K', true],
      ['10-Q', true],
    ])
    expect(first.failures).toEqual([{ cik: '0000789019', code: 'UPSTREAM_UNAVAILABLE' }])
    const [eightK] = first.filings
    const episode = knowledge.episodes.get(eightK?.episodeId ?? '')
    expect(episode).toMatchObject({
      partition: 'world',
      independenceGroup: 'sec:0000320193',
      rawArtifactSha256: eightK?.sha256,
    })
    // EDGAR's doubled Eastern offset is removed: accepted 2026-10-16 16:30 New York time.
    expect(episode?.availableAt.toISOString()).toBe('2026-10-16T20:30:00.000Z')
    expect(eightK ? filingUrl(eightK.filing) : null).toBe(
      'https://www.sec.gov/Archives/edgar/data/320193/000032019326000101/aapl-20261016.htm'
    )
    expect(knowledge.aliases).toContainEqual(
      expect.objectContaining({ entityId: 'cik:0000320193', scheme: 'TICKER', value: 'AAPL' })
    )
    const again = await captureSecFilings(deps)
    expect(again.filings.map(item => item.created)).toEqual([false, false])
    expect(again.filings.map(item => item.episodeId)).toEqual(
      first.filings.map(item => item.episodeId)
    )
  })

  it('refuses to call EDGAR without a declared user agent', async () => {
    let called = false
    const result = await captureSecFilings({
      knowledge: memoryKnowledge().repo,
      ledger: { recordRawArtifact: async () => ({ created: true }) },
      now: () => NOW,
      http: { get: async () => ((called = true), payloadOf('{}')) },
      userAgent: '',
      watchlist: [{ cik: '0000320193', name: 'Apple Inc.' }],
      lookbackDays: 30,
    })
    expect(called).toBe(false)
    expect(result.failures).toEqual([{ cik: '0000320193', code: 'CONFIGURATION_MISSING' }])
  })

  it('groups news by the origin of the copy, not by the domain carrying it (synthetic items)', () => {
    const row = (overrides: Partial<Parameters<typeof newsFingerprintOf>[0]>) => {
      const item = {
        url: 'https://example.com/a',
        canonicalUrl: null,
        sourceName: 'Example',
        sourceDomain: 'example.com',
        title: 'Widget maker wins order',
        summary: 'TAIPEI (Reuters) - Taiwan Widget Corp won an order from Apple, sources said.',
        contentSnippet: null,
        ...overrides,
      }
      return newsIndependenceGroup(item, newsFingerprintOf(item))
    }
    // A Reuters dateline carried by two domains is one group.
    expect(row({ sourceDomain: 'Reuters.com', url: 'https://www.reuters.com/x' })).toBe(
      'news:reuters'
    )
    expect(row({ sourceDomain: 'usnews.com', url: 'https://www.usnews.com/x' })).toBe(
      'news:reuters'
    )
    // Own reporting stays with its publisher.
    expect(row({ summary: 'Taiwan Widget Corp won an order from Apple, people said.' })).toBe(
      'news:example.com'
    )
    // An aggregator item naming no origin is unresolved (never counted as corroboration).
    expect(
      row({
        sourceDomain: 'msn.com',
        sourceName: 'MSN',
        url: 'https://www.msn.com/x',
        summary: 'Taiwan Widget Corp won an order from Apple, people said.',
      })
    ).toBe('news:unresolved:msn.com')
  })
})

describe('extraction', () => {
  it('turns 8-K items and periodic reports into world events, deterministically', async () => {
    const knowledge = memoryKnowledge()
    const journal = memoryJournal()
    const captured = await captureSecFilings({
      knowledge: knowledge.repo,
      ledger: { recordRawArtifact: async () => ({ created: true }) },
      now: () => NOW,
      http: { get: async () => payloadOf(JSON.stringify(submissions)) },
      userAgent: 'Finance-OS test contact@example.invalid',
      watchlist: [{ cik: '0000320193', name: 'Apple Inc.' }],
      lookbackDays: 120,
    })
    const router = createModelRouter({
      cache: memoryCache(),
      deterministic: DETERMINISTIC_EXTRACTORS,
    })
    const result = await extractFilingEvents(
      { router, knowledge: knowledge.repo, journal, requestId: 'req' },
      captured.filings
    )
    expect(result).toMatchObject({ filings: 2, events: 2, unknownItems: 0 })
    expect(
      journal.asserted.map(item => [
        item.subjectId,
        item.predicate,
        item.objectId,
        item.partition,
        item.method,
        item.status,
      ])
    ).toEqual([
      [
        'event:sec:0000320193-26-000101:2.02',
        'AFFECTS',
        'cik:0000320193',
        'world',
        'parser',
        'AUTHORITATIVE_FACT',
      ],
      [
        'event:sec:0000320193-26-000090',
        'AFFECTS',
        'cik:0000320193',
        'world',
        'parser',
        'AUTHORITATIVE_FACT',
      ],
    ])
    expect(journal.asserted[0]?.properties).toMatchObject({
      eventType: 'results_of_operations',
      item: '2.02',
    })
    expect(journal.asserted[0]?.validFrom).toBe('2026-10-16')
  })

  it('writes model claims to research only, resolving mentions and quarantining ambiguous ones', async () => {
    const knowledge = memoryKnowledge()
    await knowledge.repo.upsertEntities([
      { id: 'cik:0000320193', type: 'LegalEntity', name: 'Apple Inc.' },
      { id: 'test:acme-1', type: 'LegalEntity', name: 'Acme Industries' },
      { id: 'test:acme-2', type: 'LegalEntity', name: 'Acme Industriez' },
    ])
    await knowledge.repo.addAliases([
      { entityId: 'cik:0000320193', scheme: 'CIK', value: '0000320193' },
    ])
    const text =
      'Apple Inc. said Taiwan Widget Corp supplies the displays of its phones. Acme Industrie also supplies Apple Inc.'
    const client: StructuredClient = {
      runStructured: async <T>() => ({
        output: {
          relations: [
            {
              subject: { type: 'LegalEntity', name: 'Taiwan Widget Corp', identifiers: [] },
              predicate: 'SUPPLIES',
              object: {
                type: 'LegalEntity',
                name: 'Apple',
                identifiers: [{ scheme: 'CIK', value: '0000320193' }],
              },
              value: null,
              evidence: {
                quote: 'Taiwan Widget Corp supplies the displays of its phones',
                start: 0,
                end: 0,
              },
            },
            {
              subject: { type: 'LegalEntity', name: 'Acme Industrie', identifiers: [] },
              predicate: 'SUPPLIES',
              object: { type: 'LegalEntity', name: 'Apple Inc.', identifiers: [] },
              value: null,
              evidence: { quote: 'Acme Industrie also supplies Apple Inc.', start: 0, end: 0 },
            },
          ],
        } as T,
        usage: {
          provider: 'mock',
          model: 'fake',
          feature: 'test',
          endpointType: 'fake',
          status: 'completed',
          inputTokens: 100,
          outputTokens: 50,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          batch: false,
          latencyMs: 5,
          requestId: null,
          responseId: null,
          pricingVersion: 'test',
          estimatedCostUsd: 0.001,
          estimatedCostEur: 0.001,
          usdToEurRate: 0.92,
          rawUsage: null,
        },
      }),
    }
    const journal = memoryJournal()
    const router = createModelRouter({
      cache: memoryCache(),
      tiers: { medium: { provider: 'mock', model: 'fake', client } },
    })
    const counters = await extractNewsClaims(
      { router, knowledge: knowledge.repo, journal, requestId: 'req', tasks: ['supply_chain'] },
      [{ episodeId: 'ep:news-1', created: true, sha256: 'news-1', text }]
    )
    expect(counters).toMatchObject({ ok: 1, claimsWritten: 1, quarantined: 1 })
    const [claim] = journal.asserted
    expect(claim).toMatchObject({
      predicate: 'SUPPLIES',
      objectId: 'cik:0000320193',
      partition: 'research',
      status: 'REPORTED_CLAIM',
      method: 'llm_extraction',
      extractorVersion: 'supply-chain-llm-v1',
    })
    expect(claim?.subjectId.startsWith('mention:LegalEntity:')).toBe(true)
    expect(knowledge.mentions.map(item => [item.mentionName, item.resolution])).toEqual([
      ['Taiwan Widget Corp', 'new'],
      ['Apple', 'matched'],
      ['Acme Industrie', 'ambiguous'],
      ['Apple Inc.', 'matched'],
    ])
    // Once promoted, reading the same news again must not demote the claim to research.
    journal.latest.set(journal.tripleOf(claim as never), {
      partition: 'world',
      status: 'VERIFIED_FACT',
      episodeId: 'ep:news-1',
      availableAt: null,
    })
    const again = await extractNewsClaims(
      { router, knowledge: knowledge.repo, journal, requestId: 'req', tasks: ['supply_chain'] },
      [{ episodeId: 'ep:news-1', created: false, sha256: 'news-1', text }]
    )
    expect(again).toMatchObject({ claimsWritten: 0, settled: 1 })
    expect(journal.asserted).toHaveLength(1)
  })

  it('writes nothing when no model is configured', async () => {
    const knowledge = memoryKnowledge()
    const journal = memoryJournal()
    const counters = await extractNewsClaims(
      {
        router: createModelRouter({ cache: memoryCache() }),
        knowledge: knowledge.repo,
        journal,
        requestId: 'req',
        tasks: ['claims', 'supply_chain', 'guidance_change'],
      },
      [{ episodeId: 'ep:news-1', created: true, sha256: 'news-1', text: 'Some news.' }]
    )
    expect(counters).toMatchObject({ calls: 3, notConfigured: 3, claimsWritten: 0 })
    expect(journal.asserted).toEqual([])
    expect(knowledge.evidence).toEqual([])
  })
})
