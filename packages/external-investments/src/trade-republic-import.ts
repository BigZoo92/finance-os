import { createHash } from 'node:crypto'
import {
  absDecimalUnits,
  formatDecimalUnits,
  multiplyDecimalUnits,
  parseDecimalUnits,
} from './decimal'

/**
 * Trade Republic transaction import. Trade Republic has no official API, so
 * transactions arrive as CSV files the owner provides.
 *
 * Canonical format: UTF-8 (a BOM is tolerated), comma or semicolon
 * delimiter, RFC 4180 quoting, `.` as decimal separator, no thousands
 * separator or currency symbol, and exactly this header row:
 *
 *   date,type,isin,name,quantity,unit_price,amount,fees,taxes,currency,account
 *
 * - date: `YYYY-MM-DD`, or an ISO 8601 date-time with an explicit offset
 *   (`2025-03-04T09:15:00+01:00`, `2025-03-04T08:15:00Z`); not in the future.
 * - type: BUY, SELL, DIVIDEND, INTEREST, DEPOSIT, WITHDRAWAL, FEE or TAX.
 * - isin: 12 uppercase characters with a valid check digit. Required for BUY,
 *   SELL and DIVIDEND; optional for INTEREST, FEE and TAX; empty for DEPOSIT
 *   and WITHDRAWAL.
 * - name: free label (security name). Not part of the idempotency key.
 * - quantity: shares, > 0, at most 12 decimals. Required for BUY and SELL,
 *   optional for DIVIDEND (shares held), empty otherwise.
 * - unit_price: price per share in `currency`, > 0, at most 10 decimals.
 *   Required for BUY and SELL, optional for DIVIDEND (amount per share, needs
 *   quantity), empty otherwise.
 * - amount: net cash movement of the account in `currency`, never 0, at most
 *   10 decimals: negative for BUY and WITHDRAWAL; positive for SELL,
 *   DIVIDEND, INTEREST and DEPOSIT; negative when a FEE or TAX is charged,
 *   positive when it is refunded.
 * - fees, taxes: non-negative amounts already included in `amount` (empty
 *   means 0). FEE and TAX rows carry their value in `amount` and leave both
 *   empty; DEPOSIT and WITHDRAWAL rows carry no taxes.
 * - currency: ISO 4217 code. A PEA is always in EUR.
 * - account: PEA or CTO.
 * Consistency (within 0.01): BUY amount = -(quantity × unit_price + fees +
 * taxes); SELL amount, and DIVIDEND amount when quantity and unit_price are
 * given, = quantity × unit_price - fees - taxes.
 *
 * pytr exports are also accepted (`pytr export_transactions`, community tool
 * https://github.com/pytr-org/pytr, layout verified on master, version
 * 0.4.11): `pytr/transactions.py` writes the columns date, type, value, note,
 * isin, shares, fees, taxes, isin2, shares2 with `;` and, by default, raw
 * Python numbers (`decimal_localization=False`) and naive ISO date-times
 * (`date_with_time=True`); headers and types are gettext translations from
 * `pytr/locale/<lang>/LC_MESSAGES/messages.po`. Supported: the English and
 * French catalogs, and the untranslated keys gettext falls back to without a
 * compiled catalog. Values follow `pytr/event.py`: trade values are negative
 * for buys, taxes are made non-negative, fees keep Trade Republic's sign.
 * pytr has no account, currency or unit price column: the caller states the
 * account and currency, and the arithmetic check does not apply.
 */

export const TRADE_REPUBLIC_CANONICAL_COLUMNS = [
  'date',
  'type',
  'isin',
  'name',
  'quantity',
  'unit_price',
  'amount',
  'fees',
  'taxes',
  'currency',
  'account',
] as const

export type TradeRepublicTransactionType =
  | 'BUY'
  | 'SELL'
  | 'DIVIDEND'
  | 'INTEREST'
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'FEE'
  | 'TAX'

export type TradeRepublicAccount = 'PEA' | 'CTO'
export type TradeRepublicImportFormat = 'canonical' | 'pytr'
export type PytrLanguage = 'en' | 'fr' | 'keys'

export type TradeRepublicImportRow = {
  /** Physical line where the record starts (the header is line 1). */
  line: number
  /** `tr:` + SHA-256 of the economic content and its occurrence rank in the file. */
  idempotencyKey: string
  source: TradeRepublicImportFormat
  account: TradeRepublicAccount
  type: TradeRepublicTransactionType
  /** `YYYY-MM-DD`, or the UTC instant `YYYY-MM-DDTHH:MM:SS.sssZ` when a time was given. */
  occurredAt: string
  isin: string | null
  name: string | null
  quantity: string | null
  unitPrice: string | null
  amount: string
  fees: string
  taxes: string
  currency: string
}

