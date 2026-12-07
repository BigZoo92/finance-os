import type { GraphStatusDto } from '@finance-os/api-contract/intelligence'
import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '@/lib/api'
import {
  changesWindow,
  createEntityNamer,
  endOfParisDay,
  formatQuantity,
  graphFailureOf,
  groupEntitiesByType,
  groupReachByHops,
  normalizeInstant,
  parisDayOf,
  predicateLabel,
  statementView,
  venueAuthorizationView,
} from './graph'

const entity = (type: string, id: string, name: string | null = null) => ({
  key: `${type}:${id}`,
  type,
  id,
  name,
})

const ENTITIES: GraphStatusDto['entities'] = [
  entity('Account', 'demo-crypto', 'Portefeuille crypto'),
  entity('Account', 'demo-livret-a', 'Livret A'),
  entity('Instrument', 'crypto:USDX', 'Stablecoin USDX (fictif)'),
  entity('Instrument', 'crypto:BTC', 'Bitcoin'),
  entity('Recommendation', 'demo-2026-10:MOVE:demo-crypto:crypto:USDX'),
  entity('Recommendation', 'demo-2026-10:PARK:demo-livret-a:-'),
  entity('DecisionEpisode', '3f2a9c1e-0b7d-4c55-9a51-0d6f3c1a2b44'),
  entity('Wrapper', 'CRYPTO'),
  entity('AssetClass', 'stablecoin'),
  entity('RegulatoryStatus', 'struck_off'),
  entity('Venue', 'demo-platform-c', 'Plateforme C (fictive)'),
  entity('Thesis', 'th-1'),
]

describe('instants', () => {
  it('normalizes a URL instant to UTC and refuses anything else', () => {
    expect(normalizeInstant('2026-09-15T23:59:59+02:00')).toBe('2026-09-15T21:59:59.000Z')
    expect(normalizeInstant('2026-10-01T07:00Z')).toBe('2026-10-01T07:00:00.000Z')
    expect(normalizeInstant('yesterday')).toBeUndefined()
    expect(normalizeInstant('2026-10-01')).toBeUndefined()
    expect(normalizeInstant('2026-13-45T00:00:00Z')).toBeUndefined()
  })

  it('reads a chosen day at its end in Paris, summer and winter time', () => {
    expect(endOfParisDay('2026-09-15')).toBe('2026-09-15T21:59:59.000Z')
    expect(endOfParisDay('2026-12-15')).toBe('2026-12-15T22:59:59.000Z')
    expect(endOfParisDay('15/09/2026')).toBeNull()
  })

  it('gives the Paris calendar day of an instant', () => {
    expect(parisDayOf('2026-10-01T07:00:00.000Z')).toBe('2026-10-01')
    expect(parisDayOf('2026-10-01T23:30:00.000Z')).toBe('2026-10-02')
    expect(parisDayOf('')).toBeNull()
  })

  it('ends the changes window at the effective instant, unknown until that instant is', () => {
    expect(changesWindow({ anchor: '2026-10-01T07:00:00.000Z', days: 30 })).toEqual({
      from: '2026-09-01T07:00:00.000Z',
      to: '2026-10-01T07:00:00.000Z',
    })
    expect(changesWindow({ anchor: undefined, days: 30 })).toBeNull()
  })
})

describe('vocabulary', () => {
  it('names predicates in French and keeps an unknown one readable', () => {
    expect(predicateLabel('HOLDS')).toBe('détient')
    expect(predicateLabel('CUSTODIED_AT')).toBe('conservé chez')
    expect(predicateLabel('IN_ACCOUNT')).toBe('dans le compte')
    expect(predicateLabel('SUPPORTS_THESIS')).toBe('supports thesis')
  })

  it('never presents a venue without authorization as authorized', () => {
    expect(venueAuthorizationView(null)).toEqual({ label: 'Statut inconnu', tone: 'attention' })
    expect(venueAuthorizationView('suspended').label).toBe('Statut inconnu')
    expect(venueAuthorizationView('struck_off')).toEqual({ label: 'Radiée', tone: 'negative' })
  })

  it('formats quantities as numbers, never as amounts', () => {
    expect(formatQuantity('0.05')).toBe('0,05')
    expect(formatQuantity('950')).toBe('950')
    expect(formatQuantity('n/a')).toBe('n/a')
    expect(formatQuantity(null)).toBeNull()
  })

  it('recognises the graph answers the owner can act on', () => {
    const failure = (status: number, code?: string) =>
      new ApiRequestError({
        message: 'x',
        status,
        url: '/x',
        path: '/x',
        ...(code ? { code } : {}),
      })
    expect(graphFailureOf(failure(503, 'GRAPH_PROJECTION_DISABLED'))).toBe('disabled')
    expect(graphFailureOf(failure(503, 'GRAPH_UNAVAILABLE'))).toBe('unavailable')
    expect(graphFailureOf(failure(404, 'NOT_FOUND'))).toBe('not_found')
    expect(graphFailureOf(failure(500))).toBeNull()
    expect(graphFailureOf(new Error('boom'))).toBeNull()
  })
})

