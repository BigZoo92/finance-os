/**
 * Exact decimal arithmetic for provider amounts and imported quantities.
 *
 * Values are bigint counts of 10^-18 units, so sums over thousands of exchange
 * fills never pick up binary floating-point error. Only the operations the
 * Binance reconciliation and the Trade Republic import need are provided.
 */
export const DECIMAL_SCALE = 18

const UNITS_PER_ONE = 10n ** BigInt(DECIMAL_SCALE)
const DECIMAL_PATTERN = /^([+-])?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/
/** Bounds exponent notation so a hostile value cannot allocate a huge bigint. */
const MAX_EXPONENT = 1000

/**
 * Parses a decimal string (plain or exponent notation) or a finite number into
 * 10^-18 units. Returns null for anything else, including values more precise
 * than 18 fractional digits: they are rejected, never rounded.
 */
export const parseDecimalUnits = (value: unknown): bigint | null => {
  let text = ''
  if (typeof value === 'string') {
    text = value.trim()
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    text = String(value)
  }
  const match = DECIMAL_PATTERN.exec(text)
  if (!match) {
    return null
  }
  const [, sign, integerDigits = '', fractionDigits = '', exponentText] = match
  if (integerDigits.length === 0 && fractionDigits.length === 0) {
    return null
  }
  const exponent = exponentText === undefined ? 0 : Number(exponentText)
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > MAX_EXPONENT) {
    return null
  }
  const digits = BigInt(`${integerDigits}${fractionDigits}`)
  const shift = exponent - fractionDigits.length + DECIMAL_SCALE
  let units: bigint
  if (shift >= 0) {
    units = digits * 10n ** BigInt(shift)
  } else {
    const divisor = 10n ** BigInt(-shift)
    if (digits % divisor !== 0n) {
      return null
    }
    units = digits / divisor
  }
  return sign === '-' ? -units : units
}

/** Plain decimal text without exponent, leading `+` or trailing zeros (`-1.5`, `0`). */
export const formatDecimalUnits = (units: bigint): string => {
  const negative = units < 0n
  const absolute = negative ? -units : units
  const integerPart = absolute / UNITS_PER_ONE
  const fraction = (absolute % UNITS_PER_ONE)
    .toString()
    .padStart(DECIMAL_SCALE, '0')
    .replace(/0+$/, '')
  const body = fraction.length > 0 ? `${integerPart}.${fraction}` : `${integerPart}`
  return negative ? `-${body}` : body
}

/** Product of two unit values, truncated toward zero at 18 fractional digits. */
export const multiplyDecimalUnits = (left: bigint, right: bigint) => (left * right) / UNITS_PER_ONE

export const absDecimalUnits = (units: bigint) => (units < 0n ? -units : units)
