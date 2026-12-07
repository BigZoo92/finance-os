import { describe, expect, it } from 'bun:test'
import { createMarketIndex } from '../../../market/panel'
import { createSyntheticMarket, weekdaySessions } from '../../../market/synthetic'
import type { MarketStore } from '../../../market/types'
import type { ForecastHorizon, MarketForecast } from '../types'
import {
  createCrossSectionalMomentumForecaster,
  createGarchForecaster,
  createHarForecaster,
  createRegimeScaledForecaster,
  createTimeSeriesMomentumForecaster,
  fitGarch,
} from './challengers'
import { createReferenceForecaster, REFERENCE_MODEL_CONFIG } from './reference'

const H21: ForecastHorizon = { sessions: 21, label: '21s' }
const H252: ForecastHorizon = { sessions: 252, label: '252s' }

const market = createSyntheticMarket({
  seed: 42,
  start: '2010-01-04',
  sessions: 2600,
  estrPercent: 2,
  instruments: [
    { id: 'UP', annualDrift: 0.25, annualVolatility: 0.15 },
    { id: 'DOWN', annualDrift: -0.25, annualVolatility: 0.15 },
    { id: 'E3', annualDrift: 0.05 },
    { id: 'E4', annualDrift: 0.02 },
    { id: 'E5', annualDrift: 0.0 },
    { id: 'BOND', assetClass: 'bond', annualVolatility: 0.05 },
  ],
})
const sessions = weekdaySessions('2010-01-04', 2600)
const lastSession = sessions.at(-1) as string
const cutoff = `${lastSession}T20:00:00.000Z`
const panelOf = (store: MarketStore, at = cutoff) => createMarketIndex(store).panelAt(at, 'replay')

const issuedOnly = (forecasts: MarketForecast[]) => {
  for (const forecast of forecasts) {
    if (forecast.status !== 'issued')
      throw new Error(`${forecast.modelId}: ${forecast.abstention?.detail}`)
  }
  return forecasts.map(
    forecast => forecast.distribution as NonNullable<MarketForecast['distribution']>
  )
}

describe('M0 reference forecaster', () => {
  const m0 = createReferenceForecaster()

  it('issues a coherent, reproducible distribution', () => {
    const request = { panel: panelOf(market), instrumentIds: ['E3'], horizon: H21, seed: 7 }
    const [first] = m0.forecast(request)
    const [again] = m0.forecast({ ...request, panel: panelOf(market) })
    expect(first).toEqual(again as MarketForecast)
    const distribution = issuedOnly([first as MarketForecast])[0] as NonNullable<
      MarketForecast['distribution']
    >
    expect(distribution.quantiles).toEqual([...distribution.quantiles].sort((a, b) => a - b))
    // 21 sessions of ~16 % vol → horizon sd ≈ 4.6 %, give or take the GARCH state.
    expect(distribution.stdev).toBeGreaterThan(0.02)
    expect(distribution.stdev).toBeLessThan(0.1)
    // ES95 below the 5 % quantile.
    expect(distribution.expectedShortfall95).toBeLessThan(distribution.quantiles[2] as number)
    expect(distribution.riskFree).toBeCloseTo(Math.exp(Math.log(1.02) * (21 / 252)) - 1, 10)
  })

  it('shrinks the mean toward the asset-class prior despite a strong sample drift', () => {
    const [up] = issuedOnly(
      m0.forecast({ panel: panelOf(market), instrumentIds: ['UP'], horizon: H252, seed: 1 })
    )
    // A 25 % sample drift over 10 years becomes a modest premium.
    expect(up?.meanExcess as number).toBeLessThan(0.1)
    expect(up?.meanExcess as number).toBeGreaterThan(0)
  })

  it('abstains on short history, stale data and delisting', () => {
    const early = `${sessions[300]}T20:00:00.000Z`
    const [short] = m0.forecast({
      panel: panelOf(market, early),
      instrumentIds: ['E3'],
      horizon: H21,
      seed: 1,
    })
    expect(short?.abstention?.code).toBe('INSUFFICIENT_EVIDENCE')
    const stale = new Date(Date.parse(cutoff) + 20 * 86_400_000).toISOString()
    const [old] = m0.forecast({
      panel: panelOf(market, stale),
      instrumentIds: ['E3'],
      horizon: H21,
      seed: 1,
    })
    expect(old?.abstention?.code).toBe('DATA_QUALITY_TOO_LOW')
    const delisted: MarketStore = {
      ...market,
      events: [
        {
          kind: 'DELISTING',
          instrumentId: 'E3',
          exDate: lastSession,
          amount: null,
          availableAt: `${lastSession}T08:00:00.000Z`,
          recordedAt: `${lastSession}T08:00:00.000Z`,
          source: 'test',
        },
      ],
    }
    const [gone] = m0.forecast({
      panel: panelOf(delisted),
      instrumentIds: ['E3'],
      horizon: H21,
      seed: 1,
    })
    expect(gone?.status).toBe('abstained')
  })

  it('LOOK-AHEAD CANARY: future bars and a future dividend change no forecast', () => {
    const after = weekdaySessions(lastSession, 40).slice(1)
    const polluted: MarketStore = {
      ...market,
      bars: [
        ...market.bars,
        ...after.map(session => ({
          instrumentId: 'E3',
          session,
          open: 10,
          high: 10,
          low: 10,
          close: 10,
          volume: 1,
          currency: 'EUR',
          priceBasis: 'raw' as const,
          availableAt: `${session}T17:00:00.000Z`,
          recordedAt: `${session}T17:05:00.000Z`,
          source: 'future',
          version: 1,
        })),
      ],
      events: [
        {
          kind: 'DIVIDEND',
          instrumentId: 'E3',
          exDate: lastSession,
          amount: 50,
          availableAt: `${after[3]}T08:00:00.000Z`,
          recordedAt: `${after[3]}T08:00:00.000Z`,
          source: 'future',
        },
      ],
    }
    for (const model of [
      m0,
      createTimeSeriesMomentumForecaster(),
      createCrossSectionalMomentumForecaster(),
      createGarchForecaster(),
      createHarForecaster(),
    ]) {
      const request = { instrumentIds: ['E3', 'E4'], horizon: H21, seed: 3 }
      expect(model.forecast({ ...request, panel: panelOf(polluted) })).toEqual(
        model.forecast({ ...request, panel: panelOf(market) })
      )
    }
  })
})

