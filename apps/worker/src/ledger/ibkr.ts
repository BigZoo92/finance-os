import type { EnsureInstrumentInput, LedgerAccountInput } from '@finance-os/db/ledger'
import type {
  ExternalInvestmentCanonicalAccount,
  ExternalInvestmentCanonicalCashFlow,
  ExternalInvestmentCanonicalInstrument,
  ExternalInvestmentCanonicalPosition,
  ExternalInvestmentCanonicalTrade,
  ExternalInvestmentNormalizedSnapshot,
} from '@finance-os/external-investments'
import { selectLatestIbkrFlexStatements } from '@finance-os/external-investments/normalizer'
import {
  absDecimal,
  asRecord,
  cashLine,
  countSkip,
  decimalSign,
  dedupeTransactionDrafts,
  earliest,
  emptyLedgerBatch,
  endOfUtcDay,
  type LedgerBatch,
  type LedgerHoldingLineDraft,
  type LedgerInstrumentKindName,
  type LedgerTransactionDraft,
  type LedgerTransactionKindName,
  metadataString,
  negateDecimal,
  parseProviderDate,
  parseProviderTimestamp,
  toDecimal,
} from './batch'

/** Statement facts the normalizer does not keep, read from the same FlexStatement it normalizes. */
export type IbkrStatementFacts = {
  /** FlexStatement `toDate`: the day the statement's positions and cash describe. */
  reportDate: string | null
  /** The statement carries an OpenPositions section (possibly empty). */
  openPositionsReported: boolean
  /** AccountInformation attributes by account id. */
  accounts: ReadonlyMap<string, { ibEntity: string | null; dateOpened: string | null }>
}

const asArray = (value: unknown): unknown[] =>
  value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]

const stringAttribute = (record: Record<string, unknown> | null, key: string) => {
  const value = record?.[key]
  if (typeof value === 'string') return value.length > 0 ? value : null
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : null
}

/**
 * Reads the report date, the OpenPositions presence and the account entity of
 * a parsed Flex response. Like `normalizeIbkrFlexStatement`, only the latest
 * FlexStatement of each account describes holdings (a daily breakdown returns
 * one statement per day); with several accounts the report date is the latest.
 */
export const readIbkrStatementFacts = (statement: Record<string, unknown>): IbkrStatementFacts => {
  const accounts = new Map<string, { ibEntity: string | null; dateOpened: string | null }>()
  let reportDate: string | null = null
  let openPositionsReported = false
  for (const flex of selectLatestIbkrFlexStatements(statement)) {
    const container = flex.AccountInformation
    for (const rowValue of asArray(asRecord(container)?.AccountInformation ?? container)) {
      const row = asRecord(rowValue)
      const accountId = stringAttribute(row, 'accountId') ?? stringAttribute(flex, 'accountId')
      if (accountId) {
        accounts.set(accountId, {
          ibEntity: stringAttribute(row, 'ibEntity'),
          dateOpened: parseProviderDate(stringAttribute(row, 'dateOpened')),
        })
      }
    }
    const statementDate = parseProviderDate(stringAttribute(flex, 'toDate'))
    if (statementDate && (!reportDate || statementDate > reportDate)) reportDate = statementDate
    openPositionsReported ||= Object.hasOwn(flex, 'OpenPositions')
  }
  return { reportDate, openPositionsReported, accounts }
}

export const ibkrLedgerAccountId = (accountExternalId: string) => `ibkr:${accountExternalId}`

/** The normalizer's stand-in when a statement names no account: not a real account. */
const isUnidentifiedIbkrAccount = (accountExternalId: string) =>
  accountExternalId.startsWith('ibkr:flex:')

/** IBKR legal entity (AccountInformation `ibEntity`) to the account's country. */
const IBKR_ENTITY_COUNTRIES = new Map([
  ['IBIE', 'IE'],
  ['IBLLC', 'US'],
  ['IBUK', 'GB'],
  ['IBCE', 'HU'],
  ['IBAU', 'AU'],
  ['IBHK', 'HK'],
])

