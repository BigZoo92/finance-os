import { assertionKeyOf, type GraphAssertionInput } from '../../research/repository'
import type { JournalAssertionRow } from '../model'

/**
 * A small world + household + research graph shared by the in-memory tests and the Neo4j parity
 * test of ontology `world-1`. Instants are fixed; each statement names its episode, which carries
 * the public time (`availableAt`) unless the statement has its own.
 *
 * Look-through at 2026-10-05 (recorded clock): pea -> ETF World -> index -> US 0.70, JP 0.05,
 * Apple 0.05 -> China 0.17 (4 statements), crude (no weight: unknown); cto -> gold ETC -> gold 1,
 * cto -> energy ETF -> crude 0.6.
 * Propagation: the Apple event reaches pea through the index (weight 0.05, 4 statements); the
 * gold event reaches cto (3 statements); the Hormuz event reaches cto through crude oil transits
 * (0.2 x 0.6) only once the 2025 EIA figure is known: on the public clock at 2026-10-05, on the
 * recorded clock after its backfill on 2026-10-15.
 */

export type FixtureEpisode = {
  id: string
  availableAt: string
  partition: 'household' | 'world' | 'research'
  independenceGroup: string
}

export type FixtureStatement = {
  /** When the journal records it (the test inserts in this order). */
  recordedAt: string
  input: Omit<GraphAssertionInput, 'availableAt'> & { availableAt?: string }
}

export const WORLD_FIXTURE_EPISODES: readonly FixtureEpisode[] = [
  {
    id: 'ep:household',
    availableAt: '2026-10-01T08:00:00.000Z',
    partition: 'household',
    independenceGroup: 'ledger',
  },
  {
    id: 'ep:world',
    availableAt: '2026-09-30T00:00:00.000Z',
    partition: 'world',
    independenceGroup: 'curated',
  },
  {
    id: 'ep:eia',
    availableAt: '2025-06-16T14:00:00.000Z',
    partition: 'world',
    independenceGroup: 'eia.gov',
  },
  {
    id: 'ep:filing',
    availableAt: '2026-10-02T20:30:00.000Z',
    partition: 'world',
    independenceGroup: 'sec:0000320193',
  },
  {
    id: 'ep:news',
    availableAt: '2026-10-03T07:00:00.000Z',
    partition: 'research',
    independenceGroup: 'news:example',
  },
]

const world = (
  episodeId: string,
  input: Omit<GraphAssertionInput, 'episodeId' | 'partition' | 'status' | 'method'> &
    Partial<Pick<GraphAssertionInput, 'status' | 'method'>>
): Omit<GraphAssertionInput, 'availableAt'> => ({
  partition: 'world',
  status: 'VERIFIED_FACT',
  method: 'curated',
  episodeId,
  ...input,
})

