import { describe, expect, it } from 'bun:test'
import { createMarketIndex } from '../../market/panel'
import { createSyntheticMarket, weekdaySessions } from '../../market/synthetic'
import type { MarketStore } from '../../market/types'
import { buildMarketPreregistration, evaluateMarketGate } from './governance'
import { forecastModelKey, perturbAfterCutoff, probeForecastLeakage } from './leakage-probe'
import { createGarchForecaster, createTimeSeriesMomentumForecaster } from './models/challengers'
import { createReferenceForecaster } from './models/reference'
import { createShortHistoryForecaster, SHORT_HISTORY_MODEL } from './models/short-history'
import { EQUITY_HORIZONS, type MarketForecaster } from './types'

const SESSIONS = 1400
const store = createSyntheticMarket({
  seed: 11,
  start: '2020-01-01',
  sessions: SESSIONS,
  estrPercent: 2,
  instruments: [
    { id: 'WORLD', annualDrift: 0.05 },
    { id: 'BONDS', assetClass: 'bond', annualVolatility: 0.05 },
  ],
})
const sessions = weekdaySessions('2020-01-01', SESSIONS)
/** A replay cutoff with 200 sessions of the future already in the store. */
const cutoff = `${sessions[1200]}T22:00:00.000Z`

/**
 * A deliberately leaking challenger: built with the whole store, it shifts the
 * reference's forecast by the last close it can find, whatever the cutoff.
 */
const createPeekingForecaster = (world: MarketStore): MarketForecaster => {
  const reference = createReferenceForecaster()
  return {
    ...reference,
    id: 'test.peeking',
    version: '1',
    family: 'trend',
    hypothesis: 'Reads the latest close in storage.',
    forecast: request =>
      reference.forecast(request).map(forecast => {
        const latest = world.bars.filter(bar => bar.instrumentId === forecast.instrumentId).at(-1)
        return {
          ...forecast,
          modelId: 'test.peeking',
          modelVersion: '1',
          diagnostics: { ...forecast.diagnostics, notes: { peek: latest?.close ?? 0 } },
        }
      }),
  }
}

/** The cycle's pipeline in miniature: panel at the cutoff, catalog rebuilt from the store. */
const forecastAll = (world: MarketStore, withPeeking: boolean) => {
  const panel = createMarketIndex(world).panelAt(cutoff, 'replay')
  const catalog = [
    createReferenceForecaster(),
    createGarchForecaster(),
    createTimeSeriesMomentumForecaster(),
    ...(withPeeking ? [createPeekingForecaster(world)] : []),
  ]
  return catalog.flatMap(forecaster =>
    EQUITY_HORIZONS.flatMap(horizon =>
      forecaster.forecast({ panel, instrumentIds: ['WORLD', 'BONDS'], horizon, seed: 42 })
    )
  )
}