const mapIbkrAccount = (
  account: ExternalInvestmentCanonicalAccount,
  attributes: { ibEntity: string | null; dateOpened: string | null } | undefined
): LedgerAccountInput => {
  const ibEntity = attributes?.ibEntity ?? null
  // An EU client account is held by IBKR Ireland unless the statement names
  // another entity; an entity outside the table leaves the country unknown.
  const country = ibEntity === null ? 'IE' : (IBKR_ENTITY_COUNTRIES.get(ibEntity) ?? null)
  const baseCurrency = account.baseCurrency?.toUpperCase() ?? null
  return {
    id: ibkrLedgerAccountId(account.accountExternalId),
    wrapper: 'CTO',
    displayName: account.accountAlias ?? `IBKR ${account.accountExternalId}`,
    // The ledger needs a reference currency; EUR is assumed (and flagged) only
    // when the statement does not state the base currency.
    currency: baseCurrency ?? 'EUR',
    source: 'ibkr',
    sourceRef: account.accountExternalId,
    institution: 'Interactive Brokers',
    venueId: country ? `ibkr_${country.toLowerCase()}` : 'ibkr',
    country,
    ...(attributes?.dateOpened ? { openedAt: attributes.dateOpened } : {}),
    metadata: {
      accountType: account.accountType,
      ...(ibEntity ? { ibEntity } : {}),
      ...(baseCurrency ? {} : { currencyAssumed: true }),
    },
  }
}

const IBKR_INSTRUMENT_KINDS = new Map<string, LedgerInstrumentKindName>([
  ['equity', 'equity'],
  ['etf', 'etf'],
  ['fund', 'fund'],
  ['bond', 'bond'],
])

type IbkrInstrumentFields = Pick<
  ExternalInvestmentCanonicalInstrument,
  'instrumentKey' | 'symbol' | 'name' | 'currency' | 'assetClass' | 'isin' | 'conid'
>

/** ISIN first, then the IBKR contract id, then the symbol, as instrument identity. */
const ibkrSecurityInstrument = (instrument: IbkrInstrumentFields): EnsureInstrumentInput => ({
  kind: IBKR_INSTRUMENT_KINDS.get(instrument.assetClass) ?? 'other',
  name: instrument.name,
  source: 'ibkr',
  ...(instrument.currency ? { currency: instrument.currency.toUpperCase() } : {}),
  ...(instrument.isin ? { isin: instrument.isin } : {}),
  ...(instrument.conid
    ? { aliases: [{ scheme: 'IBKR_CONID' as const, value: instrument.conid }] }
    : {}),
  fallbackKey: instrument.conid
    ? `conid:${instrument.conid}`
    : instrument.symbol
      ? `symbol:${instrument.symbol}`
      : `key:${instrument.instrumentKey}`,
})

/**
 * Instrument of a trade. A trade of a security no longer held is not in the
 * statement's instruments: its key `ibkr:<conid | symbol | tradeId>` still
 * names the contract, except when it fell back to the trade id.
 */
const ibkrTradeInstrument = (
  trade: ExternalInvestmentCanonicalTrade,
  instrumentsByKey: ReadonlyMap<string, IbkrInstrumentFields>
): EnsureInstrumentInput | null => {
  const known = instrumentsByKey.get(trade.instrumentKey)
  if (known) return ibkrSecurityInstrument(known)
  const keyValue = trade.instrumentKey.replace(/^ibkr:/, '')
  if (keyValue.length === 0 || keyValue === trade.providerTradeId) return null
  const symbolOnly = trade.symbol !== null && keyValue === trade.symbol
  return ibkrSecurityInstrument({
    instrumentKey: trade.instrumentKey,
    symbol: trade.symbol,
    name: trade.symbol ?? keyValue,
    currency: trade.currency,
    assetClass: 'unknown',
    isin: null,
    conid: symbolOnly ? null : keyValue,
  })
}

/** Currency held by a cash OpenPosition; forex rows (`EUR.USD`) hold their base currency. */
const openPositionCashCurrency = (position: ExternalInvestmentCanonicalPosition) => {
  const symbol = position.symbol?.toUpperCase() ?? ''
  const pair = /^([A-Z]{3})\.[A-Z]{3}$/.exec(symbol)
  if (pair?.[1]) return pair[1]
  if (position.currency) return position.currency.toUpperCase()
  return /^[A-Z]{3}$/.test(symbol) ? symbol : null
}