export const WORLD_FIXTURE_STATEMENTS: readonly FixtureStatement[] = [
  // Household holdings.
  ...[
    { account: 'pea', instrument: 'isin:ETFW' },
    { account: 'cto', instrument: 'isin:GOLD' },
    { account: 'cto', instrument: 'isin:ENERGY' },
  ].map(({ account, instrument }) => ({
    recordedAt: '2026-10-01T09:00:00.000Z',
    input: {
      subjectType: 'Account',
      subjectId: account,
      predicate: 'HOLDS',
      objectType: 'Instrument',
      objectId: instrument,
      properties: { quantity: '10' },
      partition: 'household' as const,
      status: 'AUTHORITATIVE_FACT' as const,
      method: 'ledger' as const,
      episodeId: 'ep:household',
    },
  })),
  // World structure.
  {
    recordedAt: '2026-10-01T10:00:00.000Z',
    input: world('ep:world', {
      subjectType: 'Instrument',
      subjectId: 'isin:ETFW',
      predicate: 'TRACKS',
      objectType: 'Index',
      objectId: 'index:world',
    }),
  },
  ...[
    { type: 'Country', id: 'US', weight: 0.7 },
    { type: 'Country', id: 'JP', weight: 0.05 },
    { type: 'LegalEntity', id: 'cik:0000320193', weight: 0.05 },
  ].map(target => ({
    recordedAt: '2026-10-01T10:00:00.000Z',
    input: world('ep:world', {
      subjectType: 'Index',
      subjectId: 'index:world',
      predicate: 'EXPOSED_TO',
      objectType: target.type,
      objectId: target.id,
      properties: { weight: target.weight },
    }),
  })),
  {
    recordedAt: '2026-10-01T10:00:00.000Z',
    input: world('ep:world', {
      subjectType: 'Index',
      subjectId: 'index:world',
      predicate: 'EXPOSED_TO',
      objectType: 'Commodity',
      objectId: 'crude_oil',
    }),
  },
  {
    recordedAt: '2026-10-01T10:00:00.000Z',
    input: world('ep:world', {
      subjectType: 'LegalEntity',
      subjectId: 'cik:0000320193',
      predicate: 'EXPOSED_TO',
      objectType: 'Country',
      objectId: 'CN',
      properties: { weight: 0.17 },
    }),
  },
  {
    recordedAt: '2026-10-01T10:00:00.000Z',
    input: world('ep:world', {
      subjectType: 'Instrument',
      subjectId: 'isin:GOLD',
      predicate: 'EXPOSED_TO',
      objectType: 'Commodity',
      objectId: 'gold',
      properties: { weight: 1 },
      method: 'issuer_file',
    }),
  },
  {
    recordedAt: '2026-10-01T10:00:00.000Z',
    input: world('ep:world', {
      subjectType: 'Instrument',
      subjectId: 'isin:ENERGY',
      predicate: 'EXPOSED_TO',
      objectType: 'Commodity',
      objectId: 'crude_oil',
      properties: { weight: 0.6 },
    }),
  },
  // Events (8-K parser output and a curated chokepoint event).
  {
    recordedAt: '2026-10-02T21:00:00.000Z',
    input: world('ep:filing', {
      subjectType: 'Event',
      subjectId: 'event:apple',
      predicate: 'AFFECTS',
      objectType: 'LegalEntity',
      objectId: 'cik:0000320193',
      status: 'AUTHORITATIVE_FACT',
      method: 'parser',
    }),
  },
  {
    recordedAt: '2026-10-02T21:00:00.000Z',
    input: world('ep:world', {
      subjectType: 'Event',
      subjectId: 'event:gold',
      predicate: 'AFFECTS',
      objectType: 'Commodity',
      objectId: 'gold',
    }),
  },
  {
    recordedAt: '2026-10-02T21:00:00.000Z',
    input: world('ep:world', {
      subjectType: 'Event',
      subjectId: 'event:hormuz',
      predicate: 'AFFECTS',
      objectType: 'Chokepoint',
      objectId: 'hormuz',
    }),
  },
  // Quarantined claim: visible only to a reader that asks for research.
  {
    recordedAt: '2026-10-03T08:00:00.000Z',
    input: {
      subjectType: 'Index',
      subjectId: 'index:world',
      predicate: 'EXPOSED_TO',
      objectType: 'Country',
      objectId: 'TW',
      properties: { weight: 0.02 },
      partition: 'research',
      status: 'REPORTED_CLAIM',
      method: 'llm_extraction',
      extractorVersion: 'claims-llm-v1',
      episodeId: 'ep:news',
    },
  },
  // Backfilled: published in 2025, recorded by Finance-OS on 2026-10-15.
  {
    recordedAt: '2026-10-15T09:00:00.000Z',
    input: world('ep:eia', {
      subjectType: 'Commodity',
      subjectId: 'crude_oil',
      predicate: 'TRANSITS',
      objectType: 'Chokepoint',
      objectId: 'hormuz',
      properties: { share: 0.2 },
    }),
  },
  // LOOK-AHEAD CANARIES: recorded before the probe instant but public only later, and recorded
  // after it. Neither may appear in an answer as known on 2026-10-05.
  {
    recordedAt: '2026-10-03T09:00:00.000Z',
    input: {
      ...world('ep:world', {
        subjectType: 'Index',
        subjectId: 'index:world',
        predicate: 'EXPOSED_TO',
        objectType: 'Country',
        objectId: 'CANARY_PUBLIC_LATER',
        properties: { weight: 0.01 },
      }),
      availableAt: '2026-10-20T00:00:00.000Z',
    },
  },
  {
    recordedAt: '2026-10-10T09:00:00.000Z',
    input: {
      ...world('ep:world', {
        subjectType: 'Index',
        subjectId: 'index:world',
        predicate: 'EXPOSED_TO',
        objectType: 'Country',
        objectId: 'CANARY_RECORDED_LATER',
        properties: { weight: 0.01 },
      }),
      availableAt: '2026-10-10T09:00:00.000Z',
    },
  },
  // The Apple event is retracted on 2026-10-12 (a new version, history kept).
  {
    recordedAt: '2026-10-12T09:00:00.000Z',
    input: {
      ...world('ep:filing', {
        subjectType: 'Event',
        subjectId: 'event:apple',
        predicate: 'AFFECTS',
        objectType: 'LegalEntity',
        objectId: 'cik:0000320193',
        status: 'RETRACTED',
        method: 'parser',
      }),
      availableAt: '2026-10-12T09:00:00.000Z',
    },
  },
]

/** The fixture as journal rows: one version per statement change, like the PostgreSQL journal. */
export const worldFixtureRows = (): JournalAssertionRow[] => {
  const rows: JournalAssertionRow[] = []
  for (const { recordedAt, input } of WORLD_FIXTURE_STATEMENTS) {
    const key = assertionKeyOf(input)
    const previous = rows.findLast(row => row.assertionKey === key)
    rows.push({
      id: rows.length + 1,
      assertionKey: key,
      version: (previous?.version ?? 0) + 1,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      predicate: input.predicate,
      objectType: input.objectType,
      objectId: input.objectId ?? null,
      objectValue: null,
      properties: input.properties ?? null,
      validFrom: input.validFrom ?? null,
      validTo: input.validTo ?? null,
      status: input.status,
      partition: input.partition,
      episodeId: input.episodeId,
      method: input.method,
      confidence: null,
      reviewBy: null,
      supersedesId: previous?.id ?? null,
      availableAt: input.availableAt ? new Date(input.availableAt) : null,
      extractorVersion: input.extractorVersion ?? null,
      confidenceMethod: null,
      evidenceId: null,
      recordedAt: new Date(recordedAt),
    })
  }
  return rows
}

export const worldFixtureEpisodeClock = (episodeId: string) => {
  const episode = WORLD_FIXTURE_EPISODES.find(item => item.id === episodeId)
  return episode ? new Date(episode.availableAt) : undefined
}

export const WORLD_FIXTURE_PROBES = {
  /** After the events, before the backfill, the canaries and the retraction. */
  early: new Date('2026-10-05T12:00:00.000Z'),
  /** After everything. */
  late: new Date('2026-10-21T12:00:00.000Z'),
} as const
