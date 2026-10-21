import { describe, expect, it } from 'bun:test'
import {
  assembleExposure,
  changeKindOf,
  edgesAsKnownAt,
  reachOf,
  toEdgeVersions,
  type JournalAssertionRow,
} from './model'

let nextId = 0
const row = (
  input: Partial<JournalAssertionRow> &
    Pick<
      JournalAssertionRow,
      | 'assertionKey'
      | 'predicate'
      | 'subjectType'
      | 'subjectId'
      | 'objectType'
      | 'objectId'
      | 'recordedAt'
    >
): JournalAssertionRow => ({
  id: (nextId += 1),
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

describe('temporal graph model', () => {
  it('closes each version when the next one is recorded, and filters by known and valid time', () => {
    nextId = 0
    const rows = [
      row({
        assertionKey: 'h',
        predicate: 'HOLDS',
        subjectType: 'Account',
        subjectId: 'pea',
        objectType: 'Instrument',
        objectId: 'etf',
        properties: { quantity: '10' },
        recordedAt: at('2026-09-01T08:00:00Z'),
      }),
      row({
        assertionKey: 'h',
        version: 2,
        predicate: 'HOLDS',
        subjectType: 'Account',
        subjectId: 'pea',
        objectType: 'Instrument',
        objectId: 'etf',
        properties: { quantity: '10' },
        validTo: '2026-10-01',
        status: 'OUTDATED',
        supersedesId: 1,
        recordedAt: at('2026-10-01T08:00:00Z'),
      }),
    ]
    const edges = toEdgeVersions(rows)
    expect(edges[0]?.recordedTo).toBe('2026-10-01T08:00:00.000Z')
    expect(edges[1]?.recordedTo).toBeNull()
    expect(edges.map(changeKindOf)).toEqual(['added', 'ended'])

    // Known on 15 September: held. Known on 2 October: the line ended on 1 October.
    expect(edgesAsKnownAt(edges, at('2026-09-15T00:00:00Z'))).toHaveLength(1)
    expect(edgesAsKnownAt(edges, at('2026-10-02T00:00:00Z'))).toHaveLength(0)
    // Before anything was recorded, nothing is known (no look-ahead).
    expect(edgesAsKnownAt(edges, at('2026-08-31T00:00:00Z'))).toHaveLength(0)
  })

  it('finds venues at risk and unclassified holdings, and reaches by hops', () => {
    nextId = 0
    const recordedAt = at('2026-09-01T08:00:00Z')
    const edges = toEdgeVersions([
      row({
        assertionKey: 'c',
        predicate: 'CUSTODIED_AT',
        subjectType: 'Account',
        subjectId: 'cto',
        objectType: 'Venue',
        objectId: 'x',
        recordedAt,
      }),
      row({
        assertionKey: 'a',
        predicate: 'HAS_AUTHORIZATION',
        subjectType: 'Venue',
        subjectId: 'x',
        objectType: 'RegulatoryStatus',
        objectId: 'unknown',
        properties: { name: 'Plateforme X' },
        status: 'REPORTED_CLAIM',
        recordedAt,
      }),
      row({
        assertionKey: 'h',
        predicate: 'HOLDS',
        subjectType: 'Account',
        subjectId: 'cto',
        objectType: 'Instrument',
        objectId: 'tok',
        recordedAt,
      }),
      row({
        assertionKey: 'k',
        predicate: 'HAS_ASSET_CLASS',
        subjectType: 'Instrument',
        subjectId: 'tok',
        objectType: 'AssetClass',
        objectId: 'crypto',
        status: 'HYPOTHESIS',
        recordedAt,
      }),
    ])
    const exposure = assembleExposure({ knownAt: at('2026-09-02T00:00:00Z'), edges })
    expect(exposure.venuesAtRisk).toEqual([
      { venueId: 'x', authorization: 'unknown', accountIds: ['cto'], instrumentIds: ['tok'] },
    ])
    expect(exposure.unclassifiedInstrumentIds).toEqual(['tok'])
    expect(exposure.accounts[0]?.venue).toMatchObject({
      name: 'Plateforme X',
      evidenceStatus: 'REPORTED_CLAIM',
    })
    // A venue with no authorisation statement is unknown, never presumed authorised.
    const unregistered = edges.filter(edge => edge.predicate !== 'HAS_AUTHORIZATION')
    expect(
      assembleExposure({ knownAt: at('2026-09-02T00:00:00Z'), edges: unregistered }).venuesAtRisk
    ).toEqual([
      { venueId: 'x', authorization: 'unknown', accountIds: ['cto'], instrumentIds: ['tok'] },
    ])
    expect(reachOf(edges, 'Venue:x', 2)).toEqual([
      { key: 'Account:cto', type: 'Account', id: 'cto', hops: 1 },
      { key: 'RegulatoryStatus:unknown', type: 'RegulatoryStatus', id: 'unknown', hops: 1 },
      { key: 'Instrument:tok', type: 'Instrument', id: 'tok', hops: 2 },
    ])
  })
})