export type TradeRepublicImportErrorCode =
  | 'EMPTY_FILE'
  | 'MALFORMED_CSV'
  | 'HEADER_UNRECOGNIZED'
  | 'OPTIONS_REQUIRED'
  | 'COLUMN_COUNT'
  | 'INVALID_DATE'
  | 'DATE_OUT_OF_RANGE'
  | 'INVALID_TYPE'
  | 'UNSUPPORTED_TYPE'
  | 'INVALID_ISIN'
  | 'MISSING_VALUE'
  | 'VALUE_NOT_ALLOWED'
  | 'INVALID_NUMBER'
  | 'INVALID_SIGN'
  | 'INVALID_CURRENCY'
  | 'INVALID_ACCOUNT'
  | 'AMOUNT_MISMATCH'
  | 'INVALID_TEXT'

export type TradeRepublicImportError = {
  line: number
  field: string | null
  code: TradeRepublicImportErrorCode
  message: string
}

export type TradeRepublicImportResult = {
  format: TradeRepublicImportFormat | null
  pytrLanguage: PytrLanguage | null
  delimiter: ',' | ';' | null
  /** Data records in the file (blank lines excluded). */
  recordCount: number
  /** Valid rows only; a record with any error is reported in `errors` instead. */
  rows: TradeRepublicImportRow[]
  errors: TradeRepublicImportError[]
  /** Valid rows repeating an earlier row's economic content (kept as distinct occurrences). */
  duplicateCount: number
  assumptions: string[]
}

export type TradeRepublicImportOptions = {
  format?: 'auto' | TradeRepublicImportFormat
  /** Required for pytr exports, which carry neither an account nor a currency column. */
  pytr?: { account: TradeRepublicAccount; currency: string }
  now?: () => Date
}

const TRANSACTION_TYPES: readonly TradeRepublicTransactionType[] = [
  'BUY',
  'SELL',
  'DIVIDEND',
  'INTEREST',
  'DEPOSIT',
  'WITHDRAWAL',
  'FEE',
  'TAX',
]

const PYTR_HEADERS: Record<PytrLanguage, readonly string[]> = {
  en: ['Date', 'Type', 'Value', 'Note', 'ISIN', 'Shares', 'Fees', 'Taxes', 'ISIN2', 'Shares2'],
  fr: [
    'Date',
    'Type',
    'Valeur',
    'Note',
    'ISIN',
    'Parts',
    'Frais',
    'Impôts / Taxes',
    'ISIN2',
    'Parts2',
  ],
  keys: [
    'CSVColumn_Date',
    'CSVColumn_Type',
    'CSVColumn_Value',
    'CSVColumn_Note',
    'CSVColumn_ISIN',
    'CSVColumn_Shares',
    'CSVColumn_Fees',
    'CSVColumn_Taxes',
    'CSVColumn_ISIN2',
    'CSVColumn_Shares2',
  ],
}

/** pytr `PPEventType` keys (`pytr/event.py`) mapped to canonical types; refunds keep a positive amount. */
const PYTR_EVENT_TYPES: Record<string, TradeRepublicTransactionType | null> = {
  BUY: 'BUY',
  SELL: 'SELL',
  DIVIDEND: 'DIVIDEND',
  INTEREST: 'INTEREST',
  DEPOSIT: 'DEPOSIT',
  REMOVAL: 'WITHDRAWAL',
  FEES: 'FEE',
  FEES_REFUND: 'FEE',
  TAXES: 'TAX',
  TAX_REFUND: 'TAX',
  // Corporate actions, securities transfers and interest charges have no
  // canonical equivalent here: they need a manual canonical row.
  INTEREST_CHARGE: null,
  SPINOFF: null,
  SPLIT: null,
  SWAP: null,
  TRANSFER_IN: null,
  TRANSFER_OUT: null,
}

