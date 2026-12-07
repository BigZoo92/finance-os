import { describe, expect, it } from 'bun:test'
import { createMarketIndex } from '../../market/panel'
import { createSyntheticMarket, weekdaySessions } from '../../market/synthetic'
import { aggregateForecasts, type ModelStanding } from './aggregate'
import { createTimeSeriesMomentumForecaster } from './models/challengers'
import { createReferenceForecaster, REFERENCE_MODEL } from './models/reference'

const store = createSyntheticMarket({
  seed: 3,
  start: '2012-01-02',
  sessions: 2000,
  estrPercent: 2,
  instruments: [{ id: 'UP', annualDrift: 0.3 }],
})
const end = weekdaySessions('2012-01-02', 2000).at(-1) as string
const panel = createMarketIndex(store).panelAt(`${end}T21:00:00.000Z`, 'replay')
const request = {
  panel,
  instrumentIds: ['UP'],
  horizon: { sessions: 63, label: '63s' as const },
  seed: 4,
}
const forecasts = [
  ...createReferenceForecaster().forecast(request),
  ...createTimeSeriesMomentumForecaster().forecast(request),
]
const standing = (
  level: ModelStanding['evidenceLevel'],
  weight = 0.25
): Map<string, ModelStanding> =>
  new Map([
    [
      'market.trend.tsmom_12m',
      { modelId: 'market.trend.tsmom_12m', family: 'trend', evidenceLevel: level, weight },
    ],
  ])

describe('meta-model', () => {
  it('is the reference, with zero tilt, while no challenger is promoted', () => {
    const aggregated = aggregateForecasts({
      forecasts,
      referenceModelId: REFERENCE_MODEL.id,
      standings: standing('SHADOW'),
    })
    expect(aggregated?.aggregate).toEqual(
      aggregated?.reference as NonNullable<typeof aggregated>['reference']
    )
    expect(aggregated?.alphaTiltWeight).toBe(0)
    expect(aggregated?.evidenceLevel).toBe('SHADOW')
    expect(aggregated?.members.map(member => member.modelId)).toEqual([REFERENCE_MODEL.id])
    // Disagreement is still measured (diagnostic only).
    expect(aggregated?.modelDisagreement as number).toBeGreaterThan(0)
  })

  it('lets a promoted challenger move the aggregate in proportion to its weight', () => {
    const aggregated = aggregateForecasts({
      forecasts,
      referenceModelId: REFERENCE_MODEL.id,
      standings: standing('PROMOTED', 0.25),
    })
    expect(aggregated?.alphaTiltWeight).toBeCloseTo(0.2, 12)
    const reference = forecasts[0]?.distribution?.mean as number
    const challenger = forecasts[1]?.distribution?.mean as number
    expect(aggregated?.aggregate.mean as number).toBeCloseTo(0.8 * reference + 0.2 * challenger, 3)
  })

  it('returns null when the reference abstained', () => {
    const early = createMarketIndex(store).panelAt('2012-06-01T21:00:00.000Z', 'replay')
    const abstaining = createReferenceForecaster().forecast({ ...request, panel: early })
    expect(
      aggregateForecasts({
        forecasts: abstaining,
        referenceModelId: REFERENCE_MODEL.id,
        standings: new Map(),
      })
    ).toBeNull()
  })
})
