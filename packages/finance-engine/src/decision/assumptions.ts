import type { AssetClass } from './types'

export const CORE_ENGINE_VERSION = 'core-engine-1.0.0'

/**
 * Versioned engine parameters. These are long-run policy assumptions and
 * operating conventions, not forecasts: the core never tilts on a return
 * forecast (docs/finance-os-intelligence/05 §0, principle 2).
 */
export const ENGINE_ASSUMPTIONS = {
  version: 'engine-assumptions-2026-10',
  /** CRRA risk aversion used for certainty-equivalent figures. */
  riskAversion: 3,
  /** Annual excess return over cash and volatility per class (equilibrium-style, rounded). */
  classes: {
    equity: { excessReturn: 0.04, volatility: 0.16 },
    bond: { excessReturn: 0.01, volatility: 0.06 },
    money_market: { excessReturn: 0, volatility: 0.005 },
    euro_fund: { excessReturn: 0.005, volatility: 0.01 },
    cash: { excessReturn: 0, volatility: 0 },
    crypto: { excessReturn: 0, volatility: 0.7 },
    stablecoin: { excessReturn: 0, volatility: 0.05 },
    real_estate: { excessReturn: 0.02, volatility: 0.15 },
    other: { excessReturn: 0, volatility: 0.2 },
    unclassified: { excessReturn: 0, volatility: 0.2 },
  } satisfies Record<AssetClass, { excessReturn: number; volatility: number }>,
  /** Idiosyncratic volatility of a single stock beyond the market. */
  singleLineIdiosyncraticVolatility: 0.25,
  /** Cash kept on current accounts for day-to-day spending, in months of essential spend. */
  operatingCashMonths: 1,
  bufferMonthsByStability: { stable: 3, variable: 4.5, irregular: 6 },
  /** Goals due within this many months are fully reserved in the buffer. */
  goalFullReserveMonths: 24,
  /** Goals due within this many months are half reserved. */
  goalPartialReserveMonths: 60,
  goalPartialReserveShare: 0.5,
  /** Annual after-tax advantage of holding long-term equity in the PEA rather than a CTO (HH-20). */
  peaLocationAdvantage: 0.006,
  /** Horizon over which one-off taxes and fees are spread when comparing with annual gains. */
  costAmortizationYears: 5,
  /** Limit-order collar around the reference price. */
  collarPct: { default: 0.01, crypto: 0.02 },
  /** Smallest order worth placing. */
  minimumOrderEur: 50,
  /** Default tolerance band for the crypto risk budget. */
  cryptoBand: 0.01,
  /** Months over which contributions may absorb a drift before a sale is considered. */
  driftAbsorptionMonths: 6,
  /** Days after the decision by which an order should be placed. */
  executionWindowDays: 7,
} as const

export type EngineAssumptions = typeof ENGINE_ASSUMPTIONS

/** Classes that belong to the invested core (excluding the liquidity buffer and crypto). */
export const CORE_CLASSES: readonly AssetClass[] = [
  'equity',
  'bond',
  'money_market',
  'euro_fund',
  'real_estate',
  'other',
  'unclassified',
]

export const LIQUID_WRAPPERS = ['CURRENT', 'LIVRET_A', 'LDDS', 'LEP', 'SAVINGS_OTHER'] as const
export const INVESTMENT_WRAPPERS = ['PEA', 'PEA_PME', 'CTO', 'ASSURANCE_VIE', 'PER'] as const