/** msgstr → msgid from `pytr/locale/{en,fr}/LC_MESSAGES/messages.po`; missing entries fall back to the key. */
const PYTR_TYPE_LABELS: Record<Exclude<PytrLanguage, 'keys'>, Record<string, string>> = {
  en: {
    Buy: 'BUY',
    Sell: 'SELL',
    Dividend: 'DIVIDEND',
    Interest: 'INTEREST',
    'Interest Charge': 'INTEREST_CHARGE',
    Deposit: 'DEPOSIT',
    Removal: 'REMOVAL',
    Fees: 'FEES',
    'Fees Refund': 'FEES_REFUND',
    Taxes: 'TAXES',
    'Tax Refund': 'TAX_REFUND',
    Spinoff: 'SPINOFF',
    Split: 'SPLIT',
    Swap: 'SWAP',
    'Transfer (Inbound)': 'TRANSFER_IN',
    'Transfer (Outbound)': 'TRANSFER_OUT',
  },
  fr: {
    Achat: 'BUY',
    Vente: 'SELL',
    Dividendes: 'DIVIDEND',
    Intérêts: 'INTEREST',
    "Frais d'Intérêts": 'INTEREST_CHARGE',
    Dépôt: 'DEPOSIT',
    Retrait: 'REMOVAL',
    Frais: 'FEES',
    'Remboursement de Frais': 'FEES_REFUND',
    'Impôts / Taxes': 'TAXES',
    'Remboursement Impôts / Taxes': 'TAX_REFUND',
    'Transfert (Entrant)': 'TRANSFER_IN',
    'Transfert (Sortant)': 'TRANSFER_OUT',
  },
}

type FieldRule = 'required' | 'optional' | 'forbidden'

const TYPE_RULES: Record<
  TradeRepublicTransactionType,
  {
    isin: FieldRule
    quantity: FieldRule
    unitPrice: FieldRule
    amountSign: 'negative' | 'positive' | 'non_zero'
    fees: boolean
    taxes: boolean
  }
> = {
  BUY: {
    isin: 'required',
    quantity: 'required',
    unitPrice: 'required',
    amountSign: 'negative',
    fees: true,
    taxes: true,
  },
  SELL: {
    isin: 'required',
    quantity: 'required',
    unitPrice: 'required',
    amountSign: 'positive',
    fees: true,
    taxes: true,
  },
  DIVIDEND: {
    isin: 'required',
    quantity: 'optional',
    unitPrice: 'optional',
    amountSign: 'positive',
    fees: true,
    taxes: true,
  },
  INTEREST: {
    isin: 'optional',
    quantity: 'forbidden',
    unitPrice: 'forbidden',
    amountSign: 'positive',
    fees: true,
    taxes: true,
  },
  DEPOSIT: {
    isin: 'forbidden',
    quantity: 'forbidden',
    unitPrice: 'forbidden',
    amountSign: 'positive',
    fees: true,
    taxes: false,
  },
  WITHDRAWAL: {
    isin: 'forbidden',
    quantity: 'forbidden',
    unitPrice: 'forbidden',
    amountSign: 'negative',
    fees: true,
    taxes: false,
  },
  FEE: {
    isin: 'optional',
    quantity: 'forbidden',
    unitPrice: 'forbidden',
    amountSign: 'non_zero',
    fees: false,
    taxes: false,
  },
  TAX: {
    isin: 'optional',
    quantity: 'forbidden',
    unitPrice: 'forbidden',
    amountSign: 'non_zero',
    fees: false,
    taxes: false,
  },
}

/** Plain decimal: optional minus, digits, optional fraction. No exponent, `+` or separators. */
const CANONICAL_NUMBER_PATTERN = /^-?\d+(?:\.\d+)?$/
/** Python `repr(float)`: plain or exponent notation (`1e-05`). */
const PYTR_NUMBER_PATTERN = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/
const ISIN_PATTERN = /^[A-Z]{2}[A-Z0-9]{9}\d$/
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME_WITH_OFFSET_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-](\d{2}):(\d{2}))$/
const PYTR_NAIVE_DATE_TIME_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})$/
const MAX_NAME_LENGTH = 200
const EARLIEST_DATE_MS = Date.UTC(2000, 0, 1)
const FUTURE_TOLERANCE_MS = 86_400_000
const AMOUNT_TOLERANCE_UNITS = parseDecimalUnits('0.01') ?? 0n
const NON_CURRENCY_CODES = new Set(['XXX', 'XTS'])
const KNOWN_CURRENCIES = new Set(Intl.supportedValuesOf('currency'))

/** ISIN check digit (ISO 6166): letters become 10–35, then the Luhn checksum must be 0. */
export const isValidIsin = (value: string) => {
  if (!ISIN_PATTERN.test(value)) {
    return false
  }
  const digits = value.replace(/[A-Z]/g, letter => String(letter.charCodeAt(0) - 55))
  let sum = 0
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index])
    if (index % 2 === 1) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
  }
  return sum % 10 === 0
}

const isValidCurrencyCode = (value: string) =>
  /^[A-Z]{3}$/.test(value) && KNOWN_CURRENCIES.has(value) && !NON_CURRENCY_CODES.has(value)

