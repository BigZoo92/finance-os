import type { AssetClass } from '../decision/types'
import { createPrng } from '../evaluation/prng'
import type { DailyBar, MarketInstrument, MarketStore, SeriesObservation } from './types'

/**
 * Seeded synthetic markets for tests, canaries and power studies: GARCH(1,1)
 * daily returns with an optional known drift, weekday sessions, bars that
 * become available at 17:00 UTC on their session. Never used in decisions.
 */

export type SyntheticInstrumentSpec = {
  id: string
  assetClass?: AssetClass
  calendar?: MarketInstrument['calendar']
  /** Annual log drift (known "true" expected return). */
  annualDrift?: number
  /** Annual long-run volatility. */
  annualVolatility?: number
  garch?: { alpha: number; beta: number }
  /** Daily log-return shock added on given sessions (event studies). */
  shocks?: Readonly<Record<string, number>>
  /**
   * AR(1) coefficient of the daily shocks (default 0). Positive values make
   * h-day variance exceed h times the daily one: a model that scales daily
   * volatility by √h is then too narrow (variance-ratio misspecification).
   */
  autocorrelation?: number
  startClose?: number
}

export type SyntheticMarketSpec = {
  seed: number
  start: string
  sessions: number
  instruments: readonly SyntheticInstrumentSpec[]
  /** Constant €STR level in percent, published daily (true vintage); null for none. */
  estrPercent?: number | null
}

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

export const weekdaySessions = (start: string, count: number) => {
  const sessions: string[] = []
  let current = start
  while (sessions.length < count) {
    const weekday = new Date(`${current}T00:00:00Z`).getUTCDay()
    if (weekday !== 0 && weekday !== 6) sessions.push(current)
    current = addDays(current, 1)
  }
  return sessions
}

export const createSyntheticMarket = (spec: SyntheticMarketSpec): MarketStore => {
  const sessions = weekdaySessions(spec.start, spec.sessions)
  const prng = createPrng(spec.seed)
  const instruments: MarketInstrument[] = []
  const bars: DailyBar[] = []
  for (const instrumentSpec of spec.instruments) {
    instruments.push({
      id: instrumentSpec.id,
      name: instrumentSpec.id,
      kind: 'etf',
      assetClass: instrumentSpec.assetClass ?? 'equity',
      currency: 'EUR',
      calendar: instrumentSpec.calendar ?? 'XPAR',
      distribution: 'accumulating',
      isBroadIndex: true,
      peaEligible: true,
      listedFrom: sessions[0] ?? spec.start,
      tradable: true,
    })
    const longRunDaily = (instrumentSpec.annualVolatility ?? 0.16) ** 2 / 252
    const { alpha, beta } = instrumentSpec.garch ?? { alpha: 0.08, beta: 0.9 }
    const omega = longRunDaily * (1 - alpha - beta)
    const drift = (instrumentSpec.annualDrift ?? 0) / 252
    let variance = longRunDaily
    let close = instrumentSpec.startClose ?? 100
    const phi = instrumentSpec.autocorrelation ?? 0
    let previous = 0
    sessions.forEach((session, index) => {
      if (index > 0) {
        const innovation = Math.sqrt(variance) * prng.normal()
        // Stationary AR(1) with the same unconditional daily variance as the innovations.
        const shock = phi * previous + Math.sqrt(1 - phi * phi) * innovation
        previous = shock
        const extra = instrumentSpec.shocks?.[session] ?? 0
        close *= Math.exp(drift + shock + extra)
        variance = omega + alpha * innovation * innovation + beta * variance
      }
      bars.push({
        instrumentId: instrumentSpec.id,
        session,
        open: close,
        high: close,
        low: close,
        close,
        volume: 1_000_000,
        currency: 'EUR',
        priceBasis: 'raw',
        availableAt: `${session}T17:00:00.000Z`,
        recordedAt: `${session}T17:05:00.000Z`,
        source: 'synthetic',
        version: 1,
      })
    })
  }
  const series: SeriesObservation[] =
    spec.estrPercent === null || spec.estrPercent === undefined
      ? []
      : sessions.map(session => ({
          seriesId: 'ecb:ESTR',
          period: session,
          value: spec.estrPercent as number,
          availableAt: `${session}T18:00:00.000Z`,
          recordedAt: `${session}T18:05:00.000Z`,
          source: 'synthetic',
          vintageQuality: 'true_vintage' as const,
        }))
  return { instruments, bars, events: [], fx: [], series, compositions: [] }
}
