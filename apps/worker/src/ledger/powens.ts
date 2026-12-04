import {
  type PowensAccountWrapper,
  resolvePowensWrapper,
} from '@finance-os/finance-engine/accounts'
import {
  cashLine,
  countSkip,
  decimalSign,
  dedupeTransactionDrafts,
  earliest,
  emptyLedgerBatch,
  endOfUtcDay,
  type LedgerBatch,
  type LedgerHoldingLineDraft,
  type LedgerTransactionDraft,
  metadataString,
  parseProviderDate,
  startOfUtcDay,
  toDecimal,
} from './batch'
import {
  isPowensInvestmentWrapper,
  normalizePowensInvestments,
  type PowensInvestmentsFetch,
  powensInvestmentInstrument,
} from './powens-investments'

/** A normalized Powens account as written to `financial_account`. */
export type PowensLedgerAccountRow = {
  powensAccountId: string
  powensConnectionId: string
  name: string
  currency: string
  type: string | null
  enabled: boolean
  balance: string | null
  /** Derived metadata (`originalName`, ...), never the raw provider payload. */
  metadata: Record<string, unknown> | null
  /** When this balance was written: the observation time of the balance. */
  updatedAt: Date
}

/** A normalized Powens transaction as written to `transaction` (insert or select shape). */
export type PowensLedgerTransactionRow = {
  powensTransactionId?: string | null | undefined
  powensConnectionId: string
  powensAccountId: string
  bookingDate: string
  amount: string
  currency: string
  label: string
  labelHash: string
  category?: string | null | undefined
  /** When the worker had the transaction (fetch time, or the legacy row creation). */
  availableAt: Date
}

export const powensLedgerAccountId = (powensAccountId: string) => `powens:${powensAccountId}`

/** Placeholder written by `derivePowensTransactionCategory` when Powens sends none. */
const UNKNOWN_CATEGORY = 'Unknown'

/** Wrapper of a Powens account, shared with the asset type and cockpit groups. */
export { resolvePowensWrapper }

/**
 * Identity of a Powens transaction in the ledger: the Powens id when present,
 * otherwise the legacy fallback identity (account, booking date, amount and
 * label hash), as the `transaction` table deduplicates it.
 */
export const powensTransactionSourceKey = (row: PowensLedgerTransactionRow) => {
  if (row.powensTransactionId) {
    return `powens:${row.powensConnectionId}:${row.powensTransactionId}`
  }
  const amount = toDecimal(row.amount) ?? row.amount
  return `powens:${row.powensConnectionId}:fallback:${row.powensAccountId}:${row.bookingDate}:${amount}:${row.labelHash}`
}

const mapPowensTransaction = (
  row: PowensLedgerTransactionRow,
  batch: LedgerBatch
): LedgerTransactionDraft | null => {
  const amount = toDecimal(row.amount)
  if (amount === null) {
    countSkip(batch, 'powensTransactionWithoutAmount')
    return null
  }
  const bookingDate = parseProviderDate(row.bookingDate)
  if (bookingDate === null) {
    countSkip(batch, 'powensTransactionWithoutBookingDate')
    return null
  }
  const sign = decimalSign(amount)
  return {
    sourceKey: powensTransactionSourceKey(row),
    accountId: powensLedgerAccountId(row.powensAccountId),
    kind: sign > 0 ? 'BANK_INCOME' : sign < 0 ? 'BANK_EXPENSE' : 'OTHER',
    grossAmount: amount,
    currency: row.currency.toUpperCase(),
    occurredAt: startOfUtcDay(bookingDate),
    availableAt: row.availableAt,
    label: row.label,
    category: row.category && row.category !== UNKNOWN_CATEGORY ? row.category : null,
    externalId: row.powensTransactionId ?? null,
  }
}

const later = (left: Date, right: Date) => (left.getTime() >= right.getTime() ? left : right)

/**
 * Snapshot of an investment account (PEA, PEA-PME, CTO, life insurance, PER).
 * Its balance is invested money, never cash by default:
 * - investment lines read: one line per holding plus a CASH line for the
 *   balance they leave unexplained, when materially positive;
 * - no usable read (failed, empty, never fetched) with a non-zero balance:
 *   one opaque `other` line worth the balance, so allocation logic abstains
 *   instead of seeing idle cash. The reason is counted.
 */
