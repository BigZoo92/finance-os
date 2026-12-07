import {
  type EnsureInstrumentInput,
  type LedgerAccountInput,
  type LedgerPriceInput,
  type LedgerTransactionInput,
  normalizeDecimal,
} from '@finance-os/db/ledger'

/**
 * Provider data mapped to point-in-time ledger inputs, before instrument
 * identifiers are resolved (resolution goes through the alias table, so it
 * needs the database). Mappers are pure; `createLedgerWriter` resolves and
 * writes a batch.
 */

export type LedgerSourceName = LedgerAccountInput['source']
export type LedgerWrapperName = LedgerAccountInput['wrapper']
export type LedgerTransactionKindName = LedgerTransactionInput['kind']
export type LedgerInstrumentKindName = EnsureInstrumentInput['kind']

export type LedgerHoldingLineDraft = {
  instrument: EnsureInstrumentInput
  quantity: string
  costBasis?: string | null
  costBasisCurrency?: string | null
  marketValue?: string | null
  marketValueCurrency?: string | null
  unitPrice?: string | null
  unitPriceCurrency?: string | null
}

/** A holding snapshot; `source` and the ingest run are stamped by the writer. */
export type LedgerSnapshotDraft = {
  accountId: string
  observedAt: Date
  availableAt: Date
  isComplete: boolean
  includesCash: boolean
  lines: LedgerHoldingLineDraft[]
}

/** A transaction; `source` and the ingest run are stamped by the writer. */
export type LedgerTransactionDraft = Omit<
  LedgerTransactionInput,
  'instrumentId' | 'counterInstrumentId' | 'source' | 'ingestRunId' | 'rawArtifactSha256'
> & {
  instrument?: EnsureInstrumentInput
  counterInstrument?: EnsureInstrumentInput
}

/** A price observation; `source` is stamped by the writer. */
export type LedgerPriceDraft = Omit<LedgerPriceInput, 'instrumentId' | 'source'> & {
  instrument: EnsureInstrumentInput
}

export type LedgerBatch = {
  accounts: LedgerAccountInput[]
  snapshots: LedgerSnapshotDraft[]
  transactions: LedgerTransactionDraft[]
  prices: LedgerPriceDraft[]
  /** Provider records that cannot become a fact, by reason (never invented). */
  skipped: Record<string, number>
}

export const emptyLedgerBatch = (): LedgerBatch => ({
  accounts: [],
  snapshots: [],
  transactions: [],
  prices: [],
  skipped: {},
})

export const countSkip = (batch: LedgerBatch, reason: string, count = 1) => {
  if (count > 0) {
    batch.skipped[reason] = (batch.skipped[reason] ?? 0) + count
  }
}

// ---------------------------------------------------------------------------
// Decimals: exact text, never floating point.
// ---------------------------------------------------------------------------

const PLAIN_DECIMAL = /^[-+]?(\d+(\.\d*)?|\.\d+)$/
const EXPONENT_DECIMAL = /^[-+]?(\d+(\.\d*)?|\.\d+)e[-+]?\d+$/i

/**
 * Canonical decimal text of a provider value, or null when the value is
 * absent or not a number (an unknown value stays unknown).
 */
export const toDecimal = (value: unknown): string | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? normalizeDecimal(value) : null
  }
  if (typeof value !== 'string') {
    return null
  }
  const text = value.trim()
  if (PLAIN_DECIMAL.test(text)) {
    return normalizeDecimal(text)
  }
  if (EXPONENT_DECIMAL.test(text)) {
    const parsed = Number(text)
    return Number.isFinite(parsed) ? normalizeDecimal(parsed) : null
  }
  return null
}

/** Sign of a canonical decimal (see `toDecimal`). */
export const decimalSign = (value: string): -1 | 0 | 1 =>
  value === '0' ? 0 : value.startsWith('-') ? -1 : 1

export const absDecimal = (value: string) => (value.startsWith('-') ? value.slice(1) : value)

export const negateDecimal = (value: string) =>
  value === '0' ? '0' : value.startsWith('-') ? value.slice(1) : `-${value}`

const toScaledInteger = (value: string, scale: number) => {
  const negative = value.startsWith('-')
  const [integerPart = '0', fraction = ''] = absDecimal(value).split('.')
  const digits = BigInt(`${integerPart}${fraction.padEnd(scale, '0')}`)
  return negative ? -digits : digits
}

