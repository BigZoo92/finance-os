import { describe, expect, it } from 'bun:test'
import { createMarketIndex } from '../../../market/panel'
import { createSyntheticMarket, weekdaySessions } from '../../../market/synthetic'
import { createMarketModelCatalog } from '../catalog'
import type { ForecastHorizon, MarketForecast } from '../types'
import { createReferenceForecaster } from './reference'
import {
  createShortHistoryForecaster,
  SHORT_HISTORY_CONFIG,
  SHORT_HISTORY_MODEL,
} from './short-history'

const H21: ForecastHorizon = { sessions: 21, label: '21s' }
const H252: ForecastHorizon = { sessions: 252, label: '252s' }

const SESSIONS = 900
const market = createSyntheticMarket({
  seed: 9,
  start: '2022-01-03',
  sessions: SESSIONS,
  estrPercent: 2,
  instruments: [
    { id: 'WORLD', annualDrift: 0.3, annualVolatility: 0.16 },
    { id: 'BONDS', assetClass: 'bond', annualVolatility: 0.05 },
  ],
})
const sessions = weekdaySessions('2022-01-03', SESSIONS)
/** A cutoff with `returns` daily returns of history. */
const cutoffAt = (returns: number) => `${sessions[returns]}T20:00:00.000Z`
const panelAt = (returns: number) => createMarketIndex(market).panelAt(cutoffAt(returns), 'replay')

const m0s = createShortHistoryForecaster()
const m0 = createReferenceForecaster()
const distributionOf = (forecast: MarketForecast | undefined) => {
  if (forecast?.status !== 'issued' || !forecast.distribution)
    throw new Error(forecast?.abstention?.detail ?? 'no forecast')
  return forecast.distribution
}

describe('M0s short-history reference', () => {
  it('issues on one year of history, where M0 abstains', () => {
    const panel = panelAt(255)
    const request = { panel, instrumentIds: ['WORLD'], horizon: H21, seed: 3 }
    expect(m0.forecast(request)[0]?.status).toBe('abstained')
    const [forecast] = m0s.forecast(request)
    expect(forecast?.modelId).toBe(SHORT_HISTORY_MODEL.id)
    const distribution = distributionOf(forecast)
    expect(distribution.quantiles).toEqual([...distribution.quantiles].sort((a, b) => a - b))
    expect(forecast?.diagnostics.notes.shortHistory).toBe(1)
    expect(forecast?.diagnostics.dataQuality).toBeLessThanOrEqual(0.6)
    // Reproducible from the same panel and seed.
    expect(m0s.forecast({ ...request, panel: panelAt(255) })[0]).toEqual(forecast as MarketForecast)
  })

  it('never replaces M0: abstains from 504 returns on, and below 120', () => {
    const long = m0s.forecast({
      panel: panelAt(600),
      instrumentIds: ['WORLD'],
      horizon: H21,
      seed: 3,
    })[0]
    expect(long?.status).toBe('abstained')
    expect(long?.abstention?.detail).toContain('M0 applies')
    expect(
      m0.forecast({ panel: panelAt(600), instrumentIds: ['WORLD'], horizon: H21, seed: 3 })[0]
        ?.status
    ).toBe('issued')
    const tooShort = m0s.forecast({
      panel: panelAt(100),
      instrumentIds: ['WORLD'],
      horizon: H21,
      seed: 3,
    })[0]
    expect(tooShort?.abstention?.code).toBe('INSUFFICIENT_EVIDENCE')
  })

  it('shrinks a one-year 30 % drift to the class prior and widens for estimation error', () => {
    const panel = panelAt(255)
    const short = distributionOf(
      m0s.forecast({ panel, instrumentIds: ['WORLD'], horizon: H252, seed: 5 })[0]
    )
    // Premium prior 3.5 % ± 2 %: one year of data barely moves it.
    expect(short.meanExcess).toBeLessThan(0.1)
    // Research mode (no hand-over to M0) gives the same forecast below 504 returns.
    const research = createShortHistoryForecaster({
      ...SHORT_HISTORY_CONFIG,
      deferToReferenceAt: null,
    })
    const sameWindow = distributionOf(
      research.forecast({ panel, instrumentIds: ['WORLD'], horizon: H252, seed: 5 })[0]
    )
    expect(sameWindow).toEqual(short)
    // The calibrated widening (1.4) is wider than the raw model.
    expect(SHORT_HISTORY_CONFIG.estimationWidening).toBe(1.4)
    const raw = createShortHistoryForecaster({ ...SHORT_HISTORY_CONFIG, estimationWidening: 1 })
    const unwidened = distributionOf(
      raw.forecast({ panel, instrumentIds: ['WORLD'], horizon: H252, seed: 5 })[0]
    )
    expect(short.stdev).toBeGreaterThan(unwidened.stdev * 1.2)
  })

  it('pulls the long-run volatility toward the class prior', () => {
    const [bonds] = m0s.forecast({
      panel: panelAt(255),
      instrumentIds: ['BONDS'],
      horizon: H21,
      seed: 1,
    })
    const notes = bonds?.diagnostics.notes ?? {}
    expect(notes.priorVolatility).toBe(0.06)
    // Between the sample (≈ 5 %) and the prior (6 %), weighted toward the data.
    expect(notes.volatilityDataWeight as number).toBeGreaterThan(0.5)
    expect(notes.volatilityDataWeight as number).toBeLessThan(1)
    expect(notes.longRunVolatility as number).toBeGreaterThan(
      Math.min(notes.sampleVolatility as number, 0.06) - 1e-9
    )
    expect(notes.longRunVolatility as number).toBeLessThan(
      Math.max(notes.sampleVolatility as number, 0.06) + 1e-9
    )
  })

  it('sits in the catalog as a reference, never as a challenger', () => {
    const entry = createMarketModelCatalog().find(
      item => item.forecaster.id === SHORT_HISTORY_MODEL.id
    )
    expect(entry?.kind).toBe('reference')
  })
})