const mapInvestmentAccount = ({
  batch,
  account,
  accountId,
  wrapper,
  currency,
  balance,
  fetched,
}: {
  batch: LedgerBatch
  account: PowensLedgerAccountRow
  accountId: string
  wrapper: PowensAccountWrapper
  currency: string
  balance: string
  fetched: PowensInvestmentsFetch | undefined
}) => {
  const normalized = fetched?.ok
    ? normalizePowensInvestments({
        powensAccountId: account.powensAccountId,
        wrapper,
        currency,
        balance,
        investments: fetched.investments,
      })
    : null

  if (fetched?.ok && normalized?.describesBalance) {
    for (const [reason, count] of Object.entries(normalized.skipped)) {
      countSkip(batch, reason, count)
    }
    const lines: LedgerHoldingLineDraft[] = []
    for (const line of normalized.lines) {
      const instrument = powensInvestmentInstrument(line, account.powensAccountId, 'powens')
      lines.push({
        instrument,
        quantity: line.quantity,
        ...(line.marketValue === null
          ? {}
          : { marketValue: line.marketValue, marketValueCurrency: line.currency }),
        ...(line.unitValue === null
          ? {}
          : { unitPrice: line.unitValue, unitPriceCurrency: line.currency }),
      })
      if (line.unitValue !== null) {
        batch.prices.push({
          instrument,
          priceType: 'STATEMENT',
          // The provider's valuation date, never after the read that taught it.
          priceAt: line.valueDate
            ? earliest(endOfUtcDay(line.valueDate), fetched.fetchedAt)
            : fetched.fetchedAt,
          value: line.unitValue,
          currency: line.currency,
          availableAt: fetched.fetchedAt,
        })
      }
    }
    if (normalized.residualCash !== null) {
      lines.push(cashLine(currency, normalized.residualCash, 'powens'))
    }
    batch.snapshots.push({
      accountId,
      observedAt: account.updatedAt,
      availableAt: later(account.updatedAt, fetched.fetchedAt),
      // A line without valuation leaves the remainder unknown, not cash.
      isComplete: normalized.residualKnown,
      includesCash: true,
      lines,
    })
    return
  }

  if (balance === '0') {
    batch.snapshots.push({
      accountId,
      observedAt: account.updatedAt,
      availableAt: later(account.updatedAt, fetched?.fetchedAt ?? account.updatedAt),
      isComplete: true,
      includesCash: true,
      lines: [],
    })
    return
  }

  countSkip(
    batch,
    !fetched
      ? 'powensInvestmentsNotFetched'
      : fetched.ok
        ? 'powensInvestmentsEmpty'
        : 'powensInvestmentsUnavailable'
  )
  batch.snapshots.push({
    accountId,
    observedAt: account.updatedAt,
    availableAt: later(account.updatedAt, fetched?.fetchedAt ?? account.updatedAt),
    isComplete: true,
    includesCash: true,
    lines: [
      {
        instrument: {
          kind: 'other',
          name: `${account.name} (positions non détaillées)`,
          currency,
          source: 'powens',
          fallbackKey: `opaque:${account.powensAccountId}`,
        },
        quantity: balance,
        marketValue: balance,
        marketValueCurrency: currency,
      },
    ],
  })
}

/**
 * One Powens connection sync (or its legacy rows) as ledger facts: every
 * account, a complete snapshot per enabled account with a known balance
 * (observed when the balance was written), and every transaction. Cash
 * accounts hold their balance as cash; investment accounts hold the lines of
 * `investments` (keyed by Powens account id) or an opaque line.
 */
export const mapPowensSync = ({
  institution,
  accounts,
  transactions,
  investments,
}: {
  institution: string | null
  accounts: readonly PowensLedgerAccountRow[]
  transactions: readonly PowensLedgerTransactionRow[]
  investments?: ReadonlyMap<string, PowensInvestmentsFetch>
}): LedgerBatch => {
  const batch = emptyLedgerBatch()

  for (const account of accounts) {
    const accountId = powensLedgerAccountId(account.powensAccountId)
    const currency = account.currency.toUpperCase()
    const originalName = metadataString(account.metadata, 'originalName')
    const wrapper = resolvePowensWrapper({ type: account.type, name: account.name, originalName })
    batch.accounts.push({
      id: accountId,
      wrapper,
      displayName: account.name,
      currency,
      source: 'powens',
      sourceRef: account.powensAccountId,
      institution,
      metadata: {
        powensConnectionId: account.powensConnectionId,
        powensAccountType: account.type,
        enabled: account.enabled,
      },
    })

    if (!account.enabled) {
      // A disabled (or superseded, or disconnected) account is no longer
      // refreshed: its stored balance is not an observation of now.
      countSkip(batch, 'powensDisabledAccountBalance')
      continue
    }
    const balance = toDecimal(account.balance)
    if (balance === null) {
      countSkip(batch, 'powensAccountWithoutBalance')
      continue
    }
    if (!isPowensInvestmentWrapper(wrapper)) {
      batch.snapshots.push({
        accountId,
        observedAt: account.updatedAt,
        availableAt: account.updatedAt,
        isComplete: true,
        includesCash: true,
        lines: balance === '0' ? [] : [cashLine(currency, balance, 'powens')],
      })
      continue
    }
    mapInvestmentAccount({
      batch,
      account,
      accountId,
      wrapper,
      currency,
      balance,
      fetched: investments?.get(account.powensAccountId),
    })
  }

  const drafts: LedgerTransactionDraft[] = []
  for (const row of transactions) {
    const draft = mapPowensTransaction(row, batch)
    if (draft) drafts.push(draft)
  }
  batch.transactions = dedupeTransactionDrafts(drafts)
  return batch
}
