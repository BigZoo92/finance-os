import type { EnsureInstrumentInput, LedgerAccountInput } from '@finance-os/db/ledger'
import type {
  ExternalInvestmentCanonicalAccount,
  ExternalInvestmentCanonicalCashFlow,
  ExternalInvestmentCanonicalPosition,
  ExternalInvestmentCanonicalTrade,
  ExternalInvestmentNormalizedSnapshot,
} from '@finance-os/external-investments'
import {
  absDecimal,
  asRecord,
  cashLine,
  countSkip,
  dedupeTransactionDrafts,
  emptyLedgerBatch,
  type LedgerBatch,
  type LedgerHoldingLineDraft,
  type LedgerTransactionDraft,
  negateDecimal,
  parseProviderTimestamp,
  toDecimal,
} from './batch'

/** Fiat currencies a Binance Spot wallet can hold: cash, not crypto. */
const BINANCE_FIAT = new Set([
  'EUR',
  'USD',
  'GBP',
  'CHF',
  'JPY',
  'CAD',
  'AUD',
  'TRY',
  'BRL',
  'PLN',
  'RON',
  'CZK',
  'ZAR',
  'UAH',
  'MXN',
  'ARS',
])

/** Fiat-pegged tokens: crypto assets whose kind is `stablecoin`. */
const BINANCE_STABLECOINS = new Set([
  'USDT',
  'USDC',
  'EURC',
  'FDUSD',
  'DAI',
  'BUSD',
  'TUSD',
  'USDP',
  'PYUSD',
  'EURI',
  'AEUR',
  'USDS',
  'USDE',
])

/**
 * Quote assets of the symbols the worker fetches trades for (kept aligned with
 * `BINANCE_TRADE_QUOTE_ASSETS` in external-investments-sync.ts), longest
 * first so `BTCFDUSD` splits on FDUSD and `BTCUSDT` on USDT.
 */
const BINANCE_SPLIT_QUOTES = ['FDUSD', 'USDT', 'USDC', 'BUSD', 'EUR', 'USD', 'BTC', 'ETH', 'BNB']

export const splitBinanceSymbol = (symbol: string) => {
  const upper = symbol.toUpperCase()
  const quote = BINANCE_SPLIT_QUOTES.find(
    candidate => upper.endsWith(candidate) && upper.length > candidate.length
  )
  return quote ? { base: upper.slice(0, -quote.length), quote } : null
}

export const binanceLedgerAccountId = (accountExternalId: string) =>
  `binance:${accountExternalId.replace(/^binance:/, '')}`

const isFiat = (asset: string) => BINANCE_FIAT.has(asset)

const binanceAssetInstrument = (asset: string, name: string): EnsureInstrumentInput =>
  isFiat(asset)
    ? { kind: 'cash', name: `${asset} cash`, currency: asset, source: 'binance' }
    : {
        kind: BINANCE_STABLECOINS.has(asset) ? 'stablecoin' : 'crypto',
        name,
        source: 'binance',
        aliases: [{ scheme: 'BINANCE_ASSET', value: asset }],
      }

const mapBinanceAccount = (account: ExternalInvestmentCanonicalAccount): LedgerAccountInput => ({
  id: binanceLedgerAccountId(account.accountExternalId),
  wrapper: 'CRYPTO',
  displayName: account.accountAlias ?? 'Binance Spot',
  // A Spot wallet has no base currency; EUR is the owner's reference currency.
  currency: 'EUR',
  source: 'binance',
  sourceRef: account.accountExternalId,
  institution: 'Binance',
  venueId: 'binance_fr',
  metadata: { accountType: account.accountType, currencyAssumed: true },
})

const positionAsset = (position: ExternalInvestmentCanonicalPosition) =>
  (position.symbol ?? position.instrumentKey.replace(/^binance:asset:/, '')).toUpperCase()

type MappingContext = {
  batch: LedgerBatch
  accountId: string
  accountRef: string
  /** Coin names seen in the balances, so trade legs reuse them. */
  assetNames: ReadonlyMap<string, string>
  generatedAt: string
  fetchedAt: Date
  availableAtOf?: (legacyKey: string) => Date | undefined
}

const assetInstrument = (asset: string, context: MappingContext) =>
  binanceAssetInstrument(asset, context.assetNames.get(asset) ?? asset)

/**
 * The Spot balances as one complete snapshot observed when they were read:
 * account info lists every non-zero balance, so an absent asset is not held.
 */
