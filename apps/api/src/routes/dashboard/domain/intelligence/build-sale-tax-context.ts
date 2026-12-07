import type { LedgerRepository } from '@finance-os/db/ledger'
import type { DecisionInput, SaleTaxContext } from '@finance-os/finance-engine/decision'
import type { CtoTrade } from '@finance-os/finance-engine/tax'

/**
 * Tax context of a decision from the ledger. The CTO trade history is only
 * handed to the tax engine for instruments whose reconstructed position
 * matches the holdings exactly: a history with missing early purchases would
 * otherwise give a wrong average cost without any warning. Other lines use
 * the engine's labelled broker-cost approximation.
 *
 * Crypto stays unknown until the household history is complete (every
 * platform since 2019, or a declared opening acquisition price): the global
 * portfolio formula cannot be applied to a partial history.
 */

const QUANTITY_TOLERANCE = 1e-6

type LedgerTransactions = Awaited<ReturnType<LedgerRepository['transactionsAsOf']>>

export const buildSaleTaxContext = async (
  deps: { ledger: Pick<LedgerRepository, 'transactionsAsOf' | 'fxRateAsOf'> },
  input: { decision: DecisionInput; asOf: Date; knownAt: Date }
): Promise<SaleTaxContext> => {
  const { decision } = input
  const ctoAccountIds = decision.accounts
    .filter(account => account.wrapper === 'CTO')
    .map(account => account.id)
  const pfuRate = decision.rules.pfuRate?.value ?? null
  const base: SaleTaxContext = {
    ctoTrades: null,
    ctoLossCarryForwards: [],
    cryptoEvents: null,
    cryptoOpeningAcquisitionPriceEur: null,
    cryptoPortfolioValueEur: null,
    pfuRate,
  }
  if (ctoAccountIds.length === 0) return base

  const transactions = await deps.ledger.transactionsAsOf({
    asOf: input.asOf,
    knownAt: input.knownAt,
    accountIds: ctoAccountIds,
  })
  const trades = await toCtoTrades(deps, transactions, input.knownAt)

  const held = new Map<string, number>()
  for (const holding of decision.holdings) {
    if (!ctoAccountIds.includes(holding.accountId) || holding.assetClass === 'cash') continue
    held.set(holding.instrumentId, (held.get(holding.instrumentId) ?? 0) + holding.quantity)
  }
  const reconstructed = new Map<string, number>()
  for (const trade of trades.complete) {
    const sign = trade.side === 'BUY' ? 1 : -1
    reconstructed.set(
      trade.instrumentId,
      (reconstructed.get(trade.instrumentId) ?? 0) + sign * trade.quantity
    )
  }
  const covered = new Set(
    [...held.entries()]
      .filter(([instrumentId, quantity]) => {
        if (trades.unconvertible.has(instrumentId)) return false
        const rebuilt = reconstructed.get(instrumentId)
        return (
          rebuilt !== undefined &&
          Math.abs(rebuilt - quantity) <= QUANTITY_TOLERANCE * Math.max(1, quantity)
        )
      })
      .map(([instrumentId]) => instrumentId)
  )
  return {
    ...base,
    ctoTrades: trades.complete.filter(trade => covered.has(trade.instrumentId)),
  }
}

const toCtoTrades = async (
  deps: { ledger: Pick<LedgerRepository, 'fxRateAsOf'> },
  transactions: LedgerTransactions,
  knownAt: Date
) => {
  const fxCache = new Map<string, number | null>()
  const toEurRate = async (currency: string, date: string) => {
    const upper = currency.toUpperCase()
    if (upper === 'EUR') return 1
    const key = `${upper}:${date}`
    if (!fxCache.has(key)) {
      const fx = await deps.ledger.fxRateAsOf({
        baseCurrency: 'EUR',
        quoteCurrency: upper,
        date,
        knownAt,
      })
      fxCache.set(key, fx ? Number(fx.rate) : null)
    }
    const rate = fxCache.get(key) ?? null
    return rate && rate > 0 ? 1 / rate : null
  }

  const complete: CtoTrade[] = []
  const unconvertible = new Set<string>()
  for (const transaction of transactions) {
    if (transaction.kind !== 'BUY' && transaction.kind !== 'SELL') continue
    if (!transaction.instrumentId) continue
    const quantity = Math.abs(Number(transaction.quantity ?? 0))
    const unitPrice = Math.abs(Number(transaction.unitPrice ?? 0))
    const date = transaction.occurredAt.toISOString().slice(0, 10)
    const rate = await toEurRate(transaction.currency, date)
    if (rate === null || !(quantity > 0) || !(unitPrice > 0)) {
      unconvertible.add(transaction.instrumentId)
      continue
    }
    const fees = Math.abs(Number(transaction.fees ?? 0)) + Math.abs(Number(transaction.taxes ?? 0))
    complete.push({
      id: transaction.sourceKey,
      side: transaction.kind,
      instrumentId: transaction.instrumentId,
      accountId: transaction.accountId,
      date,
      quantity,
      unitPrice,
      currency: transaction.currency,
      grossAmountEur: Math.round(quantity * unitPrice * rate * 100) / 100,
      feesEur: Math.round(fees * rate * 100) / 100,
    })
  }
  return { complete, unconvertible }
}
