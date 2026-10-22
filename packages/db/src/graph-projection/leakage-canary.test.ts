/**
 * LEAKAGE CANARIES for graph reads (alphafabric/01_DESIGN.md §6), on the
 * in-memory reference reader that the Neo4j answers are checked against
 * (`leakage-canary.integration.test.ts` repeats the cases on Neo4j).
 *
 * Each case appends to the journal what was learnt after the cutoff — future
 * news (a world-partition episode and its claim), a post-event edge, a later
 * revision or retraction of a statement known at the cutoff — and every
 * "as known at the cutoff" read must stay identical, on the recorded and the
 * public clock and with the research partition included. A deliberately
 * leaky reader that ignores the knowledge clocks must be caught on every case.
 */
import { describe, expect, it } from 'bun:test'
import { createMemoryGraphReader } from './memory-reader'
import { toEdgeVersions, type GraphEdgeVersion, type JournalAssertionRow } from './model'

let nextId = 0
type RowInput = Partial<JournalAssertionRow> &
  Pick<
    JournalAssertionRow,
    'predicate' | 'subjectType' | 'subjectId' | 'objectType' | 'objectId' | 'recordedAt'
  >
const row = (input: RowInput): JournalAssertionRow => ({
  id: (nextId += 1),
  assertionKey: `${input.subjectType}:${input.subjectId}|${input.predicate}|${input.objectType}:${input.objectId}`,
  version: 1,
  objectValue: null,
  properties: null,
  validFrom: null,
  validTo: null,
  status: 'AUTHORITATIVE_FACT',
  partition: 'household',
  episodeId: 'decision:e1',
  method: 'ledger',
  confidence: null,
  reviewBy: null,
  supersedesId: null,
  availableAt: null,
  extractorVersion: null,
  confidenceMethod: null,
  evidenceId: null,
  ...input,
})

const at = (iso: string) => new Date(iso)
const CUTOFF = at('2026-10-01T12:00:00.000Z')
const EARLIER = at('2026-09-01T00:00:00.000Z')
const before = at('2026-09-20T08:00:00.000Z')
const afterCutoff = (hours: number) => new Date(CUTOFF.getTime() + hours * 3_600_000)

/** The household as known at the cutoff. */
const cleanRows = (): JournalAssertionRow[] => {
  nextId = 0
  return [
    row({
      subjectType: 'Account',
      subjectId: 'pea',
      predicate: 'CUSTODIED_AT',
      objectType: 'Venue',
      objectId: 'broker',
      recordedAt: before,
    }),
    row({
      subjectType: 'Account',
      subjectId: 'cto',
      predicate: 'CUSTODIED_AT',
      objectType: 'Venue',
      objectId: 'exchange',
      recordedAt: before,
    }),
    row({
      subjectType: 'Venue',
      subjectId: 'exchange',
      predicate: 'HAS_AUTHORIZATION',
      objectType: 'RegulatoryStatus',
      objectId: 'authorized',
      status: 'VERIFIED_FACT',
      method: 'registry',
      recordedAt: before,
    }),
    row({
      subjectType: 'Venue',
      subjectId: 'broker',
      predicate: 'HAS_AUTHORIZATION',
      objectType: 'RegulatoryStatus',
      objectId: 'authorized',
      status: 'VERIFIED_FACT',
      method: 'registry',
      recordedAt: before,
    }),
    row({
      subjectType: 'Account',
      subjectId: 'pea',
      predicate: 'HOLDS',
      objectType: 'Instrument',
      objectId: 'etf-world',
      properties: { quantity: '10' },
      recordedAt: before,
    }),
    row({
      subjectType: 'Instrument',
      subjectId: 'etf-world',
      predicate: 'HAS_ASSET_CLASS',
      objectType: 'AssetClass',
      objectId: 'equity',
      status: 'VERIFIED_FACT',
      recordedAt: before,
    }),
  ]
}

type GraphCase = { id: string; rows: (clean: JournalAssertionRow[]) => JournalAssertionRow[] }

const versionOf = (
  clean: JournalAssertionRow[],
  predicate: string,
  subjectId: string,
  change: Partial<JournalAssertionRow>
): JournalAssertionRow => {
  const original = clean.find(item => item.predicate === predicate && item.subjectId === subjectId)
  if (!original) throw new Error(`no ${predicate} statement about ${subjectId}`)
  return { ...original, id: (nextId += 1), version: original.version + 1, ...change }
}

