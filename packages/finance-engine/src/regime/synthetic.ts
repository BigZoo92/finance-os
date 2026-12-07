/**
 * Seeded synthetic market with known volatility regimes, for the regime
 * engine's tests and benchmark (not exported from `./index.ts`). A hidden
 * 3-state Markov chain (0 calm, 1 normal, 2 stressed) sets the volatility and
 * the cross-sectional correlation of one-factor equity returns, and drives
 * the implied-volatility and credit-spread series.
 */
import { createPrng } from '../evaluation/prng'
import type {
  DailyBar,
  FxObservation,
  IsoDate,
  MarketInstrument,
  MarketStore,
  SeriesObservation,
} from '../market/types'
import { dayNumber, isoFromDayNumber } from './internal'

export type SyntheticMarketOptions = {
  readonly seed: number
  readonly sessions: number
  readonly instruments: number
  /** First session (a weekday); sessions are Monday to Friday. */
  readonly startDate?: IsoDate
  /** Annualised volatility of each state. */
  readonly volatility?: readonly [number, number, number]
  /** Pairwise correlation of each state. */
  readonly correlation?: readonly [number, number, number]
  /** Mean sessions spent in a state before switching. */
  readonly meanDuration?: number
  /** Adds €STR, euro yields, HY OAS, VIX and EUR/USD. */
  readonly withMacro?: boolean
  /** Initial state (default 1, normal). */
  readonly initialState?: 0 | 1 | 2
  /** Forced state of each session (replaces the Markov chain). */
  readonly statePath?: ArrayLike<number>
}

export type SyntheticMarket = {
  readonly store: MarketStore
  readonly sessions: readonly IsoDate[]
  /** True hidden state of each session. */
  readonly states: Int8Array
  readonly instrumentIds: readonly string[]
}

const instrument = (id: string, listedFrom: IsoDate, isBroadIndex: boolean): MarketInstrument => ({
  id,
  name: id,
  kind: 'etf',
  assetClass: 'equity',
  currency: 'EUR',
  calendar: 'XPAR',
  distribution: 'accumulating',
  isBroadIndex,
  peaEligible: true,
  listedFrom,
  tradable: true,
})

/** Weekday sessions starting at `startDate`. */
export const weekdaySessions = (startDate: IsoDate, count: number): IsoDate[] => {
  const sessions: IsoDate[] = []
  // 1970-01-01 was a Thursday: (day + 3) mod 7 is 0 on Mondays.
  for (let day = dayNumber(startDate); sessions.length < count; day += 1) {
    if ((((day + 3) % 7) + 7) % 7 < 5) sessions.push(isoFromDayNumber(day))
  }
  return sessions
}

export const syntheticRegimeMarket = ({
  seed,
  sessions: count,
  instruments: instrumentCount,
  startDate = '2000-01-03',
  volatility = [0.08, 0.16, 0.4],
  correlation = [0.2, 0.45, 0.8],
  meanDuration = 120,
  withMacro = true,
  initialState = 1,
  statePath,
}: SyntheticMarketOptions): SyntheticMarket => {
  const prng = createPrng(seed)
  const sessions = weekdaySessions(startDate, count)
  const states = new Int8Array(count)
  let state: number = initialState
  for (let t = 0; t < count; t += 1) {
    if (t > 0 && prng.uniform() < 1 / meanDuration) state = (state + 1 + prng.integer(2)) % 3
    states[t] = statePath ? (statePath[t] as number) : state
  }
  const instrumentIds = Array.from(
    { length: instrumentCount },
    (_, i) => `EQ${String(i).padStart(2, '0')}`
  )
  const instruments = instrumentIds.map((id, i) => instrument(id, startDate, i === 0))
  const bars: DailyBar[] = []
  const closes = new Float64Array(instrumentCount).fill(100)
  const series: SeriesObservation[] = []
  const fx: FxObservation[] = []
  let shortRate = 2
  let yield2y = 2.5
  let yield10y = 3.5
  let eurUsd = 1.1
  for (let t = 0; t < count; t += 1) {
    const session = sessions[t] as IsoDate
    const s = states[t] as number
    const dailyVolatility = (volatility[s] as number) / Math.sqrt(252)
    const rho = correlation[s] as number
    const factor = prng.normal()
    for (let i = 0; i < instrumentCount; i += 1) {
      if (t > 0) {
        const shock = Math.sqrt(rho) * factor + Math.sqrt(1 - rho) * prng.normal()
        closes[i] = (closes[i] as number) * Math.exp(dailyVolatility * shock)
      }
      bars.push({
        instrumentId: instrumentIds[i] as string,
        session,
        open: null,
        high: null,
        low: null,
        close: closes[i] as number,
        volume: null,
        currency: 'EUR',
        priceBasis: 'split_adjusted',
        availableAt: `${session}T17:30:00.000Z`,
        recordedAt: `${session}T18:00:00.000Z`,
        source: 'synthetic',
        version: 1,
      })
    }
    if (!withMacro) continue
    shortRate += 0.01 * prng.normal()
    yield2y += 0.03 * prng.normal()
    yield10y += 0.03 * prng.normal()
    eurUsd *= Math.exp((0.08 / Math.sqrt(252)) * prng.normal())
    const observation = (seriesId: string, value: number): SeriesObservation => ({
      seriesId,
      period: session,
      value,
      availableAt: `${session}T19:00:00.000Z`,
      recordedAt: `${session}T19:30:00.000Z`,
      source: 'synthetic',
      vintageQuality: 'true_vintage',
    })
    series.push(
      observation('ecb:ESTR', shortRate),
      observation('ecb:YC_AAA_SPOT_2Y', yield2y),
      observation('ecb:YC_AAA_SPOT_10Y', yield10y),
      observation('US_HY_OAS', 3 + 2 * s + 0.2 * prng.normal()),
      observation('VIX', 100 * (volatility[s] as number) * Math.exp(0.1 * prng.normal()))
    )
    fx.push({
      base: 'EUR',
      quote: 'USD',
      date: session,
      rate: eurUsd,
      availableAt: `${session}T15:00:00.000Z`,
      recordedAt: `${session}T15:30:00.000Z`,
      source: 'synthetic',
    })
  }
  return {
    store: { instruments, bars, events: [], fx, series, compositions: [] },
    sessions,
    states,
    instrumentIds,
  }
}