/** C0 controls and DEL are single UTF-16 code units, so a code-unit scan is exact. */
const hasControlCharacter = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

// --- CSV --------------------------------------------------------------------

type CsvRecord = { line: number; fields: string[] }

/** RFC 4180 reader: quoted fields may hold delimiters, doubled quotes and line breaks. */
const readCsv = (
  text: string,
  delimiter: ',' | ';'
): { records: CsvRecord[]; error: { line: number; message: string } | null } => {
  const records: CsvRecord[] = []
  let fields: string[] = []
  let field = ''
  let inQuotes = false
  let closedQuote = false
  let line = 1
  let recordLine = 1
  const endField = () => {
    fields.push(field)
    field = ''
    closedQuote = false
  }
  const endRecord = () => {
    endField()
    records.push({ line: recordLine, fields })
    fields = []
  }
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          inQuotes = false
          closedQuote = true
        }
      } else {
        if (character === '\n' || (character === '\r' && text[index + 1] !== '\n')) line += 1
        field += character
      }
      continue
    }
    if (character === delimiter) {
      endField()
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index += 1
      endRecord()
      line += 1
      recordLine = line
    } else if (closedQuote) {
      return { records, error: { line, message: 'Unexpected character after a closing quote.' } }
    } else if (character === '"') {
      if (field.length > 0) {
        return { records, error: { line, message: 'Unexpected quote inside an unquoted field.' } }
      }
      inQuotes = true
    } else {
      field += character
    }
  }
  if (inQuotes) {
    return { records, error: { line: recordLine, message: 'Unterminated quoted field.' } }
  }
  if (field.length > 0 || closedQuote || fields.length > 0) {
    endRecord()
  }
  return { records, error: null }
}

const isBlankRecord = (record: CsvRecord) => record.fields.every(cell => cell.trim().length === 0)

const normalizeCell = (cell: string) => cell.trim().normalize('NFC')

const sameHeader = (cells: readonly string[], expected: readonly string[]) =>
  cells.length === expected.length &&
  cells.every((cell, index) => normalizeCell(cell) === expected[index])

type DetectedFormat =
  | { format: 'canonical'; delimiter: ',' | ';' }
  | { format: 'pytr'; delimiter: ';'; language: PytrLanguage }

const detectFormat = (
  headerLine: string,
  requested: 'auto' | TradeRepublicImportFormat
): DetectedFormat | null => {
  const cellsFor = (delimiter: ',' | ';') => readCsv(headerLine, delimiter).records[0]?.fields ?? []
  if (requested !== 'canonical') {
    const cells = cellsFor(';')
    for (const language of ['en', 'fr', 'keys'] as const) {
      if (sameHeader(cells, PYTR_HEADERS[language])) {
        return { format: 'pytr', delimiter: ';', language }
      }
    }
  }
  if (requested !== 'pytr') {
    for (const delimiter of [',', ';'] as const) {
      if (sameHeader(cellsFor(delimiter), TRADE_REPUBLIC_CANONICAL_COLUMNS)) {
        return { format: 'canonical', delimiter }
      }
    }
  }
  return null
}

// --- Field parsing -------------------------------------------------------------

type RowIssue = Omit<TradeRepublicImportError, 'line'>

const describeValue = (value: string) =>
  JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value)

const parseDecimalField = (
  value: string,
  field: string,
  { pattern, maxFractionDigits }: { pattern: RegExp; maxFractionDigits: number },
  issues: RowIssue[]
): bigint | null => {
  if (!pattern.test(value)) {
    issues.push({
      field,
      code: 'INVALID_NUMBER',
      message: `${field} ${describeValue(value)} is not a plain decimal number${
        value.includes(',') ? ' (use "." as decimal separator, no thousands separator)' : ''
      }.`,
    })
    return null
  }
  const units = parseDecimalUnits(value)
  const fraction = units === null ? '' : (formatDecimalUnits(units).split('.')[1] ?? '')
  if (units === null || fraction.length > maxFractionDigits) {
    issues.push({
      field,
      code: 'INVALID_NUMBER',
      message: `${field} ${describeValue(value)} has more than ${maxFractionDigits} decimals.`,
    })
    return null
  }
  return units
}

const isValidCalendarDate = (date: string) => {
  const match = DATE_PATTERN.exec(date)
  if (!match) return false
  const [, year = '', month = '', day = ''] = match
  return (
    new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))).toISOString().slice(0, 10) ===
    date
  )
}

