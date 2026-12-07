/**
 * Shared primitives of the tax module: calendar dates, integer-cent money and
 * the input error type. Only `IsoDate`, `TaxInputError` and
 * `TaxInputErrorCode` are part of the public module boundary (`index.ts`).
 *
 * Money rule, applied by every file of `src/tax`:
 * - Callers pass EUR amounts as numbers. Each amount is converted once, at the
 *   module edge, to an integer number of cents by rounding its decimal
 *   representation half away from zero (1.005 → 101 cents, -1.005 → -101).
 * - All arithmetic then runs on integer cents. Every proportional allocation
 *   (a × b / c) and every rate application is computed exactly (BigInt) and
 *   rounded half away from zero to the cent, once per allocation, so the
 *   allocated parts always add back to the allocated total.
 * - Results are EUR numbers with at most two decimals (cents / 100). Unit
 *   values such as a weighted average price are informational and rounded to
 *   6 decimals; the cost basis itself is always tracked in total cents.
 * - The income-tax return expects whole euros: that last rounding belongs to
 *   the filing step and is not applied here.
 */

/** Calendar date `YYYY-MM-DD` (no time, no timezone). ISO dates compare lexicographically. */
export type IsoDate = string

export type TaxInputErrorCode =
  | 'INVALID_INPUT'
  | 'UNORDERED_EVENTS'
  | 'OVERSOLD_POSITION'
  | 'UNSUPPORTED_PERIOD'

/** Input the module refuses to compute on. Never swallowed: the caller decides. */
export class TaxInputError extends Error {
  readonly code: TaxInputErrorCode

  constructor(code: TaxInputErrorCode, message: string) {
    super(message)
    this.name = 'TaxInputError'
    this.code = code
  }
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

const parseIsoDate = (date: string, field: string): Date => {
  const parsed = ISO_DATE_PATTERN.test(date) ? new Date(`${date}T00:00:00.000Z`) : null
  // The round trip rejects impossible days (2026-02-30) that some engines roll over.
  if (
    parsed === null ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new TaxInputError(
      'INVALID_INPUT',
      `${field} must be a calendar date YYYY-MM-DD, got "${date}"`
    )
  }
  return parsed
}

export const assertIsoDate = (date: string, field: string): void => {
  parseIsoDate(date, field)
}

export const yearOf = (date: IsoDate): number => Number(date.slice(0, 4))

export const endOfYear = (year: number): IsoDate => `${year}-12-31`

/**
 * Same day `years` later. A 29 February start rolls over to 1 March in a
 * non-leap target year: a holding period counted from 29 February is only
 * treated as complete once 28 February has fully elapsed (conservative).
 */
export const addYears = (date: IsoDate, years: number): IsoDate => {
  const start = parseIsoDate(date, 'date')
  const shifted = new Date(
    Date.UTC(start.getUTCFullYear() + years, start.getUTCMonth(), start.getUTCDate())
  )
  return shifted.toISOString().slice(0, 10)
}

export const assertNonEmpty = (value: string, field: string): void => {
  if (value.trim() === '') {
    throw new TaxInputError('INVALID_INPUT', `${field} must not be empty`)
  }
}

const roundHalfAwayFromZero = (value: number): number => {
  const rounded = Math.sign(value) * Math.round(Math.abs(value))
  return rounded === 0 ? 0 : rounded
}

/** EUR amount → integer cents, rounding the decimal representation half away from zero. */
export const toCents = (eur: number, field: string): number => {
  if (!Number.isFinite(eur)) {
    throw new TaxInputError('INVALID_INPUT', `${field} must be a finite EUR amount, got ${eur}`)
  }
  const magnitude = Math.abs(eur)
  const text = String(magnitude)
  // Shifting the decimal point in the text avoids binary artifacts (1.005 * 100 = 100.49999999999999).
  const cents = Math.round(text.includes('e') ? magnitude * 100 : Number(`${text}e2`))
  if (!Number.isSafeInteger(cents)) {
    throw new TaxInputError('INVALID_INPUT', `${field} is out of range: ${eur}`)
  }
  if (cents === 0) {
    return 0
  }
  return eur < 0 ? -cents : cents
}

export const nonNegativeCents = (eur: number, field: string): number => {
  const cents = toCents(eur, field)
  if (cents < 0) {
    throw new TaxInputError('INVALID_INPUT', `${field} must be >= 0, got ${eur}`)
  }
  return cents
}

export const positiveCents = (eur: number, field: string): number => {
  const cents = toCents(eur, field)
  if (cents <= 0) {
    throw new TaxInputError('INVALID_INPUT', `${field} must be > 0, got ${eur}`)
  }
  return cents
}

export const fromCents = (cents: number): number => (cents === 0 ? 0 : cents / 100)

/** round(a × b / c) half away from zero, exact on safe integers. */
export const mulDivRound = (a: number, b: number, c: number): number => {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(c) || c <= 0) {
    throw new RangeError('mulDivRound expects safe integers and a positive divisor')
  }
  const product = BigInt(a) * BigInt(b)
  const magnitude = product < 0n ? -product : product
  const divisor = BigInt(c)
  const quotient = magnitude / divisor
  const rounded = (magnitude % divisor) * 2n >= divisor ? quotient + 1n : quotient
  return Number(product < 0n ? -rounded : rounded)
}

const RATE_SCALE = 100_000_000

/** Applies a rate (0.128 = 12.8 %) to an amount in cents; rates are exact to 1e-8. */
export const applyRate = (cents: number, rate: number): number =>
  mulDivRound(cents, Math.round(rate * RATE_SCALE), RATE_SCALE)

/** Share of `totalCents` for `part` units out of `whole` (fractional units allowed). */
export const allocateByQuantity = (totalCents: number, part: number, whole: number): number =>
  roundHalfAwayFromZero((totalCents * part) / whole)

export const roundUnitValue = (value: number): number => {
  const rounded = Math.round(value * 1e6) / 1e6
  return rounded === 0 ? 0 : rounded
}

/** Deterministic French formatting for reasoning lines (no Intl: stable across runtimes). */
export const formatEur = (cents: number): string => {
  const magnitude = Math.abs(cents)
  const euros = String(Math.trunc(magnitude / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  const rest = String(magnitude % 100).padStart(2, '0')
  return `${cents < 0 ? '-' : ''}${euros},${rest} €`
}

export const formatRate = (rate: number): string =>
  `${String(Number((rate * 100).toFixed(4))).replace('.', ',')} %`
