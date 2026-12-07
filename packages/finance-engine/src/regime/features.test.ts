import { describe, expect, it } from 'bun:test'
import { createMarketIndex } from '../market/panel'
import type {
  DailyBar,
  IsoDate,
  MarketInstrument,
  MarketStore,
  SeriesObservation,
} from '../market/types'
import { resolveRegimeConfig, type RegimeConfigInput } from './config'
import { computeRegimeState } from './engine'
import { computeRegimeFeatures, latestRegimeFeatures, missingRegimeDimensions } from './features'
import { weekdaySessions } from './synthetic'

const SESSIONS = weekdaySessions('2020-01-06', 300)
const LAST = SESSIONS.at(-1) as IsoDate
const CUTOFF = `${LAST}T20:00:00.000Z`

const instrument = (id: string, overrides: Partial<MarketInstrument> = {}): MarketInstrument => ({
  id,
  name: id,
  kind: 'etf',
  assetClass: 'equity',
  currency: 'EUR',
  calendar: 'XPAR',
  distribution: 'accumulating',
  isBroadIndex: false,
  peaEligible: true,
  listedFrom: SESSIONS[0] as IsoDate,
  tradable: true,
  ...overrides,
})

const bars = (
  id: string,
  closes: readonly number[],
  sessions: readonly IsoDate[] = SESSIONS
): DailyBar[] =>
  closes.map((close, t) => ({
    instrumentId: id,
    session: sessions[t] as IsoDate,
    open: null,
    high: null,
    low: null,
    close,
    volume: null,
    currency: 'EUR',
    priceBasis: 'split_adjusted',
    availableAt: `${sessions[t]}T17:30:00.000Z`,
    recordedAt: `${sessions[t]}T18:00:00.000Z`,
    source: 'test',
    version: 1,
  }))

const observations = (
  seriesId: string,
  values: readonly number[],
  dates: readonly IsoDate[]
): SeriesObservation[] =>
  values.map((value, t) => ({
    seriesId,
    period: dates[t] as IsoDate,
    value,
    availableAt: `${dates[t]}T19:00:00.000Z`,
    recordedAt: `${dates[t]}T19:00:00.000Z`,
    source: 'test',
    vintageQuality: 'true_vintage',
  }))

const geometric = (growth: number, length = SESSIONS.length) =>
  Array.from({ length }, (_, t) => 100 * growth ** t)

const store = (partial: Partial<MarketStore>): MarketStore => ({
  instruments: [],
  bars: [],
  events: [],
  fx: [],
  series: [],
  compositions: [],
  ...partial,
})

const frameOf = (market: MarketStore, input: RegimeConfigInput = {}, cutoff = CUTOFF) =>
  computeRegimeFeatures(
    createMarketIndex(market).panelAt(cutoff, 'research'),
    resolveRegimeConfig(input)
  )

const featureValue = (market: MarketStore, id: string, input: RegimeConfigInput = {}) =>
  latestRegimeFeatures(frameOf(market, input)).find(feature => feature.id === id)?.value

