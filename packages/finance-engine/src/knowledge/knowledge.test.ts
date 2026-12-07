import { describe, expect, it } from 'bun:test'
import {
  decidePromotion,
  detectContradictions,
  retractionCascade,
  type ClaimView,
  type ExtractorQuality,
} from './claims'
import { validateAssertion } from './ontology'
import { jaroWinkler, normaliseName, resolveMention, type EntityRecord } from './resolution'

const claim = (overrides: Partial<ClaimView> = {}): ClaimView => ({
  assertionKey: 'k1',
  version: 1,
  subject: 'LegalEntity:acme',
  predicate: 'DOMICILED_IN',
  object: 'Country:FR',
  value: null,
  validFrom: '2020-01-01',
  validTo: null,
  status: 'REPORTED_CLAIM',
  partition: 'research',
  method: 'llm_extraction',
  independenceGroup: 'news:a',
  episodeId: 'ep-a',
  sourceKind: 'document',
  independence: null,
  extractorVersion: 'x1',
  ...overrides,
})

const quality: ExtractorQuality[] = [
  { extractorVersion: 'x1', predicate: 'DOMICILED_IN', precision: 0.95, sampleSize: 60 },
]

describe('ontology', () => {
  it('accepts a valid authoritative world statement', () => {
    expect(
      validateAssertion({
        subjectType: 'Instrument',
        predicate: 'ISSUED_BY',
        objectType: 'LegalEntity',
        partition: 'world',
        method: 'issuer_file',
        status: 'VERIFIED_FACT',
      })
    ).toEqual([])
  })

  it('keeps LLM output in research and never as a fact there', () => {
    expect(
      validateAssertion({
        subjectType: 'LegalEntity',
        predicate: 'SUPPLIES',
        objectType: 'LegalEntity',
        partition: 'world',
        method: 'llm_extraction',
        status: 'REPORTED_CLAIM',
      })
    ).toContain('llm_outside_research')
    expect(
      validateAssertion({
        subjectType: 'LegalEntity',
        predicate: 'SUPPLIES',
        objectType: 'LegalEntity',
        partition: 'research',
        method: 'llm_extraction',
        status: 'VERIFIED_FACT',
      })
    ).toContain('fact_status_in_research')
    expect(
      validateAssertion(
        {
          subjectType: 'LegalEntity',
          predicate: 'SUPPLIES',
          objectType: 'LegalEntity',
          partition: 'world',
          method: 'llm_extraction',
          status: 'VERIFIED_FACT',
        },
        { promoted: true }
      )
    ).toEqual([])
  })

  it('rejects domain, range and unknown predicates', () => {
    expect(
      validateAssertion({
        subjectType: 'Country',
        predicate: 'ISSUED_BY',
        objectType: 'Currency',
        partition: 'world',
        method: 'curated',
        status: 'VERIFIED_FACT',
      })
    ).toEqual(['domain', 'range'])
    expect(
      validateAssertion({
        subjectType: 'Instrument',
        predicate: 'LIKES',
        objectType: 'Instrument',
        partition: 'world',
        method: 'curated',
        status: 'VERIFIED_FACT',
      })
    ).toEqual(['unknown_predicate'])
  })
})

describe('entity resolution', () => {
  const entities: EntityRecord[] = [
    {
      id: 'lei:969500UP76J52A9OXU27',
      type: 'LegalEntity',
      names: ['TotalEnergies SE'],
      identifiers: [{ scheme: 'LEI', value: '969500UP76J52A9OXU27' }],
    },
    {
      id: 'cik:320193',
      type: 'LegalEntity',
      names: ['Apple Inc.'],
      identifiers: [{ scheme: 'CIK', value: '320193' }],
    },
    { id: 'x:applied', type: 'LegalEntity', names: ['Applied Materials, Inc.'], identifiers: [] },
  ]

  it('normalises legal forms, accents and punctuation', () => {
    expect(normaliseName('Société Générale S.A.')).toBe('SOCIETE GENERALE')
    expect(normaliseName('Apple Inc.')).toBe('APPLE')
  })

  it('reproduces the reference Jaro–Winkler value', () => {
    // MARTHA / MARHTA = 0.961 (Winkler 1990).
    expect(jaroWinkler('MARTHA', 'MARHTA')).toBeCloseTo(0.9611, 3)
  })

  it('matches strong identifiers first, then clear names, and quarantines the rest', () => {
    expect(
      resolveMention(
        {
          type: 'LegalEntity',
          name: 'Total',
          identifiers: [{ scheme: 'LEI', value: '969500UP76J52A9OXU27' }],
        },
        entities
      )
    ).toMatchObject({ kind: 'matched', entityId: 'lei:969500UP76J52A9OXU27', method: 'identifier' })
    expect(resolveMention({ type: 'LegalEntity', name: 'APPLE INC' }, entities)).toMatchObject({
      kind: 'matched',
      entityId: 'cik:320193',
      method: 'name',
    })
    expect(resolveMention({ type: 'LegalEntity', name: 'Banana Republic' }, entities).kind).toBe(
      'new'
    )
    expect(resolveMention({ type: 'LegalEntity', name: 'Appl' }, entities).kind).toBe('ambiguous')
  })

  it('flags strong identifiers that disagree', () => {
    expect(
      resolveMention(
        {
          type: 'LegalEntity',
          name: 'x',
          identifiers: [
            { scheme: 'LEI', value: '969500UP76J52A9OXU27' },
            { scheme: 'CIK', value: '320193' },
          ],
        },
        entities
      ).kind
    ).toBe('conflict')
  })
})

