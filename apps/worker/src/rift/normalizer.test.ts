import { describe, expect, it } from 'bun:test'
import {
  FIXTURE_FOCUS_PUUID,
  fixtureAccount,
  fixtureLeagueEntries,
  fixtureMasteries,
  fixtureMatch,
  fixtureTimeline,
} from '@finance-os/rift/fixtures'
import { Effect, Layer } from 'effect'
import {
  RiftIngestError,
  RiftIngestSink,
  type RiftIngestSinkShape,
  runRiftNormalizer,
} from './normalizer'
import { planDocument, type RawDocument, type RiftWrite } from './plan'

const doc = (
  id: number,
  provider: string,
  resourceKey: string,
  payload: unknown,
  httpStatus = 200
): RawDocument => ({
  id,
  provider,
  resourceKey,
  fetchedAt: '2026-12-07T10:00:00.000Z',
  httpStatus,
  payload,
})

const DOCUMENTS: RawDocument[] = [
  doc(1, 'riot', 'riot:timeline:EUW1_7000000001', fixtureTimeline),
  doc(2, 'riot', 'riot:match:EUW1_7000000001', fixtureMatch),
  doc(3, 'riot', `riot:account:${FIXTURE_FOCUS_PUUID}`, fixtureAccount),
  doc(4, 'riot', `riot:league:${FIXTURE_FOCUS_PUUID}`, fixtureLeagueEntries),
  doc(5, 'riot', `riot:mastery:${FIXTURE_FOCUS_PUUID}`, fixtureMasteries),
  doc(6, 'riot', 'riot:match:EUW1_broken', { metadata: { matchId: 'EUW1_broken' } }),
  doc(7, 'ddragon', 'ddragon:champion:16.23.1', {
    type: 'champion',
    version: '16.23.1',
    data: {
      Ahri: { id: 'Ahri', key: '103', name: 'Ahri', tags: ['Mage', 'Assassin'], blurb: '...' },
    },
  }),
  doc(8, 'riot', 'riot:match:EUW1_429', {}, 429),
]

/** In-memory sink: upserts keyed like the SQL conflict targets. */
const createMemorySink = (options: { failOn?: number } = {}) => {
  const state = {
    pending: new Map(DOCUMENTS.map(document => [document.id, document])),
    accounts: new Map<string, unknown>(),
    ranks: new Map<string, unknown>(),
    masteries: new Map<string, unknown>(),
    matches: new Map<string, unknown>(),
    timelines: new Map<string, unknown>(),
    champions: new Map<string, unknown>(),
    issues: [] as { documentId: number; issues: string[] }[],
    order: [] as number[],
  }
  const apply = (document: RawDocument, write: RiftWrite) => {
    switch (write.kind) {
      case 'account':
        state.accounts.set(write.account.puuid, write.account)
        return
      case 'ranks':
        for (const rank of write.ranks) state.ranks.set(`${write.puuid}:${rank.queueType}`, rank)
        return
      case 'masteries':
        for (const mastery of write.masteries)
          state.masteries.set(`${write.puuid}:${mastery.championId}`, mastery)
        return
      case 'match':
        state.matches.set(write.match.matchId, write.match)
        return
      case 'timeline':
        state.timelines.set(write.timeline.matchId, write.timeline)
        return
      case 'ddragon-champions':
        for (const champion of write.champions)
          state.champions.set(`${write.version}:${champion.championId}`, champion)
        return
      case 'issue':
        state.issues.push({ documentId: document.id, issues: write.issues })
        return
    }
  }
  const sink: RiftIngestSinkShape = {
    fetchBatch: limit => Effect.succeed([...state.pending.values()].slice(0, limit)),
    applyDocument: (document, writes) => {
      if (document.id === options.failOn) {
        return Effect.fail(
          new RiftIngestError({
            operation: 'applyDocument',
            documentId: document.id,
            cause: 'db down',
          })
        )
      }
      state.order.push(document.id)
      for (const write of writes) apply(document, write)
      state.pending.delete(document.id)
      return Effect.void
    },
  }
  return { sink, state }
}

const run = (sink: RiftIngestSinkShape) =>
  Effect.runPromise(
    runRiftNormalizer({ batchSize: 50 }).pipe(Effect.provide(Layer.succeed(RiftIngestSink, sink)))
  )

describe('planDocument', () => {
  it('maps every Riot resource kind to typed writes', () => {
    expect(planDocument(DOCUMENTS[1]!)[0]?.kind).toBe('match')
    expect(planDocument(DOCUMENTS[0]!)[0]?.kind).toBe('timeline')
    expect(planDocument(DOCUMENTS[2]!)[0]).toEqual({ kind: 'account', account: fixtureAccount })
    expect(planDocument(DOCUMENTS[3]!)[0]).toMatchObject({
      kind: 'ranks',
      puuid: FIXTURE_FOCUS_PUUID,
    })
    expect(planDocument(DOCUMENTS[6]!)[0]).toMatchObject({
      kind: 'ddragon-champions',
      version: '16.23.1',
      champions: [{ championId: 103, key: 'Ahri' }],
    })
  })

  it('turns invalid or failed responses into issues instead of throwing', () => {
    expect(planDocument(DOCUMENTS[5]!)[0]).toMatchObject({
      kind: 'issue',
      reason: 'invalid_payload',
    })
    expect(planDocument(DOCUMENTS[7]!)).toEqual([
      {
        kind: 'issue',
        reason: 'upstream_status',
        issues: ['http status 429: nothing to normalize'],
      },
    ])
    expect(planDocument(doc(9, 'riot', 'riot:league:', []))[0]).toMatchObject({
      kind: 'issue',
      reason: 'missing_key',
    })
    expect(planDocument(doc(11, 'riot', 'riot:spectator:x', {}))[0]).toMatchObject({
      kind: 'issue',
      reason: 'unsupported',
    })
  })

  it('never copies a secret-looking field into writes', () => {
    const writes = planDocument(
      doc(10, 'riot', 'riot:account:x', { ...fixtureAccount, apiKey: 'RGAPI-xxx' })
    )
    expect(JSON.stringify(writes)).not.toContain('RGAPI')
  })
})

describe('runRiftNormalizer', () => {
  it('processes every pending document, matches before timelines', async () => {
    const { sink, state } = createMemorySink()
    const summary = await run(sink)
    expect(summary).toMatchObject({ fetched: 8, processed: 8, failed: 0, issues: 2 })
    expect(summary.issueReasons).toEqual({ invalid_payload: 1, upstream_status: 1 })
    expect(state.pending.size).toBe(0)
    expect(state.order.indexOf(2)).toBeLessThan(state.order.indexOf(1))
    expect(state.matches.has('EUW1_7000000001')).toBe(true)
    expect(state.timelines.has('EUW1_7000000001')).toBe(true)
  })

  it('is idempotent when the same documents are processed again', async () => {
    const { sink, state } = createMemorySink()
    await run(sink)
    const snapshot = JSON.stringify([...state.matches, ...state.ranks, ...state.masteries])
    for (const document of DOCUMENTS) state.pending.set(document.id, document)
    await run(sink)
    expect(JSON.stringify([...state.matches, ...state.ranks, ...state.masteries])).toBe(snapshot)
    expect(state.matches.size).toBe(1)
  })

  it('stops the pass on a transient sink failure and leaves the document pending', async () => {
    const { sink, state } = createMemorySink({ failOn: 3 })
    const summary = await run(sink)
    expect(summary.failed).toBe(1)
    expect(state.pending.has(3)).toBe(true)
  })
})
