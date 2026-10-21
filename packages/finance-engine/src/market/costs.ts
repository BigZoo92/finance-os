import type { MarketInstrument } from './types'

/**
 * Explicit trading cost model. A backtest without one cannot promote a
 * strategy (alphafabric brief, "Backtest realism"). Every default is a
 * documented assumption to be calibrated against real fills (paper trading
 * validates execution, including this model).
 *
 * Cost of a trade of notional N (EUR):
 *   commission(venue, N) + N × (half-spread + slippage + FX conversion) / 10 000
 */

export type VenueFeeSchedule = {
  readonly venueId: string
  /** Fixed fee per order in EUR. */
  readonly fixedEur: number
  /** Proportional fee in basis points of the notional. */
  readonly bps: number
  readonly minimumEur: number
  readonly maximumEur: number | null
  readonly source: string
}

export type CostModel = {
  readonly version: string
  readonly venues: Readonly<Record<string, VenueFeeSchedule>>
  /** Half bid-ask spread in bps, by instrument kind and liquidity tier. */
  readonly halfSpreadBps: (instrument: MarketInstrument) => number
  /** Market impact in bps for a notional, given average daily traded value (EUR) when known. */
  readonly slippageBps: (notionalEur: number, averageDailyValueEur: number | null) => number
  /** Conversion cost in bps when the instrument currency is not EUR. */
  readonly fxBps: (currency: string) => number
}

export const DEFAULT_VENUE_FEES: Readonly<Record<string, VenueFeeSchedule>> = {
  trade_republic: {
    venueId: 'trade_republic',
    fixedEur: 1,
    bps: 0,
    minimumEur: 1,
    maximumEur: null,
    source:
      'Trade Republic, frais externes de 1 € par ordre (hors plans d’investissement) — hypothèse à vérifier',
  },
  ibkr: {
    venueId: 'ibkr',
    fixedEur: 0,
    bps: 5,
    minimumEur: 3,
    maximumEur: 29,
    source: 'IBKR, tarification fixe ETF Europe 0,05 % min. 3 € max. 29 € — hypothèse à vérifier',
  },
  crypto_exchange: {
    venueId: 'crypto_exchange',
    fixedEur: 0,
    bps: 10,
    minimumEur: 0,
    maximumEur: null,
    source: 'Frais taker spot 0,10 % — hypothèse à vérifier selon la plateforme autorisée retenue',
  },
  none: {
    venueId: 'none',
    fixedEur: 0,
    bps: 0,
    minimumEur: 0,
    maximumEur: null,
    source: 'livrets, fonds euros : pas de frais de transaction',
  },
}

export const DEFAULT_COST_MODEL: CostModel = {
  version: 'costs-1',
  venues: DEFAULT_VENUE_FEES,
  halfSpreadBps: instrument => {
    if (instrument.kind === 'crypto') return 5
    if (instrument.assetClass === 'money_market') return 1
    // Broad, liquid UCITS ETFs quote a few bps; other lines more.
    return instrument.isBroadIndex ? 4 : 12
  },
  // Square-root impact (Almgren et al. 2005) with a coefficient of 10 bps at
  // 1 % of daily value; household orders are usually far below that.
  slippageBps: (notional, averageDailyValue) =>
    averageDailyValue && averageDailyValue > 0
      ? 10 * Math.sqrt(notional / (0.01 * averageDailyValue))
      : 2,
  fxBps: currency => (currency === 'EUR' ? 0 : 5),
}

export type TradeCost = {
  readonly commissionEur: number
  readonly spreadEur: number
  readonly slippageEur: number
  readonly fxEur: number
  readonly totalEur: number
}

export const tradeCost = (
  model: CostModel,
  input: {
    readonly venueId: string
    readonly instrument: MarketInstrument
    readonly notionalEur: number
    readonly averageDailyValueEur?: number | null
  }
): TradeCost => {
  const notional = Math.abs(input.notionalEur)
  if (notional === 0)
    return { commissionEur: 0, spreadEur: 0, slippageEur: 0, fxEur: 0, totalEur: 0 }
  const venue = model.venues[input.venueId]
  if (!venue) throw new RangeError(`no fee schedule for venue ${input.venueId}`)
  let commission = venue.fixedEur + (notional * venue.bps) / 10_000
  commission = Math.max(commission, venue.minimumEur)
  if (venue.maximumEur !== null) commission = Math.min(commission, venue.maximumEur)
  const spread = (notional * model.halfSpreadBps(input.instrument)) / 10_000
  const slippage =
    (notional * model.slippageBps(notional, input.averageDailyValueEur ?? null)) / 10_000
  const fx = (notional * model.fxBps(input.instrument.currency)) / 10_000
  return {
    commissionEur: commission,
    spreadEur: spread,
    slippageEur: slippage,
    fxEur: fx,
    totalEur: commission + spread + slippage + fx,
  }
}

/** Fee schedule of each venue, from its id (unknown venues are left to the caller's prudent default). */
export const feeSchedulesOfVenues = (venueIds: readonly string[]) => {
  const schedules: Record<string, string> = {}
  for (const venueId of venueIds) {
    const id = venueId.toLowerCase()
    if (id.includes('trade_republic')) schedules[venueId] = 'trade_republic'
    else if (id.includes('ibkr') || id.includes('interactive')) schedules[venueId] = 'ibkr'
    else if (
      id.includes('binance') ||
      id.includes('kraken') ||
      id.includes('coinbase') ||
      id.includes('crypto')
    )
      schedules[venueId] = 'crypto_exchange'
  }
  return schedules
}