/** Exact sum of two canonical decimals. */
export const addDecimals = (left: string, right: string) => {
  const scale = Math.max(left.split('.')[1]?.length ?? 0, right.split('.')[1]?.length ?? 0)
  const sum = toScaledInteger(left, scale) + toScaledInteger(right, scale)
  const negative = sum < 0n
  const digits = (negative ? -sum : sum).toString().padStart(scale + 1, '0')
  const text =
    scale === 0 ? digits : `${digits.slice(0, digits.length - scale)}.${digits.slice(-scale)}`
  return normalizeDecimal(negative ? `-${text}` : text)
}

// ---------------------------------------------------------------------------
// Provider dates and timestamps.
// ---------------------------------------------------------------------------

const COMPACT_DATE = /^(\d{4})(\d{2})(\d{2})$/
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const NAIVE_DATE_TIME = /^(\d{4})-?(\d{2})-?(\d{2})[;, T](\d{2}):?(\d{2}):?(\d{2})$/
const ZONED_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/i

const utcInstant = (parts: readonly string[]) => {
  const [year, month, day, hour = 0, minute = 0, second = 0] = parts.map(Number)
  if (year === undefined || month === undefined || day === undefined) return null
  const instant = new Date(Date.UTC(year, month - 1, day, hour, minute, second))
  // Reject impossible calendar values (2026-02-31) instead of rolling them over.
  return instant.getUTCFullYear() === year &&
    instant.getUTCMonth() === month - 1 &&
    instant.getUTCDate() === day &&
    instant.getUTCHours() === hour &&
    instant.getUTCMinutes() === minute &&
    instant.getUTCSeconds() === second
    ? instant
    : null
}

/**
 * Instant of a provider timestamp. Explicit offsets are honored; date-only and
 * offset-less values (IBKR Flex `yyyyMMdd[;HHmmss]`, Binance `yyyy-MM-dd
 * HH:mm:ss`) are read as UTC, the zone the production worker parses the
 * legacy rows in. Ambiguous formats (`MM/dd/yyyy` vs `dd/MM/yyyy`) are
 * rejected rather than guessed.
 */
export const parseProviderTimestamp = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null
  const text = value.trim()
  const dateOnly = COMPACT_DATE.exec(text) ?? ISO_DATE.exec(text)
  if (dateOnly) return utcInstant(dateOnly.slice(1))
  const naive = NAIVE_DATE_TIME.exec(text)
  if (naive) return utcInstant(naive.slice(1))
  if (ZONED_TIMESTAMP.test(text)) {
    const instant = new Date(text)
    return Number.isNaN(instant.getTime()) ? null : instant
  }
  return null
}

/** Calendar date (`YYYY-MM-DD`) of a provider date or timestamp, or null. */
export const parseProviderDate = (value: unknown) =>
  parseProviderTimestamp(value)?.toISOString().slice(0, 10) ?? null

/** Midnight UTC of a calendar date. */
export const startOfUtcDay = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`)

/** Last instant of a calendar date in UTC: a close-of-day state follows the day's events. */
export const endOfUtcDay = (isoDate: string) => new Date(`${isoDate}T23:59:59.999Z`)

export const earliest = (left: Date, right: Date) =>
  left.getTime() <= right.getTime() ? left : right

// ---------------------------------------------------------------------------
// Shared instrument inputs.
// ---------------------------------------------------------------------------

/** Cash in one currency: one instrument per currency (`cash:EUR`) across sources. */
export const cashInstrument = (
  currency: string,
  source: LedgerSourceName
): EnsureInstrumentInput => {
  const code = currency.toUpperCase()
  return { kind: 'cash', name: `${code} cash`, currency: code, source }
}

/** A cash balance as a holding line: its value is its nominal amount. */
export const cashLine = (
  currency: string,
  amount: string,
  source: LedgerSourceName
): LedgerHoldingLineDraft => {
  const instrument = cashInstrument(currency, source)
  return {
    instrument,
    quantity: amount,
    marketValue: amount,
    marketValueCurrency: instrument.currency ?? null,
  }
}

/** Keeps the last draft per source key, as the legacy upserts do. */
export const dedupeTransactionDrafts = (drafts: readonly LedgerTransactionDraft[]) => [
  ...new Map(drafts.map(draft => [draft.sourceKey, draft])).values(),
]

export const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

/** Reads one string field of loosely typed provider metadata. */
export const metadataString = (metadata: unknown, key: string) => {
  const value = asRecord(metadata)?.[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}