describe('entity names', () => {
  const nameOf = createEntityNamer(ENTITIES)

  it('uses the stated name, then the web vocabulary of the type', () => {
    expect(nameOf({ type: 'Venue', id: 'demo-platform-c' })).toBe('Plateforme C (fictive)')
    expect(nameOf({ type: 'Wrapper', id: 'CRYPTO' })).toBe('Crypto')
    expect(nameOf({ type: 'AssetClass', id: 'stablecoin' })).toBe('Stablecoins')
    expect(nameOf({ type: 'RegulatoryStatus', id: 'struck_off' })).toBe('Radiée')
    expect(nameOf({ type: 'DecisionEpisode', id: '3f2a9c1e-0b7d-4c55-9a51-0d6f3c1a2b44' })).toBe(
      'Décision 3f2a9c1e'
    )
    expect(nameOf({ type: 'Thesis', id: 'th-1' })).toBe('th-1')
  })

  it('reads a meta-comparison candidate as its kind, resource and tranche, never a raw id', () => {
    expect(nameOf({ type: 'Recommendation', id: 'demo-2026-10:meta:STAGED_PLAN:surplus:0' })).toBe(
      'Plan étalé, surplus, tranche 1, décision demo-2026-10'
    )
    expect(nameOf({ type: 'Recommendation', id: 'demo-2026-10:meta:KEEP_CASH:surplus:2' })).toBe(
      'Garder les liquidités, surplus, tranche 3, décision demo-2026-10'
    )
  })

  it('reads a recommendation as its action and what it concerns', () => {
    expect(
      nameOf({ type: 'Recommendation', id: 'demo-2026-10:MOVE:demo-crypto:crypto:USDX' })
    ).toBe('Déplacer Stablecoin USDX (fictif), décision demo-2026-10')
    expect(nameOf({ type: 'Recommendation', id: 'demo-2026-10:PARK:demo-livret-a:-' })).toBe(
      'Placer en épargne Livret A, décision demo-2026-10'
    )
    expect(nameOf({ type: 'Recommendation', id: 'odd-id' })).toBe('Recommandation odd-id')
  })

  it('groups the index by type, known types first, filtered by name', () => {
    const groups = groupEntitiesByType(ENTITIES, nameOf)
    expect(groups.map(group => group.label)).toEqual([
      'Comptes',
      'Plateformes',
      'Instruments',
      'Recommandations',
      'Décisions',
      'Enveloppes',
      'Classes d’actifs',
      'Statuts réglementaires',
      'Thesis',
    ])
    expect(groups[2]?.items.map(item => item.label)).toEqual([
      'Bitcoin',
      'Stablecoin USDX (fictif)',
    ])

    const filtered = groupEntitiesByType(ENTITIES, nameOf, '  usdx ')
    expect(filtered.map(group => group.items.map(item => item.key))).toEqual([
      ['Instrument:crypto:USDX'],
      ['Recommendation:demo-2026-10:MOVE:demo-crypto:crypto:USDX'],
    ])
  })

  it('groups the reach by distance and states a holding with its quantity', () => {
    expect(
      groupReachByHops([
        { key: 'Instrument:crypto:BTC', type: 'Instrument', id: 'crypto:BTC', hops: 2 },
        { key: 'Account:demo-crypto', type: 'Account', id: 'demo-crypto', hops: 1 },
      ]).map(group => [group.hops, group.items.map(item => item.id)])
    ).toEqual([
      [1, ['demo-crypto']],
      [2, ['crypto:BTC']],
    ])
    expect(
      statementView(
        {
          assertionId: 9,
          version: 1,
          predicate: 'HOLDS',
          subject: { type: 'Account', id: 'demo-crypto' },
          object: { type: 'Instrument', id: 'crypto:BTC' },
          status: 'AUTHORITATIVE_FACT',
          method: 'ledger',
          confidence: null,
          validFrom: null,
          validTo: null,
          recordedFrom: '2026-09-01T06:00:00.000Z',
          recordedTo: null,
          episodeId: 'decision:demo-2026-09',
          properties: { quantity: '0.05' },
          change: 'added',
        },
        nameOf
      )
    ).toEqual({
      subject: 'Portefeuille crypto',
      predicate: 'détient',
      object: 'Bitcoin',
      quantity: '0,05',
    })
  })
})
