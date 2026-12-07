import { describe, expect, it } from 'vitest'
import type { DashboardSummaryResponse } from '../dashboard-types'
import { getDemoDashboardSummary } from '../demo-data'
import {
  getPositionAssetClass,
  getPositionIsin,
  getUnpositionedPowensInvestmentAssets,
  groupBridgedPositionsByAssetId,
  type PowensInvestmentAsset,
  sumPowensInvestmentAssetValuations,
} from './powens-investment-assets'
import { buildInvestmentsViewModel } from './view-model'

type DashboardAsset = DashboardSummaryResponse['assets'][number]
type DashboardPosition = DashboardSummaryResponse['positions'][number]

const createAsset = (overrides: Partial<DashboardAsset>): DashboardAsset => ({
  assetId: 1,
  type: 'investment',
  origin: 'provider',
  source: 'banking',
  provider: 'powens',
  providerConnectionId: 'connection-1',
  providerInstitutionName: 'Trade Republic',
  powensConnectionId: 'connection-1',
  powensAccountId: 'account-1',
  name: 'PEA Trade Republic',
  currency: 'EUR',
  valuation: 1234.56,
  valuationAsOf: '2026-05-12T08:00:00.000Z',
  valueBase: 1234.56,
  valuationStatus: 'priced',
  enabled: true,
  metadata: null,
  ...overrides,
})

const createPowensInvestmentAsset = (
  overrides: Partial<DashboardAsset> = {}
): PowensInvestmentAsset => ({
  ...createAsset({ ...overrides, provider: 'powens' }),
  provider: 'powens',
})

const createPosition = (overrides: Partial<DashboardPosition>): DashboardPosition => ({
  positionId: 1,
  positionKey: 'position-1',
  assetId: 1,
  powensAccountId: 'account-1',
  powensConnectionId: 'connection-1',
  source: 'banking',
  provider: 'powens',
  providerConnectionId: 'connection-1',
  providerPositionId: 'provider-position-1',
  assetName: 'PEA Trade Republic',
  accountName: 'PEA Trade Republic',
  name: 'ETF Monde',
  currency: 'EUR',
  quantity: 1,
  costBasis: null,
  costBasisSource: 'unknown',
  currentValue: 1234.56,
  lastKnownValue: null,
  openedAt: null,
  closedAt: null,
  valuedAt: null,
  lastSyncedAt: null,
  valueBase: 1234.56,
  valuationStatus: 'priced',
  enabled: true,
  metadata: null,
  ...overrides,
})

describe('powens investment assets', () => {
  it('keeps active Powens investment assets that do not have detailed positions yet', () => {
    const assets = [
      createAsset({ assetId: 1, name: 'PEA Trade Republic' }),
      createAsset({ assetId: 2, type: 'cash', name: 'Compte courant' }),
      createAsset({ assetId: 3, provider: 'ibkr', name: 'IBKR' }),
      createAsset({ assetId: 4, enabled: false, name: 'PEA ferme' }),
    ]

    expect(getUnpositionedPowensInvestmentAssets({ assets, positions: [] })).toEqual([assets[0]])
  })

  it('drops Powens investment assets that already have active detailed positions', () => {
    const assets = [createAsset({ assetId: 1 }), createAsset({ assetId: 2 })]
    const positions = [createPosition({ assetId: 1 })]

    expect(getUnpositionedPowensInvestmentAssets({ assets, positions })).toEqual([assets[1]])
  })

  it('reads the ISIN and asset class the worker stored on a mirrored line', () => {
    const line = createPosition({
      metadata: { isin: 'LU1681043599', instrumentKind: 'etf', assetClass: 'etf' },
    })
    expect(getPositionIsin(line)).toBe('LU1681043599')
    expect(getPositionAssetClass(line)).toBe('etf')
    expect(getPositionIsin(createPosition({ metadata: { isin: null } }))).toBeNull()
    expect(getPositionAssetClass(createPosition({ metadata: { assetClass: 'magic' } }))).toBe(
      'unknown'
    )
  })

  it('groups open bridged lines by account asset', () => {
    const grouped = groupBridgedPositionsByAssetId([
      createPosition({ positionId: 1, assetId: 1 }),
      createPosition({ positionId: 2, assetId: 1 }),
      createPosition({ positionId: 3, assetId: 2, enabled: false }),
      createPosition({ positionId: 4, assetId: null }),
    ])
    expect([...grouped.entries()].map(([assetId, lines]) => [assetId, lines.length])).toEqual([
      [1, 2],
    ])
  })

  it('lists PEA lines with their ISIN and value instead of the opaque account row', () => {
    const summary = getDemoDashboardSummary('30d')
    summary.assets = [createAsset({ assetId: 1, valuation: 5230.5, valueBase: 5230.5 })]
    summary.positions = [
      createPosition({
        positionId: 10,
        name: 'AMUNDI MSCI WORLD',
        currentValue: 4970.7,
        // Bridged lines are valued through their asset: no base value of their own.
        valueBase: null,
        valuationStatus: null,
        metadata: { isin: 'LU1681043599', instrumentKind: 'etf', assetClass: 'etf' },
      }),
      createPosition({
        positionId: 11,
        name: 'Liquidités',
        currentValue: 259.8,
        valueBase: null,
        valuationStatus: null,
        metadata: { isin: null, instrumentKind: 'cash', assetClass: 'cash' },
      }),
    ]
    const model = buildInvestmentsViewModel({
      summary,
      externalPositions: [],
      externalBundle: null,
    })
    expect(model.positions.map(row => [row.asset, row.symbol, row.assetClass, row.value])).toEqual([
      ['AMUNDI MSCI WORLD', 'LU1681043599', 'etf', 4970.7],
      ['Liquidités', null, 'cash', 259.8],
    ])
    expect(model.totalKnownValue).toBeCloseTo(5230.5)
  })

  it('sums only finite valuations', () => {
    expect(
      sumPowensInvestmentAssetValuations([
        createPowensInvestmentAsset({ valuation: 100 }),
        createPowensInvestmentAsset({ valuation: Number.NaN }),
        createPowensInvestmentAsset({ valuation: 50.25 }),
      ])
    ).toBe(150.25)
  })
})
