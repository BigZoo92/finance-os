import { describe, expect, it } from 'bun:test'
import { createTimeSeriesMomentumForecaster } from '../../forecast/market/models/challengers'
import { createReferenceForecaster } from '../../forecast/market/models/reference'
import { createShortHistoryForecaster } from '../../forecast/market/models/short-history'
import { createMarketIndex } from '../../market/panel'
import { createSyntheticMarket, weekdaySessions } from '../../market/synthetic'
import {
  aggregateByInstrument,
  decisionHorizonOf,
  modelViewsFrom,
  panelCorrelation,
  proxiesFor,
  satelliteSignals,
  vehiclesFromPanel,
} from './inputs'

const store = createSyntheticMarket({
  seed: 12,
  start: '2015-01-01',
  sessions: 2600,
  estrPercent: 2,
  instruments: [
    { id: 'WORLD', annualDrift: 0.3 },
    { id: 'BONDS', assetClass: 'bond', annualVolatility: 0.05 },
  ],
})
const end = weekdaySessions('2015-01-01', 2600).at(-1) as string
const panel = createMarketIndex(store).panelAt(`${end}T21:00:00.000Z`, 'replay')
const request = { panel, instrumentIds: ['WORLD', 'BONDS'], seed: 3 }
const forecasts = [
  { sessions: 63, label: '63s' as const },
  { sessions: 252, label: '252s' as const },
].flatMap(horizon => [
  ...createReferenceForecaster().forecast({ ...request, horizon }),
  ...createTimeSeriesMomentumForecaster().forecast({ ...request, horizon }),
])

describe('meta engine inputs', () => {
  it('maps listed and crypto horizons onto the decision horizons', () => {
    expect(['63s', '90d', '252s', '365d', '21s'].map(decisionHorizonOf)).toEqual([
      '3m',
      '3m',
      '1y',
      '1y',
      null,
    ])
  })

  it('aggregates to the reference until a model is promoted', () => {
    const shadow = aggregateByInstrument(
      forecasts,
      new Map([['market.trend.tsmom_12m@252s', 'SHADOW']])
    )
    const world = shadow.get('WORLD')?.get('1y')
    expect(world?.alphaTiltWeight).toBe(0)
    expect(world?.aggregate).toEqual(world?.reference as NonNullable<typeof world>['reference'])
    const promoted = aggregateByInstrument(
      forecasts,
      new Map([['market.trend.tsmom_12m@252s', 'PROMOTED']])
    )
    expect(promoted.get('WORLD')?.get('1y')?.alphaTiltWeight).toBeCloseTo(0.2, 12)
    expect(promoted.get('WORLD')?.get('3m')?.alphaTiltWeight).toBe(0)
  })

  it('estimates a valid correlation matrix from common sessions', () => {
    const { instrumentIds, matrix } = panelCorrelation(panel, ['WORLD', 'BONDS'])
    expect(instrumentIds).toEqual(['WORLD', 'BONDS'])
    expect(matrix[0]?.[0]).toBe(1)
    expect(Math.abs(matrix[0]?.[1] as number)).toBeLessThan(0.2)
    expect(matrix[0]?.[1]).toBeCloseTo(matrix[1]?.[0] as number, 12)
  })

  it('lists vehicles with their wrappers and proxies lines without forecasts', () => {
    const vehicles = vehiclesFromPanel(panel)
    expect(vehicles.find(vehicle => vehicle.instrumentId === 'WORLD')?.wrappers).toEqual([
      'PEA',
      'CTO',
    ])
    const proxies = proxiesFor(
      [
        {
          accountId: 'cto',
          instrumentId: 'isin:STOCK',
          name: 'Une action',
          isin: null,
          assetClass: 'equity',
          isBroadIndex: false,
          peaEligible: false,
          quantity: 1,
          valueEur: 1000,
          costBasisEur: 900,
          unitPriceEur: 1000,
          priceAsOf: end,
        },
      ],
      aggregateByInstrument(forecasts, new Map()),
      panel
    )
    expect(proxies.get('isin:STOCK')).toEqual({ proxyId: 'WORLD', extraAnnualVolatility: 0.25 })
  })

  it('lets a signal act only after a strategy promotion, never after a forecast promotion alone', () => {
    const forecastPromoted = satelliteSignals(
      forecasts,
      new Map([['market.trend.tsmom_12m@252s', 'PROMOTED']]),
      new Map(),
      0
    )
    expect(forecastPromoted.promoted).toHaveLength(0)
    expect(forecastPromoted.shadow.length).toBeGreaterThan(0)
    const strategyPromoted = satelliteSignals(
      forecasts,
      new Map(),
      new Map([['market.trend.tsmom_12m', 'PROMOTED']]),
      0
    )
    expect(strategyPromoted.promoted.length).toBeGreaterThan(0)
  })

  it('builds one challenger view per model and horizon label, with its own evidence', () => {
    const views = modelViewsFrom(forecasts, new Map([['market.trend.tsmom_12m@252s', 'SHADOW']]))
    // The reference is never a challenger view.
    expect(views.map(view => view.modelId)).toEqual([
      'market.trend.tsmom_12m@252s',
      'market.trend.tsmom_12m@63s',
    ])
    expect(views.map(view => view.evidenceLevel)).toEqual(['SHADOW', 'NONE'])
    const yearly = views[0]?.distributions.get('WORLD')
    expect([...(yearly?.keys() ?? [])]).toEqual(['1y'])
    expect(views[1]?.distributions.get('BONDS')?.has('3m')).toBe(true)
  })

  it('falls back to the short-history reference on one year of history, and says so', () => {
    const youngStore = createSyntheticMarket({
      seed: 13,
      start: '2025-01-01',
      sessions: 270,
      estrPercent: 2,
      instruments: [{ id: 'NEWETF', annualDrift: 0.05 }],
    })
    const youngEnd = weekdaySessions('2025-01-01', 270).at(-1) as string
    const youngPanel = createMarketIndex(youngStore).panelAt(`${youngEnd}T21:00:00.000Z`, 'replay')
    const youngRequest = { panel: youngPanel, instrumentIds: ['NEWETF'], seed: 3 }
    const young = [
      { sessions: 63, label: '63s' as const },
      { sessions: 252, label: '252s' as const },
    ].flatMap(horizon => [
      ...createReferenceForecaster().forecast({ ...youngRequest, horizon }),
      ...createShortHistoryForecaster().forecast({ ...youngRequest, horizon }),
    ])
    const aggregated = aggregateByInstrument(young, new Map())
    const yearly = aggregated.get('NEWETF')?.get('1y')
    expect(yearly?.history).toBe('short')
    expect(yearly?.members.map(member => member.modelId)).toEqual(['market.m0s.short_history'])
    // A reference is never a challenger's view nor a satellite signal.
    expect(modelViewsFrom(young, new Map())).toEqual([])
    expect(satelliteSignals(young, new Map(), new Map()).shadow).toEqual([])
    // With M0 present, a stale short-history forecast is ignored.
    const mixed = aggregateByInstrument(
      [...forecasts, ...young.map(row => ({ ...row, instrumentId: 'WORLD' }))],
      new Map()
    )
    expect(mixed.get('WORLD')?.get('1y')?.history).toBeUndefined()
    expect(
      mixed
        .get('WORLD')
        ?.get('1y')
        ?.members.map(member => member.modelId)
    ).not.toContain('market.m0s.short_history')
  })
})