/** Ending cash per currency from the account's CashReport, as kept by the normalizer. */
const readCashBalances = (accountMetadata: unknown) => {
  const rows = asRecord(accountMetadata)?.cashBalances
  if (!Array.isArray(rows)) return []
  return rows.flatMap(rowValue => {
    const row = asRecord(rowValue)
    const currency = typeof row?.currency === 'string' ? row.currency.toUpperCase() : null
    const amount = toDecimal(row?.endingCash) ?? toDecimal(row?.netCashBalance)
    return currency && currency !== 'BASE_SUMMARY' && amount !== null ? [{ currency, amount }] : []
  })
}

const isSyntheticPosition = (position: ExternalInvestmentCanonicalPosition) =>
  asRecord(position.metadata)?.synthetic === true

type MappingContext = {
  batch: LedgerBatch
  instrumentsByKey: ReadonlyMap<string, IbkrInstrumentFields>
  /** `generatedAt` of the snapshot: the normalizer's fallback for an undated record. */
  generatedAt: string
  fetchedAt: Date
  availableAtOf?: (legacyKey: string) => Date | undefined
}

/**
 * One complete snapshot of the account at the statement's report date:
 * OpenPositions rows plus the CashReport balances. Without a report date or
 * with a position of unknown quantity, the picture cannot be proven complete
 * and no snapshot is written.
 */
const mapIbkrHoldings = (
  account: ExternalInvestmentCanonicalAccount,
  positions: readonly ExternalInvestmentCanonicalPosition[],
  facts: IbkrStatementFacts,
  context: MappingContext
) => {
  const { batch } = context
  const rows = positions
    .filter(
      position =>
        position.accountExternalId === account.accountExternalId && !isSyntheticPosition(position)
    )
    .map(position => ({
      position,
      reportDate: parseProviderDate(metadataString(position.metadata, 'reportDate')),
    }))
  // Rows of several report dates (a multi-day query) describe several days:
  // only the latest day forms the current picture.
  const latestRowDate = rows.reduce<string | null>(
    (latest, row) =>
      row.reportDate && (!latest || row.reportDate > latest) ? row.reportDate : latest,
    null
  )
  const reportDate =
    latestRowDate ??
    facts.reportDate ??
    parseProviderDate(metadataString(asRecord(account.metadata)?.equitySummary, 'reportDate'))
  if (!reportDate) {
    countSkip(batch, 'ibkrSnapshotWithoutReportDate')
    return
  }

  const cashReportPresent = asRecord(account.metadata)?.cashReportPresent === true
  const lines = new Map<string, LedgerHoldingLineDraft>()
  for (const { position, reportDate: rowDate } of rows) {
    if (rowDate !== null && rowDate !== latestRowDate) continue
    const quantity = toDecimal(position.quantity)
    if (quantity === null) {
      countSkip(batch, 'ibkrSnapshotWithUnknownQuantity')
      return
    }
    if (position.assetClass === 'cash') {
      // The CashReport is the account's cash picture; cash OpenPositions only
      // stand in for it when the statement has no CashReport.
      if (cashReportPresent) continue
      const currency = openPositionCashCurrency(position)
      if (!currency) {
        countSkip(batch, 'ibkrSnapshotWithUnknownCashCurrency')
        return
      }
      lines.set(`cash:${currency}`, cashLine(currency, quantity, 'ibkr'))
      continue
    }
    const instrument = context.instrumentsByKey.get(position.instrumentKey) ?? {
      instrumentKey: position.instrumentKey,
      symbol: position.symbol,
      name: position.name,
      currency: position.currency,
      assetClass: position.assetClass,
      isin: null,
      conid: null,
    }
    const costBasis = toDecimal(position.costBasis)
    // Only a provider-reported value is a fact; market-cache valuations are derived.
    const marketValue =
      position.valueSource === 'provider_reported' ? toDecimal(position.providerValue) : null
    const valueCurrency = (position.valueCurrency ?? position.currency)?.toUpperCase() ?? null
    lines.set(position.instrumentKey, {
      instrument: ibkrSecurityInstrument(instrument),
      quantity,
      ...(costBasis === null
        ? {}
        : {
            costBasis,
            costBasisCurrency:
              (position.costBasisCurrency ?? position.currency)?.toUpperCase() ?? null,
          }),
      ...(marketValue === null ? {} : { marketValue, marketValueCurrency: valueCurrency }),
    })
  }
  if (cashReportPresent) {
    for (const balance of readCashBalances(account.metadata)) {
      lines.set(`cash:${balance.currency}`, cashLine(balance.currency, balance.amount, 'ibkr'))
    }
  }

  batch.snapshots.push({
    accountId: ibkrLedgerAccountId(account.accountExternalId),
    // Close of the report day, never later than the moment the statement was in hand.
    observedAt: earliest(endOfUtcDay(reportDate), context.fetchedAt),
    availableAt: context.fetchedAt,
    isComplete: true,
    includesCash: cashReportPresent,
    lines: [...lines.values()].filter(line => line.quantity !== '0'),
  })
}

