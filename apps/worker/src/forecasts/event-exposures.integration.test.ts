/**
 * Event exposures read from the graph journal in PostgreSQL (TEST_DATABASE_URL),
 * in a database created for this run: what the event-conditioned challenger
 * sees, point in time on Finance-OS's recorded clock. Skipped without
 * TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '@finance-os/db'
import { runMigrations } from '@finance-os/db/migrate'
import { createGraphJournalRepository } from '@finance-os/db/research'
import { loadEventExposures } from './event-exposures'

const baseUrl = process.env.TEST_DATABASE_URL
const run = `e${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_events_${run}`
const DAY_MS = 86_400_000
const BEFORE = new Date()

describe.skipIf(!baseUrl)('event exposures from the graph journal', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  // The container clock may lead the host's: read a little after the inserts.
  const after = () => new Date(Date.now() + 5_000)

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
    const journal = createGraphJournalRepository(client.db)
    const now = Date.now()
    const episode = (id: string, kind: 'curated' | 'document', availableDaysAgo: number) =>
      journal.recordEpisode({
        id,
        sourceKind: kind,
        sourceRef: id,
        title: id,
        availableAt: new Date(now - availableDaysAgo * DAY_MS),
        firstSeenAt: new Date(now),
        independenceGroup: id,
        partition: 'world',
      })
    await episode('ep:holdings', 'curated', 10)
    await episode('ep:filing', 'document', 2)
    await episode('ep:old-filing', 'document', 60)
    await episode('ep:news', 'document', 1)
    const statement = (input: {
      subjectType: string
      subjectId: string
      predicate: string
      objectId: string
      episodeId: string
      properties?: Record<string, unknown>
      partition?: 'world' | 'research'
    }) =>
      journal.assert({
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        predicate: input.predicate,
        objectType: 'LegalEntity',
        objectId: input.objectId,
        properties: input.properties ?? null,
        status: input.partition === 'research' ? 'REPORTED_CLAIM' : 'AUTHORITATIVE_FACT',
        partition: input.partition ?? 'world',
        episodeId: input.episodeId,
        method: input.partition === 'research' ? 'llm_extraction' : 'issuer_file',
        ...(input.partition === 'research' ? { confidence: 0.6 } : {}),
      })
    // A fund holds 30 % of the company (issuer holdings file).
    await statement({
      subjectType: 'Instrument',
      subjectId: 'isin:TESTFUND',
      predicate: 'EXPOSED_TO',
      objectId: 'cik:1',
      episodeId: 'ep:holdings',
      properties: { weight: 0.3 },
    })
    // An exposure with no weight: unknown, never presumed.
    await statement({
      subjectType: 'Instrument',
      subjectId: 'isin:NOWEIGHT',
      predicate: 'EXPOSED_TO',
      objectId: 'cik:1',
      episodeId: 'ep:holdings',
    })
    // A quarantined model claim never counts.
    await statement({
      subjectType: 'Instrument',
      subjectId: 'isin:RUMOUR',
      predicate: 'EXPOSED_TO',
      objectId: 'cik:1',
      episodeId: 'ep:news',
      properties: { weight: 0.5 },
      partition: 'research',
    })
    // A recent bankruptcy filing, and one too old for the window.
    for (const [id, episodeId] of [
      ['event:sec:recent', 'ep:filing'],
      ['event:sec:old', 'ep:old-filing'],
    ] as const) {
      await journal.assert({
        subjectType: 'Event',
        subjectId: id,
        predicate: 'AFFECTS',
        objectType: 'LegalEntity',
        objectId: 'cik:1',
        properties: { eventType: 'bankruptcy' },
        status: 'AUTHORITATIVE_FACT',
        partition: 'world',
        episodeId,
        method: 'parser',
      })
    }
  })

  afterAll(async () => {
    if (!baseUrl) return
    await client?.close()
    await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
    await admin.close()
  })

  it('reaches the exposed fund through the graph, with its severity, weight and path', async () => {
    const snapshot = await loadEventExposures(createGraphJournalRepository(client.db), after())
    expect(snapshot.exposures).toHaveLength(1)
    expect(snapshot.exposures[0]).toMatchObject({
      instrumentId: 'isin:TESTFUND',
      eventId: 'event:sec:recent',
      kind: 'bankruptcy',
      severity: 'high',
      weight: 0.3,
      path: ['Event:event:sec:recent', 'LegalEntity:cik:1', 'Instrument:isin:TESTFUND'],
    })
    // The event is dated by its filing's publication, not by when it was recorded.
    expect(Date.parse(snapshot.exposures[0]?.availableAt ?? '')).toBeLessThan(Date.now() - DAY_MS)
    expect(snapshot.unknownWeightPaths).toBe(1)
    expect(snapshot.paths.get('isin:TESTFUND')?.[0]?.steps.map(step => step.predicate)).toEqual([
      'AFFECTS',
      'EXPOSED_TO',
    ])
  })

  it('stops using a promoted statement once a later version supersedes it', async () => {
    const journal = createGraphJournalRepository(client.db)
    const claim = {
      subjectType: 'Instrument',
      subjectId: 'isin:PROMOTED',
      predicate: 'EXPOSED_TO',
      objectType: 'LegalEntity',
      objectId: 'cik:1',
      episodeId: 'ep:news',
      method: 'llm_extraction' as const,
    }
    await journal.assert({
      ...claim,
      properties: { weight: 0.5 },
      status: 'REPORTED_CLAIM',
      partition: 'research',
      confidence: 0.6,
    })
    // Promoted by corroboration: the statement enters world under the same key.
    await journal.assert({
      ...claim,
      properties: { weight: 0.5 },
      status: 'VERIFIED_FACT',
      partition: 'world',
      confidence: 0.9,
      confidenceMethod: 'promotion:corroboration-v1',
    })
    const promoted = await loadEventExposures(journal, after())
    expect(promoted.exposures.map(row => row.instrumentId)).toContain('isin:PROMOTED')
    // A later research version of the same key (the claim read again) closes the promoted one.
    await journal.assert({
      ...claim,
      properties: { weight: 0.7 },
      status: 'REPORTED_CLAIM',
      partition: 'research',
      confidence: 0.6,
    })
    const superseded = await loadEventExposures(journal, after())
    expect(superseded.exposures.map(row => row.instrumentId)).not.toContain('isin:PROMOTED')
  })

  it('LOOK-AHEAD CANARY: nothing recorded after the cutoff is seen, whatever its publication date', async () => {
    const snapshot = await loadEventExposures(createGraphJournalRepository(client.db), BEFORE)
    expect(snapshot.exposures).toEqual([])
  })
})
