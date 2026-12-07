/**
 * Counterfactual value of a decision (docs/finance-os-intelligence/06 §10):
 * the portfolio at a horizon if nothing had been done, against the same
 * portfolio with every recommended trade applied at its reference price.
 * Prices come from what was observed at the horizon; a missing price makes
 * the comparison partial, and the coverage says how much value was priced.
 * Taxes, fees and cash returns are left out: this measures the market effect
 * of following the decision, not its full economics.
 */

export type CounterfactualHolding = {
  instrumentId: string
  quantity: number
  /** Value at the decision; used for the coverage ratio. */
  valueEur: number | null
}

export type CounterfactualTrade = {
  action: string
  instrumentId: string | null
  amountEur: number | null
  referencePriceEur: number | null
}

const BUY = new Set(['BUY', 'ADD'])
const SELL = new Set(['SELL', 'REDUCE', 'DE_RISK', 'REBALANCE', 'HARVEST', 'MOVE'])

const round2 = (value: number) => Math.round(value * 100) / 100

export const evaluateCounterfactual = (input: {
  holdings: CounterfactualHolding[]
  trades: CounterfactualTrade[]
  /** EUR price of each instrument at the horizon; absent = unknown. */
  pricesAtHorizon: ReadonlyMap<string, number>
}) => {
  const doNothing = new Map<string, number>()
  for (const holding of input.holdings) {
    if (holding.instrumentId.startsWith('cash:')) continue
    doNothing.set(
      holding.instrumentId,
      (doNothing.get(holding.instrumentId) ?? 0) + holding.quantity
    )
  }
  const followed = new Map(doNothing)
  let cashDelta = 0
  let applied = 0
  for (const trade of input.trades) {
    const side = BUY.has(trade.action) ? 1 : SELL.has(trade.action) ? -1 : 0
    if (
      side === 0 ||
      !trade.instrumentId ||
      trade.amountEur === null ||
      !trade.referencePriceEur ||
      trade.referencePriceEur <= 0
    ) {
      continue
    }
    const quantity = trade.amountEur / trade.referencePriceEur
    followed.set(trade.instrumentId, (followed.get(trade.instrumentId) ?? 0) + side * quantity)
    cashDelta -= side * trade.amountEur
    applied += 1
  }

  const totalAtDecision = input.holdings
    .filter(holding => !holding.instrumentId.startsWith('cash:'))
    .reduce((sum, holding) => sum + (holding.valueEur ?? 0), 0)
  const pricedAtDecision = input.holdings
    .filter(
      holding =>
        !holding.instrumentId.startsWith('cash:') && input.pricesAtHorizon.has(holding.instrumentId)
    )
    .reduce((sum, holding) => sum + (holding.valueEur ?? 0), 0)

  const valueOf = (positions: Map<string, number>) => {
    let total = 0
    for (const [instrumentId, quantity] of positions) {
      const price = input.pricesAtHorizon.get(instrumentId)
      if (price === undefined) continue
      total += quantity * price
    }
    return total
  }
  // Every traded instrument must be priced, otherwise the comparison is meaningless.
  const tradedPriced = input.trades.every(
    trade =>
      !trade.instrumentId ||
      input.pricesAtHorizon.has(trade.instrumentId) ||
      trade.amountEur === null
  )
  const doNothingEur = valueOf(doNothing)
  const followedEur = valueOf(followed) + cashDelta
  return {
    tradesApplied: applied,
    coverage:
      totalAtDecision > 0 ? Math.round((pricedAtDecision / totalAtDecision) * 100) / 100 : null,
    doNothingEur: tradedPriced ? round2(doNothingEur) : null,
    followedEur: tradedPriced ? round2(followedEur) : null,
    deltaEur: tradedPriced ? round2(followedEur - doNothingEur) : null,
  }
}
