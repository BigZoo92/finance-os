/**
 * Small numeric and calendar helpers shared by the regime modules. Internal:
 * not exported from `./index.ts`.
 */
import type { IsoDate } from '../market/types'

/**
 * Days since 1970-01-01 of a `YYYY-MM-DD` date, without `Date` (Hinnant,
 * "chrono-compatible low-level date algorithms", days_from_civil). Called for
 * every bar of a panel, so it avoids `Date.parse`.
 */
export const dayNumber = (date: IsoDate): number => {
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  const day = Number(date.slice(8, 10))
  if (!(Number.isInteger(year) && month >= 1 && month <= 12 && day >= 1 && day <= 31)) {
    throw new RangeError(`invalid date: ${date}`)
  }
  const y = month <= 2 ? year - 1 : year
  const era = Math.floor(y / 400)
  const yearOfEra = y - era * 400
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear
  return era * 146_097 + dayOfEra - 719_468
}

/** Inverse of `dayNumber` (Hinnant, civil_from_days). */
export const isoFromDayNumber = (days: number): IsoDate => {
  const z = days + 719_468
  const era = Math.floor(z / 146_097)
  const dayOfEra = z - era * 146_097
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36_524) -
      Math.floor(dayOfEra / 146_096)) /
      365
  )
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100))
  const mp = Math.floor((5 * dayOfYear + 2) / 153)
  const day = dayOfYear - Math.floor((153 * mp + 2) / 5) + 1
  const month = mp < 10 ? mp + 3 : mp - 9
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0)
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** 32-bit FNV-1a hash of a string, as 8 hex digits (identifies a configuration, not a secret). */
export const fnv1aHex = (text: string): string => {
  let hash = 0x811c_9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x0100_0193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/**
 * Mid-rank percentile of `value` among the finite entries of `values[0..end)`:
 * (#{x < value} + ½ #{x = value}) / #{finite x}. Null when there is none.
 */
export const midRankPercentile = (
  values: Float64Array,
  end: number,
  value: number
): number | null => {
  let below = 0
  let equal = 0
  let count = 0
  for (let index = 0; index < end; index += 1) {
    const x = values[index] as number
    if (Number.isNaN(x)) continue
    count += 1
    if (x < value) below += 1
    else if (x === value) equal += 1
  }
  return count === 0 ? null : (below + 0.5 * equal) / count
}

export const assertFiniteNumber = (value: number, name: string): void => {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number (received ${String(value)}).`)
  }
}

export const assertPositiveInteger = (value: number, name: string): void => {
  if (!(Number.isSafeInteger(value) && value >= 1)) {
    throw new RangeError(`${name} must be a positive integer (received ${String(value)}).`)
  }
}

export const assertNonNegativeInteger = (value: number, name: string): void => {
  if (!(Number.isSafeInteger(value) && value >= 0)) {
    throw new RangeError(`${name} must be a non-negative integer (received ${String(value)}).`)
  }
}