/** Normalized occurrence (`YYYY-MM-DD` or a UTC instant), or null once an issue is recorded. */
const parseOccurredAt = (
  value: string,
  source: TradeRepublicImportFormat,
  now: Date,
  issues: RowIssue[]
): string | null => {
  let occurredAt: string | null = null
  let epochMs = Number.NaN
  if (DATE_PATTERN.test(value) && isValidCalendarDate(value)) {
    occurredAt = value
    epochMs = Date.parse(`${value}T00:00:00Z`)
  } else {
    const withOffset = DATE_TIME_WITH_OFFSET_PATTERN.exec(value)
    const naive = source === 'pytr' ? PYTR_NAIVE_DATE_TIME_PATTERN.exec(value) : null
    const [, date = '', hours = '', minutes = '', seconds = '00'] = withOffset ?? naive ?? []
    const fraction = withOffset?.[5] ?? ''
    const offset = withOffset ? (withOffset[6] ?? 'Z') : 'Z'
    const offsetHours = Number(withOffset?.[7] ?? 0)
    const offsetMinutes = Number(withOffset?.[8] ?? 0)
    if (
      (withOffset || naive) &&
      isValidCalendarDate(date) &&
      Number(hours) <= 23 &&
      Number(minutes) <= 59 &&
      Number(seconds) <= 59 &&
      offsetHours <= 14 &&
      offsetMinutes <= 59
    ) {
      epochMs = Date.parse(
        `${date}T${hours}:${minutes}:${seconds}.${fraction.padEnd(3, '0').slice(0, 3)}${offset}`
      )
      occurredAt = Number.isNaN(epochMs) ? null : new Date(epochMs).toISOString()
    }
  }
  if (occurredAt === null) {
    issues.push({
      field: 'date',
      code: 'INVALID_DATE',
      message: `date ${describeValue(value)} must be YYYY-MM-DD or an ISO 8601 date-time with an offset${
        source === 'pytr' ? ' (pytr: YYYY-MM-DDTHH:MM:SS)' : ''
      }.`,
    })
    return null
  }
  if (epochMs < EARLIEST_DATE_MS || epochMs > now.getTime() + FUTURE_TOLERANCE_MS) {
    issues.push({
      field: 'date',
      code: 'DATE_OUT_OF_RANGE',
      message: `date ${describeValue(value)} is before 2000-01-01 or in the future.`,
    })
    return null
  }
  return occurredAt
}

/** A validated row before its idempotency key is assigned. */
export type TradeRepublicRowContent = Omit<TradeRepublicImportRow, 'line' | 'idempotencyKey'>

type RawRowValues = {
  date: string
  type: TradeRepublicTransactionType
  isin: string
  name: string
  quantity: string
  unitPrice: string
  amount: string
  fees: string
  taxes: string
  currency: string
  account: TradeRepublicAccount
}