describe('regime features — reference instrument', () => {
  it('computes annualised realised volatility from log total returns', () => {
    const closes = SESSIONS.map((_, t) => (t % 2 === 0 ? 100 : 101))
    const market = store({
      instruments: [instrument('REF', { isBroadIndex: true })],
      bars: bars('REF', closes),
    })
    const frame = frameOf(market)
    expect(frame.referenceInstrumentId).toBe('REF')
    const volatility = frame.values['volatility.realised_21']
    // Each log return is ±ln(1.01): RV = ln(1.01)·√252.
    expect(volatility.at(-1)).toBeCloseTo(Math.log(1.01) * Math.sqrt(252), 12)
    // The first value needs 21 returns, i.e. 22 sessions.
    expect(Number.isNaN(volatility[20] as number)).toBe(true)
    expect(Number.isNaN(volatility[21] as number)).toBe(false)
    // Constant volatility has no dispersion.
    expect(frame.values['volatility.vol_of_vol_63'].at(-1)).toBeCloseTo(0, 10)
  })

  it('computes 12-1 momentum, distance to the 200-session mean and drawdown', () => {
    const growth = 1.001
    const rising = store({
      instruments: [instrument('REF', { isBroadIndex: true })],
      bars: bars('REF', geometric(growth)),
    })
    expect(featureValue(rising, 'trend.momentum_12_1')).toBeCloseTo(growth ** 231 - 1, 12)
    // level_t / mean(level_{t−199..t}) − 1 with level_s = g^s.
    const mean = (growth ** 200 - 1) / (200 * (growth - 1) * growth ** 199)
    expect(featureValue(rising, 'trend.price_vs_sma_200')).toBeCloseTo(1 / mean - 1, 12)
    expect(featureValue(rising, 'trend.drawdown_252')).toBe(0)
    const decline = 0.999
    const falling = store({
      instruments: [instrument('REF', { isBroadIndex: true })],
      bars: bars('REF', geometric(decline)),
    })
    expect(featureValue(falling, 'trend.drawdown_252')).toBeCloseTo(decline ** 251 - 1, 12)
  })

  it('needs a full window before reporting a trend value', () => {
    const short = store({
      instruments: [instrument('REF', { isBroadIndex: true })],
      bars: bars('REF', geometric(1.001, 150), SESSIONS.slice(0, 150)),
    })
    const cutoff = `${SESSIONS[149]}T20:00:00.000Z`
    const features = latestRegimeFeatures(frameOf(short, {}, cutoff))
    const byId = Object.fromEntries(features.map(feature => [feature.id, feature.value]))
    expect(byId['trend.momentum_12_1']).toBeNull()
    expect(byId['trend.price_vs_sma_200']).toBeNull()
    expect(byId['trend.drawdown_252']).toBeNull()
    expect(byId['volatility.realised_21']).not.toBeNull()
  })

  it('picks the longest broad-index equity as reference unless one is configured', () => {
    const market = store({
      instruments: [
        instrument('A', { isBroadIndex: true }),
        instrument('B', { isBroadIndex: true }),
        instrument('C', { isBroadIndex: false }),
        instrument('D', { assetClass: 'bond', isBroadIndex: true }),
      ],
      bars: [
        ...bars('A', geometric(1.001, 200), SESSIONS.slice(100)),
        ...bars('B', geometric(1.001)),
        ...bars('C', geometric(1.001)),
        ...bars('D', geometric(1.001)),
      ],
    })
    expect(frameOf(market).referenceInstrumentId).toBe('B')
    expect(frameOf(market, { referenceInstrumentId: 'C' }).referenceInstrumentId).toBe('C')
  })

  it('treats a reference without a recent session as missing', () => {
    const market = store({
      instruments: [instrument('REF', { isBroadIndex: true })],
      bars: bars('REF', geometric(1.001, 280), SESSIONS.slice(0, 280)),
    })
    // 20 sessions (four weeks) after the last bar.
    const frame = frameOf(market)
    expect(frame.referenceInstrumentId).toBeNull()
    expect(latestRegimeFeatures(frame).every(feature => feature.value === null)).toBe(true)
  })
})