/**
 * Date of a trade or cash movement. The normalizer dates an undated row with
 * the sync's `generatedAt` (millisecond ISO, a form Flex never emits): that is
 * not a provider date and the record is skipped.
 */
const recordDate = (value: string, context: MappingContext) =>
  value === context.generatedAt ? null : parseProviderTimestamp(value)

const mapIbkrTrade = (
  trade: ExternalInvestmentCanonicalTrade,
  context: MappingContext
): LedgerTransactionDraft[] => {
  const { batch } = context
  const occurredAt = recordDate(trade.tradedAt, context)
  if (!occurredAt) {
    countSkip(batch, 'ibkrTradeWithoutDate')
    return []
  }
  const currency = trade.currency?.toUpperCase()
  if (!currency) {
    countSkip(batch, 'ibkrTradeWithoutCurrency')
    return []
  }
  // IBKR signs the quantity (negative for sales, and reversed on a
  // cancellation), so the sign gives the effect; the side is the fallback.
  const quantity = toDecimal(trade.quantity)
  const sign = quantity === null ? 0 : decimalSign(quantity)
  const kind: LedgerTransactionKindName | null =
    sign > 0
      ? 'BUY'
      : sign < 0
        ? 'SELL'
        : trade.side === 'buy'
          ? 'BUY'
          : trade.side === 'sell'
            ? 'SELL'
            : null
  if (!kind) {
    countSkip(batch, 'ibkrTradeWithoutDirection')
    return []
  }
  const instrument = ibkrTradeInstrument(trade, context.instrumentsByKey)
  if (!instrument) countSkip(batch, 'ibkrTradeWithoutInstrument')

  const accountId = ibkrLedgerAccountId(trade.accountExternalId)
  const sourceKey = `ibkr:${trade.accountExternalId}:trade:${trade.providerTradeId}`
  const availableAt = context.availableAtOf?.(trade.tradeKey) ?? context.fetchedAt
  const gross = toDecimal(trade.grossAmount)
  const fee = toDecimal(trade.feeAmount)
  const feeCurrency = (trade.feeAsset ?? currency).toUpperCase()
  const hasFee = fee !== null && fee !== '0'

  const drafts: LedgerTransactionDraft[] = [
    {
      sourceKey,
      accountId,
      kind,
      ...(instrument ? { instrument } : {}),
      quantity: quantity === null ? null : absDecimal(quantity),
      unitPrice: toDecimal(trade.price),
      // Cash view: a purchase spends, a sale receives.
      grossAmount:
        gross === null
          ? null
          : kind === 'BUY'
            ? negateDecimal(absDecimal(gross))
            : absDecimal(gross),
      fees: hasFee && feeCurrency === currency ? absDecimal(fee) : null,
      currency,
      occurredAt,
      availableAt,
      label: trade.symbol,
      externalId: trade.providerTradeId,
    },
  ]
  if (hasFee && feeCurrency !== currency) {
    // A commission charged in another currency is its own cash movement.
    drafts.push({
      sourceKey: `${sourceKey}:fee`,
      accountId,
      kind: 'FEE',
      grossAmount: negateDecimal(absDecimal(fee)),
      currency: feeCurrency,
      occurredAt,
      availableAt,
      label: trade.symbol ? `Commission ${trade.symbol}` : 'Commission',
      externalId: trade.providerTradeId,
    })
  }
  return drafts
}

