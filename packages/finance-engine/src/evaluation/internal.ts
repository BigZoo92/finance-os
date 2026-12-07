/**
 * Guards and numeric helpers shared by the evaluation modules. Internal: not
 * exported from `./index.ts`.
 *
 * Contract violations (a probability outside [0, 1], mismatched lengths, a
 * non-finite number) throw `RangeError`: a scoring pipeline must fail loudly
 * instead of silently averaging `NaN`s into a promotion decision.
 */

export const assertFinite = (value: number, name: string): void => {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number (received ${String(value)}).`)
  }
}

export const assertPositive = (value: number, name: string): void => {
  if (!(Number.isFinite(value) && value > 0)) {
    throw new RangeError(`${name} must be a finite number > 0 (received ${String(value)}).`)
  }
}

export const assertNonNegative = (value: number, name: string): void => {
  if (!(Number.isFinite(value) && value >= 0)) {
    throw new RangeError(`${name} must be a finite number >= 0 (received ${String(value)}).`)
  }
}

/** Closed interval [0, 1]. */
export const assertProbability = (value: number, name: string): void => {
  if (!(value >= 0 && value <= 1)) {
    throw new RangeError(`${name} must lie in [0, 1] (received ${String(value)}).`)
  }
}

/** Open interval (0, 1): quantile levels, significance levels, bet fractions. */
export const assertOpenUnitInterval = (value: number, name: string): void => {
  if (!(value > 0 && value < 1)) {
    throw new RangeError(`${name} must lie in (0, 1) (received ${String(value)}).`)
  }
}

export const assertBinaryOutcome = (value: number, name: string): void => {
  if (value !== 0 && value !== 1) {
    throw new RangeError(`${name} must be 0 or 1 (received ${String(value)}).`)
  }
}

export const assertPositiveInteger = (value: number, name: string): void => {
  if (!(Number.isSafeInteger(value) && value >= 1)) {
    throw new RangeError(`${name} must be a positive integer (received ${String(value)}).`)
  }
}

export const assertSameLength = (
  first: ArrayLike<unknown>,
  second: ArrayLike<unknown>,
  names: string
): void => {
  if (first.length !== second.length) {
    throw new RangeError(
      `${names} must have the same length (received ${first.length} and ${second.length}).`
    )
  }
}

export const assertNonEmpty = (values: ArrayLike<unknown>, name: string): void => {
  if (values.length === 0) {
    throw new RangeError(`${name} must not be empty.`)
  }
}

/** Indexed read that narrows `noUncheckedIndexedAccess` honestly instead of casting. */
export const valueAt = (values: ArrayLike<number>, index: number): number => {
  const value = values[index]
  if (value === undefined) {
    throw new RangeError(`Index ${index} is out of range (length ${values.length}).`)
  }
  return value
}

/**
 * Sample quantile of an ascending array by linear interpolation between order
 * statistics (Hyndman & Fan, "Sample quantiles in statistical packages",
 * Am. Stat. 50(4), 1996, definition 7: h = (n − 1)p).
 */
export const sortedQuantile = (sorted: readonly number[], probability: number): number => {
  assertNonEmpty(sorted, 'sorted')
  assertProbability(probability, 'probability')
  const position = (sorted.length - 1) * probability
  const lowerIndex = Math.floor(position)
  const lower = valueAt(sorted, lowerIndex)
  if (lowerIndex === sorted.length - 1) {
    return lower
  }
  return lower + (position - lowerIndex) * (valueAt(sorted, lowerIndex + 1) - lower)
}
