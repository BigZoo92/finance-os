import { describe, expect, it } from 'bun:test'
import {
  collectValuationItems,
  type ValuationAssetRow,
  type ValuationInternalPositionRow,
} from './collect-valuation-items'

const asset = (assetId: number): ValuationAssetRow => ({
  assetId,
  assetType: 'investment',
  origin: 'provider',
  source: 'banking',
  provider: 'powens',
  name: `Compte ${assetId}`,
  currency: 'EUR',
  valuation: '5230.50',
  valuationAsOf: new Date('2026-03-02T07:00:00.000Z'),
  enabled: true,
})

const position = (
  positionId: number,
  assetId: number | null,
  overrides: Partial<ValuationInternalPositionRow> = {}
): ValuationInternalPositionRow => ({
  positionId,
  positionKey: `p${positionId}`,
  assetId,
  source: 'banking',
  provider: 'powens',
  name: `Ligne ${positionId}`,
  currency: 'EUR',
  quantity: '9',
  costBasis: '4000',
  costBasisSource: 'provider',
  currentValue: '4970.70',
  lastKnownValue: '4970.70',
  closedAt: null,
  valuedAt: null,
  ...overrides,
})

const collect = (positions: ValuationInternalPositionRow[]) =>
  collectValuationItems({
    assets: [asset(1)],
    externalPositions: [],
    internalPositions: positions,
    instrumentIdentities: [],
  })

describe('collectValuationItems', () => {
  it('counts an account bridged to its lines once, through the asset', () => {
    const items = collect([position(10, 1), position(11, 1, { quantity: '259.8' })])
    expect(items.map(item => [item.itemKey, item.nativeValue])).toEqual([['asset:1', 5230.5]])
  })

  it('grafts a single bridged position but not one line of a multi-line account', () => {
    expect(collect([position(10, 1)])[0]).toMatchObject({ quantity: 9, costBasis: 4000 })
    expect(collect([position(10, 1), position(11, 1)])[0]).toMatchObject({
      quantity: null,
      costBasis: null,
      costBasisSource: 'unknown',
    })
  })
})