const mapBinanceHoldings = (
  positions: readonly ExternalInvestmentCanonicalPosition[],
  context: MappingContext,
  accountExternalId: string
) => {
  const { batch } = context
  const observedAt = parseProviderTimestamp(context.generatedAt)
  if (!observedAt) {
    countSkip(batch, 'binanceSnapshotWithoutTimestamp')
    return
  }
  const lines = new Map<string, LedgerHoldingLineDraft>()
  for (const position of positions) {
    if (position.accountExternalId !== accountExternalId) continue
    const quantity = toDecimal(position.quantity)
    if (quantity === null) {
      countSkip(batch, 'binanceSnapshotWithUnknownQuantity')
      return
    }
    const asset = positionAsset(position)
    if (isFiat(asset)) {
      lines.set(asset, cashLine(asset, quantity, 'binance'))
      continue
    }
    const costBasis = toDecimal(position.costBasis)
    // Valuations resolved from tickers are derived values, not provider facts.
    const marketValue =
      position.valueSource === 'provider_reported' ? toDecimal(position.providerValue) : null
    lines.set(asset, {
      instrument: assetInstrument(asset, context),
      quantity,
      ...(costBasis === null
        ? {}
        : { costBasis, costBasisCurrency: position.costBasisCurrency?.toUpperCase() ?? null }),
      ...(marketValue === null
        ? {}
        : { marketValue, marketValueCurrency: position.valueCurrency?.toUpperCase() ?? null }),
    })
  }
  batch.snapshots.push({
    accountId: context.accountId,
    observedAt,
    availableAt: context.fetchedAt,
    isComplete: true,
    includesCash: true,
    lines: [...lines.values()].filter(line => line.quantity !== '0'),
  })
}

/** A cash flow dated `generatedAt` was undated: the normalizer's fallback is the sync time. */
const recordDate = (value: string, context: MappingContext) =>
  value === context.generatedAt ? null : parseProviderTimestamp(value)

/**
 * A Spot trade. Crypto against crypto (stablecoins included) is a
 * CRYPTO_EXCHANGE: `instrument`/`quantity` is what was given,
 * `counterInstrument`/`counterQuantity` what was received. Against fiat it is
 * a BUY or SELL of the crypto leg, priced in the fiat currency.
 */
const mapBinanceTrade = (
  trade: ExternalInvestmentCanonicalTrade,
  context: MappingContext
): LedgerTransactionDraft[] => {
  const { batch } = context
  const symbol = trade.symbol ?? ''
  const legs = splitBinanceSymbol(symbol)
  if (!legs) {
    countSkip(batch, 'binanceTradeWithUnknownPair')
    return []
  }
  if (trade.side === 'unknown') {
    countSkip(batch, 'binanceTradeWithoutDirection')
    return []
  }
  // Always the provider's execution time (`time`): the normalizer has no fallback here.
  const occurredAt = parseProviderTimestamp(trade.tradedAt)
  if (!occurredAt) {
    countSkip(batch, 'binanceTradeWithoutDate')
    return []
  }
  const baseQuantity = toDecimal(trade.quantity)
  const quoteQuantity = toDecimal(trade.grossAmount)
  if (baseQuantity === null || quoteQuantity === null) {
    countSkip(batch, 'binanceTradeWithoutQuantity')
    return []
  }
  const { base, quote } = legs
  if (isFiat(base) && isFiat(quote)) {
    countSkip(batch, 'binanceFiatOnlyTrade')
    return []
  }

  const bought = trade.side === 'buy'
  const sourceKey = `binance:${context.accountRef}:trade:${symbol}:${trade.providerTradeId}`
  const availableAt = context.availableAtOf?.(trade.tradeKey) ?? context.fetchedAt
  const price = toDecimal(trade.price)
  const common = {
    sourceKey,
    accountId: context.accountId,
    occurredAt,
    availableAt,
    label: symbol,
    externalId: trade.providerTradeId,
  }

  let draft: LedgerTransactionDraft
  if (!isFiat(base) && !isFiat(quote)) {
    draft = {
      ...common,
      kind: 'CRYPTO_EXCHANGE',
      instrument: assetInstrument(bought ? quote : base, context),
      quantity: absDecimal(bought ? quoteQuantity : baseQuantity),
      counterInstrument: assetInstrument(bought ? base : quote, context),
      counterQuantity: absDecimal(bought ? baseQuantity : quoteQuantity),
      unitPrice: price,
      currency: quote,
    }
  } else {
    const fiatIsBase = isFiat(base)
    const crypto = fiatIsBase ? quote : base
    const fiatAmount = absDecimal(fiatIsBase ? baseQuantity : quoteQuantity)
    // Buying the base when it is the crypto leg, or selling the fiat base, acquires crypto.
    const acquiresCrypto = fiatIsBase ? !bought : bought
    draft = {
      ...common,
      kind: acquiresCrypto ? 'BUY' : 'SELL',
      instrument: assetInstrument(crypto, context),
      quantity: absDecimal(fiatIsBase ? quoteQuantity : baseQuantity),
      // The pair price is fiat per crypto only when the crypto is the base.
      unitPrice: fiatIsBase ? null : price,
      grossAmount: acquiresCrypto ? negateDecimal(fiatAmount) : fiatAmount,
      currency: fiatIsBase ? base : quote,
    }
  }

  const fee = toDecimal(trade.feeAmount)
  const feeAsset = trade.feeAsset?.toUpperCase() ?? null
  if (fee === null || fee === '0') return [draft]
  if (feeAsset === null || feeAsset === draft.currency) {
    return [{ ...draft, fees: absDecimal(fee) }]
  }
  // A commission paid in another asset (BNB, or the received asset) is its own movement.
  return [
    draft,
    {
      ...common,
      sourceKey: `${sourceKey}:fee`,
      kind: 'FEE',
      instrument: assetInstrument(feeAsset, context),
      quantity: absDecimal(fee),
      grossAmount: negateDecimal(absDecimal(fee)),
      currency: feeAsset,
      label: `Commission ${symbol}`,
    },
  ]
}