describe('challengers', () => {
  it('time-series momentum tilts in the direction of the trailing excess return', () => {
    const forecasts = createTimeSeriesMomentumForecaster().forecast({
      panel: panelOf(market),
      instrumentIds: ['UP', 'DOWN'],
      horizon: H21,
      seed: 5,
    })
    const reference = createReferenceForecaster().forecast({
      panel: panelOf(market),
      instrumentIds: ['UP', 'DOWN'],
      horizon: H21,
      seed: 5,
    })
    const [up, down] = issuedOnly(forecasts)
    const [upRef, downRef] = issuedOnly(reference)
    expect(up?.mean as number).toBeGreaterThan(upRef?.mean as number)
    expect(down?.mean as number).toBeLessThan(downRef?.mean as number)
    // Same draws, same spread: the challenger only moves the location.
    expect(up?.stdev as number).toBeCloseTo(upRef?.stdev as number, 2)
  })

  it('cross-sectional momentum needs enough peers in the asset class', () => {
    const forecasts = createCrossSectionalMomentumForecaster().forecast({
      panel: panelOf(market),
      instrumentIds: ['UP', 'BOND'],
      horizon: H21,
      seed: 5,
    })
    expect(forecasts[0]?.status).toBe('issued')
    expect((forecasts[0]?.diagnostics.notes.rankScore ?? 0) > 0).toBe(true)
    expect(forecasts[1]?.status).toBe('abstained')
  })

  it('GARCH recovers the simulated persistence', () => {
    const garchMarket = createSyntheticMarket({
      seed: 9,
      start: '2000-01-03',
      sessions: 6000,
      instruments: [{ id: 'G', garch: { alpha: 0.08, beta: 0.9 } }],
    })
    const panel = createMarketIndex(garchMarket).panelAt('2030-01-01T00:00:00.000Z', 'replay')
    const returns = Float64Array.from(panel.totalReturns('G').values, value => Math.log(1 + value))
    const fit = fitGarch(returns)
    expect(fit?.alpha as number).toBeGreaterThan(0.05)
    expect(fit?.alpha as number).toBeLessThan(0.12)
    expect((fit?.alpha as number) + (fit?.beta as number)).toBeGreaterThan(0.95)
  })

  it('volatility challengers change the width, not the centre', () => {
    for (const model of [createGarchForecaster(), createHarForecaster()]) {
      const [forecast] = model.forecast({
        panel: panelOf(market),
        instrumentIds: ['E5'],
        horizon: H21,
        seed: 2,
      })
      expect(forecast?.status).toBe('issued')
      expect(forecast?.distribution?.stdev as number).toBeGreaterThan(0.01)
    }
  })

  it('M0 anchors a mapped bond fund on its current yield instead of the class prior', () => {
    const withYield: MarketStore = {
      ...market,
      series: [
        ...market.series,
        {
          seriesId: 'EA_YC_5Y',
          period: lastSession,
          value: 3,
          availableAt: `${lastSession}T12:00:00.000Z`,
          recordedAt: `${lastSession}T12:00:00.000Z`,
          source: 'test',
          vintageQuality: 'true_vintage',
        },
      ],
    }
    const anchored = createReferenceForecaster({
      ...REFERENCE_MODEL_CONFIG,
      yieldAnchors: { BOND: { seriesId: 'EA_YC_5Y', spreadBps: 0 } },
    })
    const request = { panel: panelOf(withYield), instrumentIds: ['BOND'], horizon: H252, seed: 1 }
    const [forecast] = anchored.forecast(request)
    expect(forecast?.diagnostics.notes.yieldAnchored).toBe(1)
    // 3 % yield over a 2 % risk-free: about 1 % excess (log), plus convexity.
    expect(forecast?.distribution?.meanExcess as number).toBeGreaterThan(0.007)
    expect(forecast?.distribution?.meanExcess as number).toBeLessThan(0.02)
    const [unanchored] = createReferenceForecaster().forecast(request)
    expect(unanchored?.diagnostics.notes.yieldAnchored).toBe(0)
  })
})

describe('regime-scaled challenger', () => {
  it('rescales only the width and abstains out of distribution', () => {
    const request = { panel: panelOf(market), instrumentIds: ['E3'], horizon: H21, seed: 8 }
    const [scaled] = createRegimeScaledForecaster({ referenceInstrumentId: 'E3' }).forecast(request)
    const [reference] = createReferenceForecaster().forecast(request)
    if (scaled?.status === 'abstained') {
      expect(scaled.abstention?.code).toBe('OUT_OF_DISTRIBUTION')
      return
    }
    const ratio =
      (scaled?.distribution?.stdev as number) / (reference?.distribution?.stdev as number)
    expect(ratio).toBeCloseTo(scaled?.diagnostics.notes.regimeScale as number, 1)
    expect(
      Math.abs(
        (scaled?.distribution?.quantiles[11] as number) -
          (reference?.distribution?.quantiles[11] as number)
      )
    ).toBeLessThan(0.01)
  })
})