describe('regime features — universe', () => {
  it('averages pairwise correlations over the universe', () => {
    // B repeats A's returns, C mirrors them: ρ(A,B) = 1, ρ(A,C) = ρ(B,C) = −1.
    const returns = SESSIONS.map((_, t) => (t === 0 ? 0 : 0.01 * Math.sin(t * 1.7)))
    const level = (sign: number) => {
      const closes: number[] = []
      let close = 100
      for (const value of returns) {
        close *= 1 + sign * value
        closes.push(close)
      }
      return closes
    }
    const market = store({
      instruments: [instrument('A', { isBroadIndex: true }), instrument('B'), instrument('C')],
      bars: [...bars('A', level(1)), ...bars('B', level(1)), ...bars('C', level(-1))],
    })
    expect(featureValue(market, 'correlation.average_pairwise_63')).toBeCloseTo(-1 / 3, 10)
    // Below the minimum universe size, no value.
    expect(
      featureValue(market, 'correlation.average_pairwise_63', { minUniverseInstruments: 4 })
    ).toBeNull()
  })

  it('measures breadth as the share of the universe above its 200-session mean', () => {
    const market = store({
      instruments: ['A', 'B', 'C', 'D'].map(id => instrument(id, { isBroadIndex: id === 'A' })),
      bars: [
        ...bars('A', geometric(1.001)),
        ...bars('B', geometric(1.002)),
        ...bars('C', geometric(0.999)),
        ...bars('D', geometric(0.998)),
      ],
    })
    expect(featureValue(market, 'breadth.share_above_sma_200')).toBe(0.5)
    expect(
      featureValue(market, 'breadth.share_above_sma_200', { universeIds: ['A', 'B', 'C'] })
    ).toBe(2 / 3)
  })
})

describe('regime features — macro series', () => {
  const reference = {
    instruments: [instrument('REF', { isBroadIndex: true })],
    bars: bars('REF', geometric(1.0005)),
  }

  it('joins series as of each session and computes levels, changes and spreads', () => {
    const rates = SESSIONS.map((_, t) => 1 + 0.01 * t)
    const market = store({
      ...reference,
      series: [
        ...observations('ecb:ESTR', rates, SESSIONS),
        ...observations(
          'ecb:YC_AAA_SPOT_2Y',
          rates.map(rate => rate + 0.5),
          SESSIONS
        ),
        ...observations(
          'ecb:YC_AAA_SPOT_10Y',
          rates.map(rate => rate + 1.7),
          SESSIONS
        ),
        ...observations(
          'US_HY_OAS',
          SESSIONS.map((_, t) => 3 + (t % 5)),
          SESSIONS
        ),
        ...observations(
          'VIX',
          SESSIONS.map(() => 18),
          SESSIONS
        ),
      ],
    })
    const features = Object.fromEntries(
      latestRegimeFeatures(frameOf(market)).map(feature => [feature.id, feature])
    )
    expect(features['rates.short_rate']?.value).toBeCloseTo(1 + 0.01 * 299, 12)
    expect(features['rates.short_rate_change_63']?.value).toBeCloseTo(0.63, 12)
    expect(features['yield_curve.slope_10y_2y']?.value).toBeCloseTo(1.2, 12)
    expect(features['volatility.implied']?.value).toBe(18)
    // The rate rises every day: its last value is the highest of its history.
    expect(features['rates.short_rate']?.percentile).toBeCloseTo(1 - 0.5 / 300, 12)
    // Mid-rank percentile with ties: OAS 3 + (299 mod 5) = 7 is the top value, shared by 60 dates.
    expect(features['credit.high_yield_oas']?.percentile).toBeCloseTo((240 + 30) / 300, 12)
  })

  it('computes realised EUR/USD volatility from the FX series', () => {
    const fx = SESSIONS.map((date, t) => ({
      base: 'EUR',
      quote: 'USD',
      date,
      rate: t % 2 === 0 ? 1.1 : 1.1 * 1.005,
      availableAt: `${date}T15:00:00.000Z`,
      recordedAt: `${date}T15:00:00.000Z`,
      source: 'test',
    }))
    const market = store({ ...reference, fx })
    expect(featureValue(market, 'fx.realised_vol_21')).toBeCloseTo(
      Math.log(1.005) * Math.sqrt(252),
      12
    )
    // The inverse pair is read from the same rates.
    expect(
      featureValue(market, 'fx.realised_vol_21', { fxPair: { base: 'USD', quote: 'EUR' } })
    ).toBeCloseTo(Math.log(1.005) * Math.sqrt(252), 12)
  })

  it('never carries a value forward beyond the staleness limit', () => {
    // Weekly VIX observations stop 12 calendar days before the last session.
    const weekly = SESSIONS.filter((_, t) => t % 5 === 0 && t < 290)
    const market = store({
      ...reference,
      series: observations(
        'VIX',
        weekly.map(() => 20),
        weekly
      ),
    })
    expect(featureValue(market, 'volatility.implied')).toBeNull()
    expect(featureValue(market, 'volatility.implied', { maxStalenessDays: 30 })).toBe(20)
  })

  it('reads a revised vintage only once it is published', () => {
    const dates = SESSIONS
    const revised: SeriesObservation = {
      seriesId: 'US_HY_OAS',
      period: LAST,
      value: 9,
      availableAt: `${LAST}T23:00:00.000Z`,
      recordedAt: `${LAST}T23:00:00.000Z`,
      source: 'test',
      vintageQuality: 'true_vintage',
    }
    const market = store({
      ...reference,
      series: [
        ...observations(
          'US_HY_OAS',
          dates.map(() => 4),
          dates
        ),
        revised,
      ],
    })
    expect(featureValue(market, 'credit.high_yield_oas')).toBe(4)
    const later = latestRegimeFeatures(frameOf(market, {}, `${LAST}T23:30:00.000Z`))
    expect(later.find(feature => feature.id === 'credit.high_yield_oas')?.value).toBe(9)
  })
})