/** Applies the per-type rules shared by both formats. */
const validateRow = (
  values: RawRowValues,
  source: TradeRepublicImportFormat,
  now: Date,
  issues: RowIssue[]
): TradeRepublicRowContent | null => {
  const rules = TYPE_RULES[values.type]
  // Signs are checked separately so a negative fee reports INVALID_SIGN, not INVALID_NUMBER.
  const numberPattern = source === 'pytr' ? PYTR_NUMBER_PATTERN : CANONICAL_NUMBER_PATTERN
  const occurredAt = parseOccurredAt(values.date, source, now, issues)

  const checkPresence = (field: string, value: string, rule: FieldRule) => {
    if (rule === 'required' && value.length === 0) {
      issues.push({
        field,
        code: 'MISSING_VALUE',
        message: `${field} is required for ${values.type}.`,
      })
      return false
    }
    if (rule === 'forbidden' && value.length > 0) {
      issues.push({
        field,
        code: 'VALUE_NOT_ALLOWED',
        message: `${field} must be empty for ${values.type}.`,
      })
      return false
    }
    return value.length > 0
  }

  let isin: string | null = null
  if (checkPresence('isin', values.isin, rules.isin)) {
    if (isValidIsin(values.isin)) {
      isin = values.isin
    } else {
      issues.push({
        field: 'isin',
        code: 'INVALID_ISIN',
        message: `isin ${describeValue(values.isin)} is not 12 uppercase characters with a valid check digit.`,
      })
    }
  }

  const name = values.name.length > 0 ? values.name : null
  if (name !== null && (name.length > MAX_NAME_LENGTH || hasControlCharacter(name))) {
    issues.push({
      field: 'name',
      code: 'INVALID_TEXT',
      message: `name must be at most ${MAX_NAME_LENGTH} characters without control characters.`,
    })
  }

  const positiveField = (
    field: string,
    value: string,
    rule: FieldRule,
    maxFractionDigits: number
  ) => {
    if (!checkPresence(field, value, rule)) return null
    const units = parseDecimalField(
      value,
      field,
      { pattern: numberPattern, maxFractionDigits },
      issues
    )
    if (units !== null && units <= 0n) {
      issues.push({ field, code: 'INVALID_SIGN', message: `${field} must be greater than 0.` })
      return null
    }
    return units
  }
  const quantity = positiveField('quantity', values.quantity, rules.quantity, 12)
  // pytr exports carry no unit price column.
  const unitPrice = positiveField(
    'unit_price',
    values.unitPrice,
    source === 'pytr' ? 'optional' : rules.unitPrice,
    10
  )
  if (values.type === 'DIVIDEND' && values.unitPrice.length > 0 && values.quantity.length === 0) {
    issues.push({
      field: 'quantity',
      code: 'MISSING_VALUE',
      message: 'quantity is required when a DIVIDEND gives a unit_price.',
    })
  }

  let amount: bigint | null = null
  if (checkPresence('amount', values.amount, 'required')) {
    amount = parseDecimalField(
      values.amount,
      'amount',
      { pattern: numberPattern, maxFractionDigits: 10 },
      issues
    )
    const signOk =
      amount === null ||
      (rules.amountSign === 'negative'
        ? amount < 0n
        : rules.amountSign === 'positive'
          ? amount > 0n
          : amount !== 0n)
    if (!signOk) {
      issues.push({
        field: 'amount',
        code: 'INVALID_SIGN',
        message: `amount must be ${rules.amountSign.replace('_', '-')} for ${values.type}.`,
      })
      amount = null
    }
  }

  const costField = (field: 'fees' | 'taxes', value: string, allowed: boolean) => {
    if (value.length === 0) return 0n
    const units = parseDecimalField(
      value,
      field,
      { pattern: numberPattern, maxFractionDigits: 10 },
      issues
    )
    if (units === null) return null
    if (units < 0n) {
      issues.push({ field, code: 'INVALID_SIGN', message: `${field} must not be negative.` })
      return null
    }
    if (!allowed && units !== 0n) {
      issues.push({
        field,
        code: 'VALUE_NOT_ALLOWED',
        message: `${field} must be empty for ${values.type}.`,
      })
      return null
    }
    return units
  }
  const fees = costField('fees', values.fees, rules.fees)
  const taxes = costField('taxes', values.taxes, rules.taxes)

  if (!isValidCurrencyCode(values.currency)) {
    issues.push({
      field: 'currency',
      code: 'INVALID_CURRENCY',
      message: `currency ${describeValue(values.currency)} is not an ISO 4217 code.`,
    })
  } else if (values.account === 'PEA' && values.currency !== 'EUR') {
    issues.push({
      field: 'currency',
      code: 'INVALID_CURRENCY',
      message: 'A PEA is always in EUR.',
    })
  }

  if (
    source === 'canonical' &&
    amount !== null &&
    quantity !== null &&
    unitPrice !== null &&
    fees !== null &&
    taxes !== null &&
    (values.type === 'BUY' || values.type === 'SELL' || values.type === 'DIVIDEND')
  ) {
    const gross = multiplyDecimalUnits(quantity, unitPrice)
    const isBuy = values.type === 'BUY'
    const expected = isBuy ? -(gross + fees + taxes) : gross - fees - taxes
    if (absDecimalUnits(expected - amount) > AMOUNT_TOLERANCE_UNITS) {
      issues.push({
        field: 'amount',
        code: 'AMOUNT_MISMATCH',
        message: `amount ${formatDecimalUnits(amount)} differs from ${
          isBuy ? '-(quantity × unit_price + fees + taxes)' : 'quantity × unit_price - fees - taxes'
        } = ${formatDecimalUnits(expected)} by more than 0.01.`,
      })
    }
  }

  if (
    issues.length > 0 ||
    occurredAt === null ||
    amount === null ||
    fees === null ||
    taxes === null
  ) {
    return null
  }
  return {
    source,
    account: values.account,
    type: values.type,
    occurredAt,
    isin,
    name,
    quantity: quantity === null ? null : formatDecimalUnits(quantity),
    unitPrice: unitPrice === null ? null : formatDecimalUnits(unitPrice),
    amount: formatDecimalUnits(amount),
    fees: formatDecimalUnits(fees),
    taxes: formatDecimalUnits(taxes),
    currency: values.currency,
  }
}

