import { describe, expect, it } from 'bun:test'
import { canonicalJson, contentHash, normalizeDecimal } from './canonical'

describe('normalizeDecimal', () => {
  it('produces one canonical text per numeric value', () => {
    expect(normalizeDecimal('1.50')).toBe('1.5')
    expect(normalizeDecimal('+0001.500000')).toBe('1.5')
    expect(normalizeDecimal('-0.000')).toBe('0')
    expect(normalizeDecimal('.25')).toBe('0.25')
    expect(normalizeDecimal(12)).toBe('12')
    expect(normalizeDecimal(0.1)).toBe('0.1')
    expect(normalizeDecimal('-42.0100')).toBe('-42.01')
  })

  it('rejects values that are not plain decimals', () => {
    expect(() => normalizeDecimal('1e5')).toThrow()
    expect(() => normalizeDecimal('abc')).toThrow()
    expect(() => normalizeDecimal(Number.NaN)).toThrow()
    expect(() => normalizeDecimal('')).toThrow()
  })
})

describe('canonical hashing', () => {
  it('ignores key order and undefined entries but not values', () => {
    const left = { b: 2, a: { d: new Date('2026-01-02T00:00:00.000Z'), c: [1, 2] }, x: undefined }
    const right = { a: { c: [1, 2], d: new Date('2026-01-02T00:00:00.000Z') }, b: 2 }
    expect(canonicalJson(left)).toBe(canonicalJson(right))
    expect(contentHash(left)).toBe(contentHash(right))
    expect(contentHash({ ...right, b: 3 })).not.toBe(contentHash(right))
  })
})