describe('claims', () => {
  it('detects functional and measure contradictions only on overlapping validity', () => {
    const contradictions = detectContradictions([
      claim(),
      claim({ assertionKey: 'k2', object: 'Country:DE' }),
      claim({
        assertionKey: 'k3',
        object: 'Country:IT',
        validFrom: '2010-01-01',
        validTo: '2015-01-01',
      }),
      claim({
        assertionKey: 'w1',
        subject: 'Instrument:etf',
        predicate: 'HOLDS',
        object: 'LegalEntity:acme',
        value: 0.05,
      }),
      claim({
        assertionKey: 'w2',
        subject: 'Instrument:etf',
        predicate: 'HOLDS',
        object: 'LegalEntity:acme',
        value: 0.08,
      }),
    ])
    expect(contradictions.map(item => [item.left, item.right, item.rule])).toEqual([
      ['k1', 'k2', 'functional_conflict'],
      ['w1', 'w2', 'measure_conflict'],
    ])
  })

  it('promotes only corroborated, uncontradicted claims from a measured extractor', () => {
    const lonely = decidePromotion({
      claim: claim(),
      corroborating: [],
      contradictions: [],
      authoritative: [],
      quality,
    })
    expect(lonely.action).toBe('keep')
    const corroborated = decidePromotion({
      claim: claim(),
      corroborating: [
        claim({ assertionKey: 'k1b', independenceGroup: 'filing:sec', episodeId: 'ep-sec' }),
      ],
      contradictions: [],
      authoritative: [],
      quality,
    })
    expect(corroborated).toMatchObject({ action: 'promote', status: 'VERIFIED_FACT' })
    const unmeasured = decidePromotion({
      claim: claim({ extractorVersion: 'x2' }),
      corroborating: [
        claim({ assertionKey: 'k1b', independenceGroup: 'filing:sec', episodeId: 'ep-sec' }),
      ],
      contradictions: [],
      authoritative: [],
      quality,
    })
    expect(unmeasured.action).toBe('keep')
    // Same publisher twice is one source.
    const echo = decidePromotion({
      claim: claim(),
      corroborating: [claim({ assertionKey: 'k1c', episodeId: 'ep-a2' })],
      contradictions: [],
      authoritative: [],
      quality,
    })
    expect(echo.action).toBe('keep')
  })

  it('retracts a claim overruled by an authoritative source', () => {
    const verdict = decidePromotion({
      claim: claim(),
      corroborating: [],
      contradictions: [],
      authoritative: [
        claim({
          assertionKey: 'gleif',
          object: 'Country:NL',
          partition: 'world',
          method: 'registry',
          status: 'AUTHORITATIVE_FACT',
        }),
      ],
      quality,
    })
    expect(verdict.action).toBe('retract')
  })

  it('cascades a retraction through derived statements without touching history', () => {
    const invalidations = retractionCascade(
      ['k1'],
      [
        { dependentKind: 'assertion', dependentId: 'derived', assertionKey: 'k1' },
        { dependentKind: 'thesis', dependentId: 'th-1', assertionKey: 'derived' },
        { dependentKind: 'decision_episode', dependentId: 'ep-9', assertionKey: 'k1' },
        { dependentKind: 'thesis', dependentId: 'th-unrelated', assertionKey: 'k9' },
      ]
    )
    expect(invalidations.map(item => `${item.dependentKind}:${item.dependentId}`).sort()).toEqual([
      'assertion:derived',
      'decision_episode:ep-9',
      'thesis:th-1',
    ])
    expect(invalidations.find(item => item.dependentId === 'th-1')?.path).toEqual([
      'k1',
      'assertion:derived',
      'thesis:th-1',
    ])
  })
})
