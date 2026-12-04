import { resolvePowensWrapper } from '@finance-os/finance-engine/accounts'
import {
  cashLine,
  countSkip,
  dedupeTransactionDrafts,
  emptyLedgerBatch,
  type LedgerBatch,
  type LedgerTransactionDraft,
  decimalSign,
  metadataString,
  parseProviderDate,
  startOfUtcDay,
  toDecimal,
} from './batch'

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

/**
 * One Powens connection sync (or its legacy rows) as ledger facts: every
 * account, a complete cash snapshot per enabled account with a known balance
 * (observed when the balance was written), and every transaction.
 */
export const mapPowensSync = ({
  institution,
  accounts,
  transactions,
}: {
  institution: string | null
  accounts: readonly PowensLedgerAccountRow[]
  transactions: readonly PowensLedgerTransactionRow[]
}): LedgerBatch => {
  const batch = emptyLedgerBatch()

  for (const account of accounts) {
    const accountId = powensLedgerAccountId(account.powensAccountId)
    const currency = account.currency.toUpperCase()
    const originalName = metadataString(account.metadata, 'originalName')
    batch.accounts.push({
      id: accountId,
      wrapper: resolvePowensWrapper({ type: account.type, name: account.name, originalName }),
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
    batch.snapshots.push({
      accountId,
      observedAt: account.updatedAt,
      availableAt: account.updatedAt,
      isComplete: true,
      includesCash: true,
      lines: balance === '0' ? [] : [cashLine(currency, balance, 'powens')],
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
