import { describe, expect, it } from 'bun:test'
import {
  addDecimals,
  endOfUtcDay,
  negateDecimal,
  parseProviderDate,
  parseProviderTimestamp,
  toDecimal,
} from './batch'

describe('toDecimal', () => {
  it('canonicalizes provider and legacy numeric text without floating point', () => {
    expect(toDecimal('-20.50')).toBe('-20.5')
    expect(toDecimal('3.000000000000')).toBe('3')
    expect(toDecimal(' 0.10000000 ')).toBe('0.1')
    expect(toDecimal('1e-8')).toBe('0.00000001')
    expect(toDecimal(12)).toBe('12')
  })

  it('keeps unknown values unknown', () => {
    expect(toDecimal(null)).toBeNull()
    expect(toDecimal(undefined)).toBeNull()
    expect(toDecimal('')).toBeNull()
    expect(toDecimal('1,234.50')).toBeNull()
    expect(toDecimal('n/a')).toBeNull()
    expect(toDecimal(Number.NaN)).toBeNull()
  })
})

describe('decimal arithmetic', () => {
  it('adds exactly across scales and signs', () => {
    expect(addDecimals('0.1', '0.2')).toBe('0.3')
    expect(addDecimals('123456789.123456789012', '0.000000000001')).toBe('123456789.123456789013')
    expect(addDecimals('5', '-7.25')).toBe('-2.25')
    expect(addDecimals('-1.5', '1.5')).toBe('0')
  })

  it('negates canonical decimals', () => {
    expect(negateDecimal('400')).toBe('-400')
    expect(negateDecimal('-3')).toBe('3')
    expect(negateDecimal('0')).toBe('0')
  })
})

describe('provider timestamps', () => {
  it('reads Flex compact dates and naive timestamps as UTC', () => {
    expect(parseProviderTimestamp('20260512')?.toISOString()).toBe('2026-05-12T00:00:00.000Z')
    expect(parseProviderTimestamp('20260512;101500')?.toISOString()).toBe(
      '2026-05-12T10:15:00.000Z'
    )
    expect(parseProviderTimestamp('2026-05-12 10:15:00')?.toISOString()).toBe(
      '2026-05-12T10:15:00.000Z'
    )
    expect(parseProviderTimestamp('2026-05-12;10:15:00')?.toISOString()).toBe(
      '2026-05-12T10:15:00.000Z'
    )
  })

  it('honors explicit offsets', () => {
    expect(parseProviderTimestamp('2026-05-01T08:00:00.000Z')?.toISOString()).toBe(
      '2026-05-01T08:00:00.000Z'
    )
    expect(parseProviderTimestamp('2026-05-01T08:00:00+02:00')?.toISOString()).toBe(
      '2026-05-01T06:00:00.000Z'
    )
  })

  it('rejects ambiguous or impossible dates instead of guessing', () => {
    expect(parseProviderTimestamp('05/12/2026')).toBeNull()
    expect(parseProviderTimestamp('2026-02-31')).toBeNull()
    expect(parseProviderTimestamp('')).toBeNull()
    expect(parseProviderTimestamp(null)).toBeNull()
  })

  it('derives calendar dates and the close of a day', () => {
    expect(parseProviderDate('20260512')).toBe('2026-05-12')
    expect(parseProviderDate('2026-05-12')).toBe('2026-05-12')
    expect(endOfUtcDay('2026-05-12').toISOString()).toBe('2026-05-12T23:59:59.999Z')
  })
})
