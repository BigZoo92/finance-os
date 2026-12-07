import type { Recommendation } from '@finance-os/finance-engine/decision'

/**
 * Matches recommended trades with the trades that later appear in the ledger
 * (07 §4). A match is recorded as a `reconciliation` response, distinct from
 * the owner's own answer, so adherence statistics rest on observed facts.
 * Matching is deliberately strict: same account, instrument and side, an EUR
 * amount within 25 % of the recommendation, inside the execution window.
 */

const BUY_ACTIONS = new Set(['BUY', 'ADD', 'CONTRIBUTE'])
const SELL_ACTIONS = new Set(['SELL', 'REDUCE', 'DE_RISK', 'REBALANCE', 'HARVEST'])
const DAY_MS = 86_400_000
const AMOUNT_TOLERANCE = 0.25
/** Grace after the recommendation's deadline (settlement, late sync). */
const GRACE_DAYS = 7

export type LedgerTrade = {
  sourceKey: string
  accountId: string
  instrumentId: string | null
  kind: string
  quantity: string | null
  unitPrice: string | null
  grossAmount: string | null
  currency: string
  occurredAt: Date
}

export type ReconciliationMatch = {
  recommendationId: string
  trade: LedgerTrade
  quantity: number | null
  unitPrice: number | null
  amountEur: number
}

export const sideOf = (action: string) =>
  BUY_ACTIONS.has(action) ? 'BUY' : SELL_ACTIONS.has(action) ? 'SELL' : null

export const matchRecommendations = (input: {
  recommendations: Array<{ recommendation: Recommendation; decidedAt: Date }>
  trades: LedgerTrade[]
}): ReconciliationMatch[] => {
  const used = new Set<string>()
  const matches: ReconciliationMatch[] = []
  const ordered = [...input.recommendations].sort(
    (left, right) =>
      left.decidedAt.getTime() - right.decidedAt.getTime() ||
      left.recommendation.id.localeCompare(right.recommendation.id)
  )
  for (const { recommendation, decidedAt } of ordered) {
    const side = sideOf(recommendation.action)
    const amount = recommendation.amountEur
    if (
      !side ||
      !recommendation.instrument ||
      !recommendation.accountId ||
      amount === null ||
      amount <= 0
    ) {
      continue
    }
    const start = decidedAt.getTime() - DAY_MS
    const deadline = recommendation.timing.notAfter
      ? Date.parse(`${recommendation.timing.notAfter}T23:59:59Z`)
      : decidedAt.getTime() + 30 * DAY_MS
    const end = deadline + GRACE_DAYS * DAY_MS
    const trade = input.trades
      .filter(
        candidate =>
          !used.has(candidate.sourceKey) &&
          candidate.kind === side &&
          candidate.accountId === recommendation.accountId &&
          candidate.instrumentId === recommendation.instrument?.id &&
          candidate.currency.toUpperCase() === 'EUR' &&
          candidate.occurredAt.getTime() >= start &&
          candidate.occurredAt.getTime() <= end
      )
      .map(candidate => ({ candidate, tradeAmount: Math.abs(Number(candidate.grossAmount ?? 0)) }))
      .filter(({ tradeAmount }) => Math.abs(tradeAmount - amount) <= AMOUNT_TOLERANCE * amount)
      .sort(
        (left, right) =>
          left.candidate.occurredAt.getTime() - right.candidate.occurredAt.getTime() ||
          left.candidate.sourceKey.localeCompare(right.candidate.sourceKey)
      )[0]
    if (!trade) continue
    used.add(trade.candidate.sourceKey)
    matches.push({
      recommendationId: recommendation.id,
      trade: trade.candidate,
      quantity:
        trade.candidate.quantity === null ? null : Math.abs(Number(trade.candidate.quantity)),
      unitPrice:
        trade.candidate.unitPrice === null ? null : Math.abs(Number(trade.candidate.unitPrice)),
      amountEur: Math.round(trade.tradeAmount * 100) / 100,
    })
  }
  return matches
}