const ibkrCashFlowKind = (
  type: ExternalInvestmentCanonicalCashFlow['type'],
  amountSign: -1 | 0 | 1
): LedgerTransactionKindName => {
  switch (type) {
    case 'dividend':
      return 'DIVIDEND'
    case 'interest':
      return 'INTEREST'
    case 'fee':
      return 'FEE'
    case 'tax':
      return 'TAX'
    // IBKR files both directions under "Deposits/Withdrawals": the sign decides.
    case 'deposit':
    case 'withdrawal':
      return amountSign < 0 ? 'WITHDRAWAL' : 'DEPOSIT'
    case 'transfer':
      return amountSign < 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN'
    case 'unknown':
      return 'OTHER'
  }
}

const mapIbkrCashFlow = (
  flow: ExternalInvestmentCanonicalCashFlow,
  context: MappingContext
): LedgerTransactionDraft | null => {
  const { batch } = context
  const occurredAt = recordDate(flow.occurredAt, context)
  if (!occurredAt) {
    countSkip(batch, 'ibkrCashFlowWithoutDate')
    return null
  }
  const currency = flow.currency?.toUpperCase()
  const amount = toDecimal(flow.amount)
  if (!currency || amount === null) {
    countSkip(batch, 'ibkrCashFlowWithoutAmount')
    return null
  }
  return {
    sourceKey: `ibkr:${flow.accountExternalId}:cash:${flow.providerCashFlowId}`,
    accountId: ibkrLedgerAccountId(flow.accountExternalId),
    kind: ibkrCashFlowKind(flow.type, decimalSign(amount)),
    grossAmount: amount,
    currency,
    occurredAt,
    availableAt: context.availableAtOf?.(flow.cashFlowKey) ?? context.fetchedAt,
    label: metadataString(flow.metadata, 'description') ?? metadataString(flow.metadata, 'rawType'),
    externalId: flow.providerCashFlowId,
  }
}

/**
 * One normalized IBKR Flex statement as ledger facts: its accounts (CTO), one
 * complete holding snapshot per account at the report date (unless
 * `holdings` is false), its trades and its cash movements.
 */
export const mapIbkrStatement = ({
  snapshot,
  facts,
  fetchedAt,
  holdings = true,
  availableAtOf,
}: {
  snapshot: ExternalInvestmentNormalizedSnapshot
  facts: IbkrStatementFacts
  /** When the worker had the statement: `available_at` of its facts. */
  fetchedAt: Date
  holdings?: boolean
  /** Per-record availability (backfill: the legacy row's first sighting), by trade/cash-flow key. */
  availableAtOf?: (legacyKey: string) => Date | undefined
}): LedgerBatch => {
  const batch = emptyLedgerBatch()
  const context: MappingContext = {
    batch,
    instrumentsByKey: new Map(
      snapshot.instruments.map(instrument => [instrument.instrumentKey, instrument])
    ),
    generatedAt: snapshot.generatedAt,
    fetchedAt,
    ...(availableAtOf ? { availableAtOf } : {}),
  }

  const knownAccounts = new Set<string>()
  for (const account of snapshot.accounts) {
    if (isUnidentifiedIbkrAccount(account.accountExternalId)) {
      countSkip(batch, 'ibkrUnidentifiedAccount')
      continue
    }
    knownAccounts.add(account.accountExternalId)
    batch.accounts.push(mapIbkrAccount(account, facts.accounts.get(account.accountExternalId)))
    if (!holdings) continue
    if (facts.openPositionsReported) {
      mapIbkrHoldings(account, snapshot.positions, facts, context)
    } else {
      // Without an OpenPositions section the statement says nothing about holdings.
      countSkip(batch, 'ibkrStatementWithoutOpenPositions')
    }
  }

  const drafts: LedgerTransactionDraft[] = []
  for (const trade of snapshot.trades) {
    if (knownAccounts.has(trade.accountExternalId)) {
      drafts.push(...mapIbkrTrade(trade, context))
    } else {
      countSkip(batch, 'ibkrRecordForUnknownAccount')
    }
  }
  for (const flow of snapshot.cashFlows) {
    if (!knownAccounts.has(flow.accountExternalId)) {
      countSkip(batch, 'ibkrRecordForUnknownAccount')
      continue
    }
    const draft = mapIbkrCashFlow(flow, context)
    if (draft) drafts.push(draft)
  }
  batch.transactions = dedupeTransactionDrafts(drafts)
  return batch
}