const CASES: readonly GraphCase[] = [
  {
    // A news episode captured after the cutoff, and the claim it carries.
    id: 'future_news',
    rows: () => [
      row({
        subjectType: 'Venue',
        subjectId: 'exchange',
        predicate: 'HAS_AUTHORIZATION',
        objectType: 'RegulatoryStatus',
        objectId: 'struck_off',
        status: 'REPORTED_CLAIM',
        partition: 'world',
        method: 'llm_extraction',
        episodeId: 'news:regulator-warning',
        availableAt: afterCutoff(2),
        recordedAt: afterCutoff(3),
      }),
    ],
  },
  {
    // The event and its consequences, recorded after the cutoff: a new line,
    // and a statement valid from a later day.
    id: 'post_event_graph_edge',
    rows: () => [
      row({
        subjectType: 'Account',
        subjectId: 'cto',
        predicate: 'HOLDS',
        objectType: 'Instrument',
        objectId: 'token-x',
        properties: { quantity: '5' },
        recordedAt: afterCutoff(1),
      }),
      row({
        subjectType: 'Account',
        subjectId: 'av',
        predicate: 'CUSTODIED_AT',
        objectType: 'Venue',
        objectId: 'insurer',
        validFrom: '2026-10-15',
        recordedAt: afterCutoff(24),
      }),
    ],
  },
  {
    // Later versions of statements known at the cutoff: a revision and a retraction.
    id: 'later_revision',
    rows: clean => [
      versionOf(clean, 'HOLDS', 'pea', {
        properties: { quantity: '12' },
        recordedAt: afterCutoff(5),
      }),
      versionOf(clean, 'HAS_ASSET_CLASS', 'etf-world', {
        status: 'RETRACTED',
        recordedAt: afterCutoff(6),
      }),
      versionOf(clean, 'HAS_AUTHORIZATION', 'exchange', {
        status: 'OUTDATED',
        validTo: '2026-10-02',
        recordedAt: afterCutoff(7),
      }),
    ],
  },
]

type Reader = ReturnType<typeof createMemoryGraphReader>

/** Every "as known at" question the graph answers. */
const readsAtCutoff = async (reader: Reader) =>
  JSON.stringify({
    exposure: await reader.householdExposure({ knownAt: CUTOFF }),
    reachExchange: await reader.reach({ key: 'Venue:exchange', knownAt: CUTOFF, maxHops: 3 }),
    reachPea: await reader.reach({ key: 'Account:pea', knownAt: CUTOFF, maxHops: 3 }),
    reachPublicWithResearch: await reader.reach({
      key: 'Venue:exchange',
      knownAt: CUTOFF,
      maxHops: 3,
      clock: 'public',
      includeResearch: true,
    }),
    lookThrough: await reader.lookThrough({ knownAt: CUTOFF, maxHops: 3 }),
    historyExchange: (await reader.entityHistory({ key: 'Venue:exchange', knownAt: CUTOFF }))
      ?.edges,
    historyPea: (await reader.entityHistory({ key: 'Account:pea', knownAt: CUTOFF }))?.edges,
    changes: await reader.changesBetween({ from: EARLIER, to: CUTOFF, limit: 100 }),
  })

const honest = (edges: readonly GraphEdgeVersion[]) => createMemoryGraphReader({ edges })

/** MUTANT: a reader that ignores the knowledge clocks (every version looks known, none superseded). */
const ignoresKnowledgeClocks = (edges: readonly GraphEdgeVersion[]) =>
  createMemoryGraphReader({
    edges: edges.map(edge => ({
      ...edge,
      recordedFrom: EARLIER.toISOString(),
      recordedTo: null,
      availableFrom: EARLIER.toISOString(),
      availableTo: null,
    })),
  })

const findLeaks = async (
  createReader: (edges: readonly GraphEdgeVersion[]) => Reader,
  cases: readonly GraphCase[] = CASES
) => {
  const clean = cleanRows()
  const reference = await readsAtCutoff(createReader(toEdgeVersions(clean)))
  const leaks: string[] = []
  for (const graphCase of cases) {
    const base = cleanRows()
    const injected = toEdgeVersions([...base, ...graphCase.rows(base)])
    if ((await readsAtCutoff(createReader(injected))) !== reference) leaks.push(graphCase.id)
  }
  return leaks
}

describe('LEAKAGE CANARIES: graph reads as known at the cutoff', () => {
  it('has a meaningful baseline', async () => {
    const exposure = await honest(toEdgeVersions(cleanRows())).householdExposure({
      knownAt: CUTOFF,
    })
    expect(exposure.accounts.map(account => account.id)).toEqual(['cto', 'pea'])
    expect(exposure.venuesAtRisk).toEqual([])
  })

  for (const graphCase of CASES) {
    it(`${graphCase.id}: every read at the cutoff is unchanged`, async () => {
      expect(await findLeaks(honest, [graphCase])).toEqual([])
    })
  }

  it('bites: a reader ignoring the knowledge clocks is caught on every case', async () => {
    expect(await findLeaks(ignoresKnowledgeClocks)).toEqual(CASES.map(graphCase => graphCase.id))
  })
})