const parseCanonicalRecord = (cells: readonly string[], now: Date, issues: RowIssue[]) => {
  const [date = '', type = '', isin = '', name = '', quantity = '', unitPrice = '', amount = ''] =
    cells.map(normalizeCell)
  const [fees = '', taxes = '', currency = '', account = ''] = cells.slice(7).map(normalizeCell)
  if (!TRANSACTION_TYPES.includes(type as TradeRepublicTransactionType)) {
    issues.push({
      field: 'type',
      code: 'INVALID_TYPE',
      message: `type ${describeValue(type)} must be one of ${TRANSACTION_TYPES.join(', ')}.`,
    })
    return null
  }
  if (account !== 'PEA' && account !== 'CTO') {
    issues.push({
      field: 'account',
      code: 'INVALID_ACCOUNT',
      message: `account ${describeValue(account)} must be PEA or CTO.`,
    })
    return null
  }
  return validateRow(
    {
      date,
      type: type as TradeRepublicTransactionType,
      isin,
      name,
      quantity,
      unitPrice,
      amount,
      fees,
      taxes,
      currency,
      account,
    },
    'canonical',
    now,
    issues
  )
}

const parsePytrRecord = (
  cells: readonly string[],
  language: PytrLanguage,
  pytr: { account: TradeRepublicAccount; currency: string },
  now: Date,
  issues: RowIssue[]
) => {
  const [date = '', typeLabel = '', value = '', note = '', isin = '', shares = '', fees = ''] =
    cells.map(normalizeCell)
  const [taxes = '', isin2 = '', shares2 = ''] = cells.slice(7).map(normalizeCell)
  const eventKey =
    language === 'keys' ? typeLabel : (PYTR_TYPE_LABELS[language][typeLabel] ?? typeLabel)
  const type = PYTR_EVENT_TYPES[eventKey]
  if (type === undefined || type === null) {
    issues.push({
      field: 'type',
      code: 'UNSUPPORTED_TYPE',
      message:
        typeLabel.length === 0
          ? 'pytr could not classify this event; enter it as a canonical row.'
          : `pytr type ${describeValue(typeLabel)} has no canonical equivalent; enter it as a canonical row.`,
    })
    return null
  }
  if (isin2.length > 0 || shares2.length > 0) {
    issues.push({
      field: 'isin2',
      code: 'UNSUPPORTED_TYPE',
      message: 'Rows involving a second security need a manual canonical entry.',
    })
    return null
  }
  return validateRow(
    {
      date,
      type,
      isin,
      name: note,
      quantity: shares,
      unitPrice: '',
      amount: value,
      // pytr keeps Trade Republic's sign on fees: only the magnitude is meaningful.
      fees: fees.startsWith('-') ? fees.slice(1) : fees,
      taxes,
      currency: pytr.currency,
      account: pytr.account,
    },
    'pytr',
    now,
    issues
  )
}

const idempotencyMaterial = (row: TradeRepublicRowContent) =>
  JSON.stringify([
    'trade-republic.v1',
    row.account,
    row.type,
    row.occurredAt,
    row.isin,
    row.quantity,
    row.unitPrice,
    row.amount,
    row.fees,
    row.taxes,
    row.currency,
  ])

/**
 * Deterministic key: SHA-256 of the economic content (never the label), plus
 * the occurrence rank for identical rows of one file. Re-importing the same
 * file, or an overlapping export containing the same rows, yields the same keys.
 */