describe('regime features — missing inputs', () => {
  it('returns null features and lists missing dimensions without throwing', () => {
    const market = store({
      instruments: [instrument('REF', { isBroadIndex: true })],
      bars: bars('REF', geometric(1.0005)),
    })
    const features = latestRegimeFeatures(frameOf(market))
    const byId = Object.fromEntries(features.map(feature => [feature.id, feature]))
    for (const id of [
      'volatility.implied',
      'correlation.average_pairwise_63',
      'breadth.share_above_sma_200',
      'rates.short_rate',
      'rates.short_rate_change_63',
      'yield_curve.slope_10y_2y',
      'credit.high_yield_oas',
      'fx.realised_vol_21',
    ]) {
      expect(byId[id]).toMatchObject({ value: null, percentile: null })
    }
    expect(byId['volatility.realised_21']?.value).not.toBeNull()
    expect(missingRegimeDimensions(features)).toEqual([
      'correlation',
      'breadth',
      'rates',
      'yield_curve',
      'credit',
      'fx',
    ])
    const state = computeRegimeState(createMarketIndex(market).panelAt(CUTOFF, 'research'))
    expect(state.missingDimensions).toEqual([
      'correlation',
      'breadth',
      'rates',
      'yield_curve',
      'credit',
      'fx',
    ])
  })

  it('reports every dimension missing on an empty store and still answers', () => {
    const panel = createMarketIndex(store({})).panelAt(CUTOFF, 'research')
    const state = computeRegimeState(panel)
    expect(
      state.features.every(feature => feature.value === null && feature.percentile === null)
    ).toBe(true)
    expect(state.missingDimensions).toEqual([
      'volatility',
      'correlation',
      'trend',
      'breadth',
      'rates',
      'yield_curve',
      'credit',
      'fx',
    ])
    expect(state.asOf).toBe(LAST)
    expect(state.probabilities).toEqual({ calm: 1 / 3, normal: 1 / 3, stressed: 1 / 3 })
    expect(state.mostLikely).toBe('normal')
    expect(state.volatilityScale).toBe(1)
    expect(state.outOfDistribution.isOutOfDistribution).toBe(true)
    expect(state.changepoint).toEqual({ detected: false, since: null })
  })

  it('still computes macro features without any instrument', () => {
    const market = store({
      series: observations(
        'ecb:ESTR',
        SESSIONS.map(() => 3.2),
        SESSIONS
      ),
    })
    const frame = frameOf(market)
    expect(frame.referenceInstrumentId).toBeNull()
    expect(frame.dates).toEqual(SESSIONS)
    const features = latestRegimeFeatures(frame)
    expect(features.find(feature => feature.id === 'rates.short_rate')?.value).toBe(3.2)
    expect(missingRegimeDimensions(features)).not.toContain('rates')
    expect(missingRegimeDimensions(features)).toContain('volatility')
  })
})