/** Binance capital statuses: final success, final failure, else still pending. */
const TRANSFER_STATUSES = {
  deposit: { succeeded: new Set([1, 6]), failed: new Set([2, 7]), pending: new Set([0, 8]) },
  withdrawal: { succeeded: new Set([6]), failed: new Set([1, 3, 5]), pending: new Set([0, 2, 4]) },
} as const

const mapBinanceTransfer = (
  flow: ExternalInvestmentCanonicalCashFlow,
  context: MappingContext
): LedgerTransactionDraft | null => {
  const { batch } = context
  if (flow.type !== 'deposit' && flow.type !== 'withdrawal') {
    countSkip(batch, 'binanceUnsupportedCashFlow')
    return null
  }
  const status = asRecord(flow.metadata)?.status
  const statuses = TRANSFER_STATUSES[flow.type]
  let isVoid = false
  if (typeof status === 'number') {
    if (statuses.pending.has(status)) {
      // Recorded once final, by a later sync.
      countSkip(batch, 'binancePendingTransfer')
      return null
    }
    if (statuses.failed.has(status)) {
      // Kept as a void fact so a transfer recorded earlier is retracted.
      isVoid = true
    } else if (!statuses.succeeded.has(status)) {
      countSkip(batch, 'binanceTransferWithUnknownStatus')
      return null
    }
  }
  const occurredAt = recordDate(flow.occurredAt, context)
  if (!occurredAt) {
    countSkip(batch, 'binanceTransferWithoutDate')
    return null
  }
  const asset = (flow.asset ?? flow.currency)?.toUpperCase()
  const amount = toDecimal(flow.amount)
  if (!asset || amount === null) {
    countSkip(batch, 'binanceTransferWithoutAmount')
    return null
  }
  const fee = toDecimal(flow.feeAmount)
  const network = asRecord(flow.metadata)?.network
  return {
    sourceKey: `binance:${context.accountRef}:${flow.type}:${flow.providerCashFlowId}`,
    accountId: context.accountId,
    kind: flow.type === 'deposit' ? 'TRANSFER_IN' : 'TRANSFER_OUT',
    instrument: assetInstrument(asset, context),
    quantity: absDecimal(amount),
    fees: fee === null || fee === '0' ? null : absDecimal(fee),
    currency: asset,
    occurredAt,
    availableAt: context.availableAtOf?.(flow.cashFlowKey) ?? context.fetchedAt,
    label: typeof network === 'string' && network.length > 0 ? network : null,
    externalId: flow.providerCashFlowId,
    isVoid,
  }
}

/**
 * One normalized Binance Spot snapshot as ledger facts: the CRYPTO account,
 * a complete balance snapshot observed at `generatedAt` (unless `holdings` is
 * false), its trades and its deposits and withdrawals.
 */
export const mapBinanceSnapshot = ({
  snapshot,
  fetchedAt,
  holdings = true,
  availableAtOf,
}: {
  snapshot: ExternalInvestmentNormalizedSnapshot
  /** When the worker had the data: `available_at` of its facts. */
  fetchedAt: Date
  holdings?: boolean
  /** Per-record availability (backfill: the legacy row's first sighting), by trade/cash-flow key. */
  availableAtOf?: (legacyKey: string) => Date | undefined
}): LedgerBatch => {
  const batch = emptyLedgerBatch()
  const assetNames = new Map(
    snapshot.positions.map(position => [positionAsset(position), position.name])
  )

  for (const account of snapshot.accounts) {
    batch.accounts.push(mapBinanceAccount(account))
    const context: MappingContext = {
      batch,
      accountId: binanceLedgerAccountId(account.accountExternalId),
      accountRef: account.accountExternalId.replace(/^binance:/, ''),
      assetNames,
      generatedAt: snapshot.generatedAt,
      fetchedAt,
      ...(availableAtOf ? { availableAtOf } : {}),
    }
    if (holdings) {
      mapBinanceHoldings(snapshot.positions, context, account.accountExternalId)
    }
    const drafts: LedgerTransactionDraft[] = []
    for (const trade of snapshot.trades) {
      if (trade.accountExternalId === account.accountExternalId) {
        drafts.push(...mapBinanceTrade(trade, context))
      }
    }
    for (const flow of snapshot.cashFlows) {
      if (flow.accountExternalId !== account.accountExternalId) continue
      const draft = mapBinanceTransfer(flow, context)
      if (draft) drafts.push(draft)
    }
    batch.transactions.push(...dedupeTransactionDrafts(drafts))
  }
  return batch
}
