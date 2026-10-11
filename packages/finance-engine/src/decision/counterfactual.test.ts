import { describe, expect, it } from 'bun:test'
import { evaluateCounterfactual } from './counterfactual'

describe('counterfactual value of a decision', () => {
  const holdings = [
    { instrumentId: 'isin:A', quantity: 10, valueEur: 1_000 },
    { instrumentId: 'isin:B', quantity: 5, valueEur: 500 },
    { instrumentId: 'cash:EUR', quantity: 2_000, valueEur: 2_000 },
  ]

  it('compares doing nothing with following the trades at their reference prices', () => {
    const result = evaluateCounterfactual({
      holdings,
      trades: [
        // Sell 300 € of A at 100 €, buy 300 € of B at 100 €.
        { action: 'REDUCE', instrumentId: 'isin:A', amountEur: 300, referencePriceEur: 100 },
        { action: 'BUY', instrumentId: 'isin:B', amountEur: 300, referencePriceEur: 100 },
        { action: 'PARK', instrumentId: null, amountEur: 1_000, referencePriceEur: null },
      ],
      // A fell to 80 €, B rose to 120 €.
      pricesAtHorizon: new Map([
        ['isin:A', 80],
        ['isin:B', 120],
      ]),
    })
    // Do nothing: 10×80 + 5×120 = 1 400. Followed: 7×80 + 8×120 = 1 520.
    expect(result).toEqual({
      tradesApplied: 2,
      coverage: 1,
      doNothingEur: 1_400,
      followedEur: 1_520,
      deltaEur: 120,
    })
  })

  it('counts the cash of a contribution, so buying is not free', () => {
    const result = evaluateCounterfactual({
      holdings,
      trades: [{ action: 'BUY', instrumentId: 'isin:A', amountEur: 1_000, referencePriceEur: 100 }],
      pricesAtHorizon: new Map([
        ['isin:A', 100],
        ['isin:B', 100],
      ]),
    })
    expect(result.deltaEur).toBe(0)
  })

  it('refuses to conclude when a traded instrument has no price at the horizon', () => {
    const result = evaluateCounterfactual({
      holdings,
      trades: [{ action: 'SELL', instrumentId: 'isin:B', amountEur: 200, referencePriceEur: 100 }],
      pricesAtHorizon: new Map([['isin:A', 90]]),
    })
    expect(result).toMatchObject({ deltaEur: null, followedEur: null, coverage: 0.67 })
  })
})
