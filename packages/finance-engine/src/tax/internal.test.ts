import { describe, expect, it } from 'bun:test'
import {
  addYears,
  applyRate,
  assertIsoDate,
  formatEur,
  formatRate,
  mulDivRound,
  TaxInputError,
  toCents,
} from './internal'

describe('tax money primitives', () => {
  it('converts EUR to cents on the decimal representation, half away from zero', () => {
    expect(toCents(1.005, 'x')).toBe(101)
    expect(toCents(-1.005, 'x')).toBe(-101)
    expect(toCents(0.1 + 0.2, 'x')).toBe(30)
    expect(toCents(1234.5678, 'x')).toBe(123457)
    expect(toCents(1e-7, 'x')).toBe(0)
    expect(() => toCents(Number.NaN, 'x')).toThrow(TaxInputError)
  })

  it('allocates proportionally and exactly, rounding half away from zero once', () => {
    expect(mulDivRound(100_000, 45_000, 120_000)).toBe(37_500)
    expect(mulDivRound(7, 1, 2)).toBe(4)
    expect(mulDivRound(-7, 1, 2)).toBe(-4)
    // Beyond 2^53 for the intermediate product: still exact.
    expect(mulDivRound(9_000_000_000_000, 3_000, 9_000)).toBe(3_000_000_000_000)
  })

  it('applies rates exactly', () => {
    expect(applyRate(75_000, 0.314)).toBe(23_550)
    expect(applyRate(149_000, 0.186)).toBe(27_714)
    expect(applyRate(0, 0.128)).toBe(0)
  })

  it('formats amounts and rates deterministically for reasoning lines', () => {
    expect(formatEur(105_000)).toBe('1 050,00 €')
    expect(formatEur(-5)).toBe('-0,05 €')
    expect(formatEur(123_456_789)).toBe('1 234 567,89 €')
    expect(formatRate(0.186)).toBe('18,6 %')
    expect(formatRate(0.075)).toBe('7,5 %')
  })
})

describe('tax calendar primitives', () => {
  it('validates calendar dates strictly', () => {
    expect(() => assertIsoDate('2026-02-30', 'd')).toThrow(TaxInputError)
    expect(() => assertIsoDate('2026-2-3', 'd')).toThrow(TaxInputError)
    expect(() => assertIsoDate('2026-10-10T00:00:00Z', 'd')).toThrow(TaxInputError)
    expect(() => assertIsoDate('2024-02-29', 'd')).not.toThrow()
  })

  it('adds years date to date, rolling 29 February to 1 March', () => {
    expect(addYears('2021-03-15', 5)).toBe('2026-03-15')
    expect(addYears('2024-02-29', 4)).toBe('2028-02-29')
    expect(addYears('2024-02-29', 5)).toBe('2029-03-01')
  })
})
