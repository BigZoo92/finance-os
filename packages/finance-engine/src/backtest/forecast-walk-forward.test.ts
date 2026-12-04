import { describe, expect, it } from 'bun:test'
import { createTimeSeriesMomentumForecaster } from '../forecast/market/models/challengers'
import { createReferenceForecaster } from '../forecast/market/models/reference'
import type { MarketForecaster } from '../forecast/market/types'
import { createMarketIndex } from '../market/panel'
import { createSyntheticMarket, weekdaySessions } from '../market/synthetic'
import type { MarketStore } from '../market/types'
import { HEAVY_TEST_TIMEOUT_MS } from '../testing/heavy-test'
import { monthEndCutoffs, resolveOutcome, runForecastWalkForward } from './forecast-walk-forward'

const store = createSyntheticMarket({
  seed: 2024,
  start: '2005-01-03',
  sessions: 5200,
  estrPercent: 1.5,
  instruments: [
    { id: 'A', annualDrift: 0.04, annualVolatility: 0.16 },
    { id: 'B', annualDrift: 0.02, annualVolatility: 0.2 },
    { id: 'C', annualDrift: 0.0, annualVolatility: 0.1 },
  ],
})
const sessions = weekdaySessions('2005-01-03', 5200)
const end = sessions.at(-1) as string
const H21 = { sessions: 21, label: '21s' as const }

describe('forecast walk-forward', () => {
  it('builds month-end cutoffs on weekdays', () => {
    expect(monthEndCutoffs('2024-01-01', '2024-04-30')).toEqual([
      '2024-01-31T22:00:00.000Z',
      '2024-02-29T22:00:00.000Z',
      '2024-03-29T22:00:00.000Z',
      '2024-04-30T22:00:00.000Z',
    ])
  })

  it('resolves the return compounded after the origin session', () => {
    const index = createMarketIndex(store)
    const panel = index.panelAt(`${end}T23:00:00.000Z`, 'research')
    const series = panel.totalReturns('A')
    const origin = series.dates[100] as string
    const outcome = resolveOutcome(panel, 'A', origin, { sessions: 3, label: '21s' })
    const expected =
      (1 + (series.values[101] as number)) *
        (1 + (series.values[102] as number)) *
        (1 + (series.values[103] as number)) -
      1
    expect(outcome?.realisedReturn as number).toBeCloseTo(expected, 12)
    expect(outcome?.resolutionSession).toBe(series.dates[103] as string)
    expect(resolveOutcome(panel, 'A', end, H21)).toBeNull()
  })

  it(
    'M0 is close to calibrated on GARCH data it was not fitted to',
    () => {
      const index = createMarketIndex(store)
      const result = runForecastWalkForward(index, {
        cutoffs: monthEndCutoffs('2008-01-01', '2024-06-30'),
        horizons: [H21],
        models: [createReferenceForecaster()],
        seed: 11,
        mode: 'research',
        resolutionCutoff: `${end}T23:00:00.000Z`,
      })
      const [summary] = result.summaries
      expect(summary?.resolved as number).toBeGreaterThan(500)
      // Nominal 90 % interval: within a few points.
      expect(summary?.coverage90 as number).toBeGreaterThan(0.85)
      expect(summary?.coverage90 as number).toBeLessThan(0.96)
      // No PIT decile holds more than twice its share.
      const total = (summary?.pitHistogram ?? []).reduce((sum, count) => sum + count, 0)
      for (const count of summary?.pitHistogram ?? []) expect(count / total).toBeLessThan(0.2)
    },
    HEAVY_TEST_TIMEOUT_MS
  )

  it(
    'NEGATIVE CONTROL: momentum does not beat M0 on a market without momentum',
    () => {
      const index = createMarketIndex(store)
      const result = runForecastWalkForward(index, {
        cutoffs: monthEndCutoffs('2008-01-01', '2024-06-30'),
        horizons: [H21],
        models: [createReferenceForecaster(), createTimeSeriesMomentumForecaster()],
        seed: 11,
        mode: 'research',
        resolutionCutoff: `${end}T23:00:00.000Z`,
      })
      const crps = Object.fromEntries(
        result.summaries.map(row => [row.modelId, row.meanCrps as number])
      )
      const reference = crps['market.m0.fhs_shrunk'] as number
      const momentum = crps['market.trend.tsmom_12m'] as number
      // Momentum may not improve CRPS by more than noise (it should usually be slightly worse).
      expect(momentum).toBeGreaterThan(reference * 0.99)
    },
    HEAVY_TEST_TIMEOUT_MS
  )

  it(
    'LOOK-AHEAD CANARY: polluting the future leaves every past forecast identical',
    () => {
      const cutoffs = monthEndCutoffs('2015-01-01', '2016-12-31')
      const pollutionStart = '2017-02-01'
      const polluted: MarketStore = {
        ...store,
        bars: store.bars.map(bar =>
          bar.session >= pollutionStart ? { ...bar, close: bar.close * 3, source: 'polluted' } : bar
        ),
        series: [
          ...store.series,
          {
            seriesId: 'ecb:ESTR',
            period: '2016-06-01',
            value: 9,
            availableAt: '2017-03-01T00:00:00.000Z',
            recordedAt: '2017-03-01T00:00:00.000Z',
            source: 'revision',
            vintageQuality: 'true_vintage',
          },
        ],
      }
      const models: MarketForecaster[] = [
        createReferenceForecaster(),
        createTimeSeriesMomentumForecaster(),
      ]
      const run = (data: MarketStore) =>
        runForecastWalkForward(createMarketIndex(data), {
          cutoffs,
          horizons: [H21],
          models,
          seed: 5,
          mode: 'research',
          resolutionCutoff: '2016-12-31T23:00:00.000Z',
        }).scored.map(entry => entry.forecast)
      expect(run(polluted)).toEqual(run(store))
    },
    HEAVY_TEST_TIMEOUT_MS
  )
})
