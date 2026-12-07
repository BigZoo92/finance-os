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

  it('drops a version whose public time was corrected from the public clock, not from history', () => {
    nextId = 0
    // A real case (Broadcom 10-Q dated 2026-09-10): first read public at 17:56Z, corrected to
    // 21:56Z by a version that changes nothing else.
    const event = {
      assertionKey: 'ev',
      predicate: 'AFFECTS',
      subjectType: 'Event',
      subjectId: 'event:sec:10q',
      objectType: 'LegalEntity',
      objectId: 'cik:0001730168',
      properties: { form: '10-Q', eventType: 'quarterly_report' },
      validFrom: '2026-08-02',
      status: 'AUTHORITATIVE_FACT' as const,
      partition: 'world' as const,
    }
    const edges = toEdgeVersions([
      row({
        ...event,
        availableAt: at('2026-09-09T17:56:42Z'),
        recordedAt: at('2026-10-23T12:19:50Z'),
      }),
      row({
        ...event,
        // Same content, keys in another order.
        properties: { eventType: 'quarterly_report', form: '10-Q' },
        version: 2,
        supersedesId: 1,
        availableAt: at('2026-09-09T21:56:42Z'),
        recordedAt: at('2026-10-23T12:58:00Z'),
      }),
    ])
    expect(edges.map(edge => [edge.availableFrom, edge.availableTo])).toEqual([
      ['2026-09-09T17:56:42.000Z', '2026-09-09T17:56:42.000Z'],
      ['2026-09-09T21:56:42.000Z', null],
    ])
    const between = at('2026-09-09T19:00:00Z')
    expect(edgesAsKnownAt(edges, between, { clock: 'public' })).toHaveLength(0)
    expect(edgesAsKnownAt(edges, at('2026-09-09T22:00:00Z'), { clock: 'public' })).toHaveLength(1)
    // Recorded clock: between the two recordings Finance-OS held the first reading.
    expect(
      edgesAsKnownAt(edges, at('2026-10-23T12:30:00Z')).map(edge => edge.availableFrom)
    ).toEqual(['2026-09-09T17:56:42.000Z'])

    // A successor that changes the content keeps the earlier version public until it is.
    const retracted = toEdgeVersions([
      row({
        ...event,
        availableAt: at('2026-09-09T17:56:42Z'),
        recordedAt: at('2026-10-01T00:00:00Z'),
      }),
      row({
        ...event,
        status: 'RETRACTED',
        version: 2,
        supersedesId: 1,
        availableAt: at('2026-09-20T00:00:00Z'),
        recordedAt: at('2026-10-02T00:00:00Z'),
      }),
    ])
    expect(retracted[0]?.availableTo).toBe('2026-09-20T00:00:00.000Z')
    expect(edgesAsKnownAt(retracted, between, { clock: 'public' })).toHaveLength(1)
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