describe('runtime leakage probe', () => {
  it('alters every later record and adds the late ones a leaking reader would see', () => {
    const perturbed = perturbAfterCutoff(store, cutoff)
    const cutoffDate = cutoff.slice(0, 10)
    const late = (bar: (typeof store.bars)[number]) => bar.session > cutoffDate
    const before = store.bars.filter(late)
    const after = perturbed.bars.filter(bar => late(bar) && bar.source !== 'leakage-probe')
    expect(after).toHaveLength(before.length)
    expect(after.every((bar, index) => bar.close !== before[index]?.close)).toBe(true)
    // Records known at the cutoff are untouched.
    expect(perturbed.bars.filter(bar => !late(bar) && bar.source !== 'leakage-probe')).toEqual(
      store.bars.filter(bar => !late(bar))
    )
    expect(perturbed.bars.some(bar => bar.source === 'leakage-probe')).toBe(true)
    expect(perturbed.events.some(event => event.source === 'leakage-probe')).toBe(true)
    expect(perturbed.series.some(row => row.source === 'leakage-probe')).toBe(true)
  })

  it('passes honest models and flags a model that reads data published after the cutoff', () => {
    const honest = probeForecastLeakage({
      store,
      cutoff,
      forecastAll: world => forecastAll(world, false),
    })
    expect(honest.compared).toBeGreaterThan(0)
    expect([...honest.leakingModels]).toEqual([])

    const probe = probeForecastLeakage({
      store,
      cutoff,
      forecastAll: world => forecastAll(world, true),
    })
    expect([...probe.leakingModels]).toEqual(['test.peeking@1'])
    expect(probe.examples[0]?.model).toBe('test.peeking@1')
  })

  it('still catches a peeking model in live mode, when nothing later is stored yet', () => {
    const live = { ...store, bars: store.bars.filter(bar => bar.session <= cutoff.slice(0, 10)) }
    const probe = probeForecastLeakage({
      store: live,
      cutoff,
      forecastAll: world => forecastAll(world, true),
    })
    expect([...probe.leakingModels]).toEqual(['test.peeking@1'])
  })

  it('covers the short-history reference on one year of history', () => {
    const young = createSyntheticMarket({
      seed: 12,
      start: '2025-01-01',
      sessions: 400,
      estrPercent: 2,
      instruments: [{ id: 'NEWETF', annualDrift: 0.05 }],
    })
    const youngCutoff = `${weekdaySessions('2025-01-01', 400)[260]}T22:00:00.000Z`
    const run = (world: MarketStore, peek: boolean) => {
      const panel = createMarketIndex(world).panelAt(youngCutoff, 'replay')
      const forecasts = [createReferenceForecaster(), createShortHistoryForecaster()].flatMap(
        model =>
          EQUITY_HORIZONS.flatMap(horizon =>
            model.forecast({ panel, instrumentIds: ['NEWETF'], horizon, seed: 42 })
          )
      )
      if (!peek) return forecasts
      const latest = world.bars.at(-1)?.close ?? 0
      return forecasts.map(forecast =>
        forecast.modelId === SHORT_HISTORY_MODEL.id
          ? { ...forecast, diagnostics: { ...forecast.diagnostics, notes: { peek: latest } } }
          : forecast
      )
    }
    const issued = run(young, false).filter(
      forecast => forecast.modelId === SHORT_HISTORY_MODEL.id && forecast.status === 'issued'
    )
    expect(issued).toHaveLength(EQUITY_HORIZONS.length)
    const honest = probeForecastLeakage({
      store: young,
      cutoff: youngCutoff,
      forecastAll: world => run(world, false),
    })
    expect([...honest.leakingModels]).toEqual([])
    const leaking = probeForecastLeakage({
      store: young,
      cutoff: youngCutoff,
      forecastAll: world => run(world, true),
    })
    expect([...leaking.leakingModels]).toEqual([`${SHORT_HISTORY_MODEL.id}@1`])
  })

  it('makes the gate of the leaking model REJECT, whatever its evidence', () => {
    const peeking = createPeekingForecaster(store)
    const probe = probeForecastLeakage({
      store,
      cutoff,
      forecastAll: world => forecastAll(world, true),
    })
    const registration = buildMarketPreregistration({
      forecaster: peeking,
      horizon: EQUITY_HORIZONS[0] as (typeof EQUITY_HORIZONS)[number],
      universe: ['WORLD', 'BONDS'],
      registeredAt: '2024-01-01T00:00:00.000Z',
      ledgerSlot: 1,
    })
    const { evaluation } = evaluateMarketGate({
      preregistration: registration,
      registeredHash: registration.hash,
      pairs: [],
      leakageDetected: probe.leakingModels.has(
        forecastModelKey({ modelId: 'test.peeking', modelVersion: '1' })
      ),
    })
    expect(evaluation.verdict).toBe('REJECT')
    expect(evaluation.checks.find(check => check.id === 'no_pit_leakage')?.passed).toBe(false)
  })
})
