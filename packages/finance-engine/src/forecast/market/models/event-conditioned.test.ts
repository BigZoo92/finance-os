import { describe, expect, it } from 'bun:test'
import { createMarketIndex } from '../../../market/panel'
import { createSyntheticMarket, weekdaySessions } from '../../../market/synthetic'
import { quantileAt } from '../distribution'
import type { ForecastHorizon } from '../types'
import {
  createEventConditionedForecaster,
  EVENT_CONDITIONED_CONFIG,
  eventExposureScore,
  type EventExposure,
} from './event-conditioned'
import { createReferenceForecaster, REFERENCE_MODEL_CONFIG } from './reference'

const H21: ForecastHorizon = { sessions: 21, label: '21s' }
const market = createSyntheticMarket({
  seed: 7,
  start: '2015-01-05',
  sessions: 1500,
  instruments: [{ id: 'FUND' }, { id: 'OTHER' }],
})
const last = weekdaySessions('2015-01-05', 1500).at(-1) as string
const cutoff = `${last}T20:00:00.000Z`
const panel = createMarketIndex(market).panelAt(cutoff, 'replay')
const daysBefore = (days: number) => new Date(Date.parse(cutoff) - days * 86_400_000).toISOString()

const exposure = (overrides: Partial<EventExposure>): EventExposure => ({
  instrumentId: 'FUND',
  eventId: 'sec:0000320193-26-000001',
  kind: '8k:1.03',
  severity: 'high',
  availableAt: daysBefore(2),
  weight: 0.6,
  path: ['event:sec:0000320193-26-000001', 'issuer:apple', 'fund:FUND'],
  ...overrides,
})

const width = (forecast: { distribution: unknown }) => {
  const distribution = forecast.distribution as Parameters<typeof quantileAt>[0]
  return quantileAt(distribution, 0.95) - quantileAt(distribution, 0.05)
}

describe('event-conditioned challenger', () => {
  it('scores only events knowable at the cutoff, decayed and weighted by exposure', () => {
    const exposures = [
      exposure({}),
      // Published after the cutoff: invisible.
      exposure({ eventId: 'future', availableAt: daysBefore(-1) }),
      // Older than the window: forgotten.
      exposure({ eventId: 'old', availableAt: daysBefore(45) }),
      exposure({ eventId: 'other', instrumentId: 'OTHER' }),
    ]
    const { score, used } = eventExposureScore(exposures, 'FUND', cutoff)
    expect(used.map(row => row.eventId)).toEqual(['sec:0000320193-26-000001'])
    expect(score).toBeCloseTo(0.6 * 1 * 0.5 ** (2 / EVENT_CONDITIONED_CONFIG.halfLifeDays), 12)
  })

  it('widens the reference on exposed instruments and abstains elsewhere', () => {
    const model = createEventConditionedForecaster([exposure({})])
    const [fund, other] = model.forecast({
      panel,
      instrumentIds: ['FUND', 'OTHER'],
      horizon: H21,
      seed: 3,
    })
    const [reference] = createReferenceForecaster(REFERENCE_MODEL_CONFIG).forecast({
      panel,
      instrumentIds: ['FUND'],
      horizon: H21,
      seed: 3,
    })
    expect(fund?.status).toBe('issued')
    expect(other?.status).toBe('abstained')
    expect(fund?.diagnostics.notes.eventCount).toBe(1)
    const ratio = width(fund as never) / width(reference as never)
    expect(ratio).toBeGreaterThan(1.05)
    expect(ratio).toBeLessThan(
      1 + EVENT_CONDITIONED_CONFIG.sensitivity * EVENT_CONDITIONED_CONFIG.cap
    )
  })

  it('abstains everywhere without an exposure source', () => {
    const forecasts = createEventConditionedForecaster(null).forecast({
      panel,
      instrumentIds: ['FUND'],
      horizon: H21,
      seed: 3,
    })
    expect(forecasts[0]?.abstention?.detail).toContain('no event-exposure source')
  })
})