export const computeTradeRepublicIdempotencyKey = (row: TradeRepublicRowContent, occurrence = 0) =>
  `tr:${createHash('sha256')
    .update(
      occurrence === 0 ? idempotencyMaterial(row) : `${idempotencyMaterial(row)}#${occurrence}`
    )
    .digest('hex')}`

export const parseTradeRepublicCsv = (
  input: string,
  { format = 'auto', pytr, now = () => new Date() }: TradeRepublicImportOptions = {}
): TradeRepublicImportResult => {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
  const result: TradeRepublicImportResult = {
    format: null,
    pytrLanguage: null,
    delimiter: null,
    recordCount: 0,
    rows: [],
    errors: [],
    duplicateCount: 0,
    assumptions: [],
  }
  const fileError = (code: TradeRepublicImportErrorCode, message: string, line = 1) => {
    result.errors.push({ line, field: null, code, message })
    return result
  }

  if (text.trim().length === 0) {
    return fileError('EMPTY_FILE', 'The file is empty.')
  }
  const headerEnd = text.search(/\r\n|\n|\r/)
  const detected = detectFormat(headerEnd === -1 ? text : text.slice(0, headerEnd), format)
  if (!detected) {
    return fileError(
      'HEADER_UNRECOGNIZED',
      `Header must be exactly "${TRADE_REPUBLIC_CANONICAL_COLUMNS.join(',')}"${
        format === 'canonical'
          ? ''
          : ' or a pytr export_transactions header (languages en or fr, default options)'
      }.`
    )
  }
  result.format = detected.format
  result.delimiter = detected.delimiter

  if (detected.format === 'pytr') {
    result.pytrLanguage = detected.language
    if (
      !pytr ||
      (pytr.account !== 'PEA' && pytr.account !== 'CTO') ||
      !isValidCurrencyCode(pytr.currency) ||
      (pytr.account === 'PEA' && pytr.currency !== 'EUR')
    ) {
      return fileError(
        'OPTIONS_REQUIRED',
        'pytr exports have no account or currency column: pass the account (PEA or CTO) and its ISO 4217 currency (EUR for a PEA).'
      )
    }
    result.assumptions.push(
      `Every pytr row is booked on the ${pytr.account} account in ${pytr.currency}, as stated by the caller.`,
      'pytr writes date-times without their offset; they are read as UTC.',
      'pytr fee values keep the Trade Republic sign; their magnitude is used.',
      'pytr rows have no unit price, so the quantity × price consistency check does not apply.'
    )
  }

  const { records, error } = readCsv(text, detected.delimiter)
  const expectedColumns =
    detected.format === 'pytr'
      ? PYTR_HEADERS[detected.language].length
      : TRADE_REPUBLIC_CANONICAL_COLUMNS.length
  const currentTime = now()
  const occurrences = new Map<string, number>()

  for (const record of records.slice(1)) {
    if (isBlankRecord(record)) continue
    result.recordCount += 1
    const issues: RowIssue[] = []
    let draft: TradeRepublicRowContent | null = null
    if (record.fields.length !== expectedColumns) {
      issues.push({
        field: null,
        code: 'COLUMN_COUNT',
        message: `Expected ${expectedColumns} columns, found ${record.fields.length}.`,
      })
    } else if (detected.format === 'pytr' && pytr) {
      draft = parsePytrRecord(record.fields, detected.language, pytr, currentTime, issues)
    } else {
      draft = parseCanonicalRecord(record.fields, currentTime, issues)
    }
    if (!draft || issues.length > 0) {
      result.errors.push(...issues.map(issue => ({ line: record.line, ...issue })))
      continue
    }
    const material = idempotencyMaterial(draft)
    const occurrence = occurrences.get(material) ?? 0
    occurrences.set(material, occurrence + 1)
    if (occurrence > 0) result.duplicateCount += 1
    result.rows.push({
      line: record.line,
      idempotencyKey: computeTradeRepublicIdempotencyKey(draft, occurrence),
      ...draft,
    })
  }
  if (error) {
    result.errors.push({
      line: error.line,
      field: null,
      code: 'MALFORMED_CSV',
      message: error.message,
    })
  }
  return result
}

export type TradeRepublicImportSummary = {
  validRows: number
  rowsWithErrors: number
  firstDate: string | null
  lastDate: string | null
  byType: Partial<Record<TradeRepublicTransactionType, number>>
  /** Net cash movement (sum of amounts) per account and currency. */
  netCash: Array<{ account: TradeRepublicAccount; currency: string; rows: number; amount: string }>
}

export const summarizeTradeRepublicImport = (
  result: TradeRepublicImportResult
): TradeRepublicImportSummary => {
  const byType: Partial<Record<TradeRepublicTransactionType, number>> = {}
  const netCash = new Map<
    string,
    { account: TradeRepublicAccount; currency: string; rows: number; units: bigint }
  >()
  const dates = result.rows.map(row => row.occurredAt.slice(0, 10)).sort()
  for (const row of result.rows) {
    byType[row.type] = (byType[row.type] ?? 0) + 1
    const key = `${row.account}:${row.currency}`
    const entry = netCash.get(key) ?? {
      account: row.account,
      currency: row.currency,
      rows: 0,
      units: 0n,
    }
    entry.rows += 1
    entry.units += parseDecimalUnits(row.amount) ?? 0n
    netCash.set(key, entry)
  }
  return {
    validRows: result.rows.length,
    rowsWithErrors: new Set(result.errors.map(error => error.line)).size,
    firstDate: dates[0] ?? null,
    lastDate: dates.at(-1) ?? null,
    byType,
    netCash: [...netCash.values()]
      .sort((left, right) =>
        `${left.account}:${left.currency}`.localeCompare(`${right.account}:${right.currency}`)
      )
      .map(({ units, ...entry }) => ({ ...entry, amount: formatDecimalUnits(units) })),
  }
}
