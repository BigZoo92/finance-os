import { createHash } from 'node:crypto'

/** Decimal values travel as strings to keep full numeric precision. */
export type DecimalInput = string | number

/**
 * Canonical decimal text: no exponent, no leading `+`, no trailing zeros,
 * so `1.50`, `1.5` and `1.500000` hash identically.
 */
export const normalizeDecimal = (value: DecimalInput): string => {
  const text = typeof value === 'number' ? numberToPlainString(value) : value.trim()
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(text)) {
    throw new Error(`invalid decimal: ${JSON.stringify(value)}`)
  }
  const negative = text.startsWith('-')
  const unsigned = text.replace(/^[-+]/, '')
  const [integerPartRaw = '0', fractionRaw = ''] = unsigned.split('.')
  const integerPart = integerPartRaw.replace(/^0+(?=\d)/, '') || '0'
  const fraction = fractionRaw.replace(/0+$/, '')
  const body = fraction.length > 0 ? `${integerPart}.${fraction}` : integerPart
  return negative && body !== '0' ? `-${body}` : body
}

const numberToPlainString = (value: number): string => {
  if (!Number.isFinite(value)) {
    throw new Error(`invalid decimal: ${value}`)
  }
  // toFixed avoids exponent notation for the magnitudes stored in the ledger.
  return value.toFixed(12)
}

export const normalizeOptionalDecimal = (value: DecimalInput | null | undefined) =>
  value === null || value === undefined ? null : normalizeDecimal(value)

/** Stable JSON: object keys sorted recursively, dates as ISO strings. */
export const canonicalJson = (value: unknown): string => JSON.stringify(sortValue(value))

const sortValue = (value: unknown): unknown => {
  if (value instanceof Date) {
    return value.toISOString()
  }
  if (Array.isArray(value)) {
    return value.map(sortValue)
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .flatMap(key => {
          const entry = (value as Record<string, unknown>)[key]
          return entry === undefined ? [] : [[key, sortValue(entry)]]
        })
    )
  }
  return value
}

export const sha256Hex = (input: string | Uint8Array) =>
  createHash('sha256').update(input).digest('hex')

export const contentHash = (value: unknown) => sha256Hex(canonicalJson(value))
