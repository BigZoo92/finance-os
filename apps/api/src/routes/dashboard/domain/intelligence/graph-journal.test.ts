import { describe, expect, it } from 'bun:test'
import { buildHouseholdAssertions, type HouseholdFacts } from './graph-journal'

const facts = (overrides: Partial<HouseholdFacts> = {}): HouseholdFacts => ({
  asOf: '2026-10-11',
  episodeId: 'graph:ledger:2026-10-11',
  accounts: [{ id: 'cto', wrapper: 'CTO', venueId: 'ibkr_ie', displayName: 'Compte-titres' }],
  holdings: [
    {
      accountId: 'cto',
      lines: [
        { instrumentId: 'isin:IE00B4L5Y983', quantity: '300' },
        { instrumentId: 'cash:EUR', quantity: '120' },
      ],
    },
  ],
  instruments: [
    {
      id: 'isin:IE00B4L5Y983',
      kind: 'etf',
      name: 'ETF actions monde',
      assetClass: 'unclassified',
      classificationSource: 'inferred',
      isBroadIndex: true,
    },
  ],
  venues: [{ id: 'ibkr_ie', name: 'IBKR', authorization: 'authorized', evidence: 'registre AMF' }],
  recommendations: [
    {
      id: 'ep:BUY',
      episodeId: 'ep',
      action: 'BUY',
      instrumentId: 'isin:IE00B4L5Y983',
      accountId: 'cto',
    },
  ],
  openStatements: [],
  ...overrides,
})

const triples = (assertions: ReturnType<typeof buildHouseholdAssertions>) =>
  assertions.map(
    item => `${item.subjectId} ${item.predicate} ${item.objectId ?? ''} ${item.status}`
  )

describe('household graph assertions', () => {
  it('states the current household facts, without cash and without dates that change daily', () => {
    const assertions = buildHouseholdAssertions(facts())
    expect(triples(assertions)).toEqual([
      'cto IS_WRAPPER CTO AUTHORITATIVE_FACT',
      'cto CUSTODIED_AT ibkr_ie AUTHORITATIVE_FACT',
      'cto HOLDS isin:IE00B4L5Y983 AUTHORITATIVE_FACT',
      'isin:IE00B4L5Y983 HAS_ASSET_CLASS unclassified HYPOTHESIS',
      'ibkr_ie HAS_AUTHORIZATION authorized VERIFIED_FACT',
      'ep RECOMMENDS ep:BUY AUTHORITATIVE_FACT',
      'ep:BUY CONCERNS isin:IE00B4L5Y983 AUTHORITATIVE_FACT',
      'ep:BUY IN_ACCOUNT cto AUTHORITATIVE_FACT',
    ])
    expect(assertions.every(item => item.validFrom === undefined)).toBe(true)
    expect(assertions.find(item => item.predicate === 'HOLDS')?.properties).toEqual({
      quantity: '300',
    })
  })

  it('closes what is no longer true: a sold position, a changed class, a changed status', () => {
    const open = [
      {
        subjectType: 'Account',
        subjectId: 'cto',
        predicate: 'HOLDS',
        objectType: 'Instrument',
        objectId: 'isin:SOLD',
      },
      {
        subjectType: 'Instrument',
        subjectId: 'isin:IE00B4L5Y983',
        predicate: 'HAS_ASSET_CLASS',
        objectType: 'AssetClass',
        objectId: 'unclassified',
      },
      {
        subjectType: 'Venue',
        subjectId: 'ibkr_ie',
        predicate: 'HAS_AUTHORIZATION',
        objectType: 'RegulatoryStatus',
        objectId: 'unknown',
      },
      {
        subjectType: 'Account',
        subjectId: 'cto',
        predicate: 'HOLDS',
        objectType: 'Instrument',
        objectId: 'isin:IE00B4L5Y983',
      },
    ]
    const assertions = buildHouseholdAssertions(
      facts({
        instruments: [
          {
            id: 'isin:IE00B4L5Y983',
            kind: 'etf',
            name: 'ETF actions monde',
            assetClass: 'equity',
            classificationSource: 'owner',
            isBroadIndex: true,
          },
        ],
        openStatements: open,
      })
    )
    const closed = assertions.filter(item => item.status === 'OUTDATED')
    expect(
      closed.map(item => `${item.subjectId} ${item.predicate} ${item.objectId} ${item.validTo}`)
    ).toEqual([
      'cto HOLDS isin:SOLD 2026-10-11',
      'isin:IE00B4L5Y983 HAS_ASSET_CLASS unclassified 2026-10-11',
      'ibkr_ie HAS_AUTHORIZATION unknown 2026-10-11',
    ])
    expect(
      assertions.find(item => item.predicate === 'HAS_ASSET_CLASS' && item.status !== 'OUTDATED')
    ).toMatchObject({
      objectId: 'equity',
      status: 'VERIFIED_FACT',
      method: 'owner',
    })
  })
})
