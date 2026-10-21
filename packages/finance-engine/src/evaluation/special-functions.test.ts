import { describe, expect, it } from 'bun:test'
import { normalCdf } from './normal'
import {
  chiSquareCdf,
  chiSquareSurvival,
  logGamma,
  regularizedIncompleteBeta,
  studentTCdf,
} from './special-functions'

/** Closed forms of the Student-t CDF for ν = 1 … 4 (Abramowitz & Stegun 26.7.3–26.7.4). */
const closedFormStudentT: Record<number, (t: number) => number> = {
  1: t => 0.5 + Math.atan(t) / Math.PI,
  2: t => 0.5 + t / (2 * Math.sqrt(2 + t * t)),
  3: t => 0.5 + (t / Math.sqrt(3) / (1 + (t * t) / 3) + Math.atan(t / Math.sqrt(3))) / Math.PI,
  4: t => {
    const ratio = (t * t) / 4
    return 0.5 + ((3 / 8) * t * (1 - ratio / (3 * (1 + ratio)))) / Math.sqrt(1 + ratio)
  },
}

describe('logGamma', () => {
  it('matches factorials and Γ(½) = √π', () => {
    expect(logGamma(1)).toBeCloseTo(0, 14)
    expect(logGamma(2)).toBeCloseTo(0, 14)
    expect(logGamma(0.5)).toBeCloseTo(0.5 * Math.log(Math.PI), 14)
    let logFactorial = 0
    for (let n = 2; n <= 19; n += 1) {
      logFactorial += Math.log(n)
    }
    expect(logGamma(20)).toBeCloseTo(logFactorial, 12)
    // Γ(x + 1) = xΓ(x) across the reflection boundary.
    expect(logGamma(1.3) - logGamma(0.3)).toBeCloseTo(Math.log(0.3), 13)
  })

  it('rejects non-positive arguments', () => {
    expect(() => logGamma(0)).toThrow(RangeError)
    expect(() => logGamma(-1)).toThrow(RangeError)
  })
})

describe('regularizedIncompleteBeta', () => {
  it('reproduces the elementary cases', () => {
    for (const x of [0.01, 0.3, 0.5, 0.77, 0.999]) {
      expect(regularizedIncompleteBeta(x, 1, 1)).toBeCloseTo(x, 14)
      expect(regularizedIncompleteBeta(x, 3.5, 1)).toBeCloseTo(x ** 3.5, 14)
      expect(regularizedIncompleteBeta(x, 1, 2.5)).toBeCloseTo(1 - (1 - x) ** 2.5, 14)
      expect(regularizedIncompleteBeta(x, 2.2, 7.1)).toBeCloseTo(
        1 - regularizedIncompleteBeta(1 - x, 7.1, 2.2),
        14
      )
    }
    // ln Γ(80) ≈ 254: its last-bit error is ~3e-14 in the prefactor.
    expect(regularizedIncompleteBeta(0.5, 40, 40)).toBeCloseTo(0.5, 12)
    expect(regularizedIncompleteBeta(0, 2, 3)).toBe(0)
    expect(regularizedIncompleteBeta(1, 2, 3)).toBe(1)
  })

  it('rejects arguments outside the domain', () => {
    expect(() => regularizedIncompleteBeta(1.1, 1, 1)).toThrow(RangeError)
    expect(() => regularizedIncompleteBeta(0.5, 0, 1)).toThrow(RangeError)
  })
})

describe('studentTCdf', () => {
  it('matches the closed forms for 1 to 4 degrees of freedom', () => {
    for (const [degrees, closedForm] of Object.entries(closedFormStudentT)) {
      for (const t of [-7, -2.5, -1, -0.3, 0, 0.01, 0.8, 1.5, 3, 12]) {
        expect(studentTCdf(t, Number(degrees))).toBeCloseTo(closedForm(t), 13)
      }
    }
  })

  it('reproduces published quantiles', () => {
    // Student-t table values (6 decimals): t_{0.975, 10}, t_{0.95, 5}, t_{0.995, 30}, t_{0.975, 1}.
    expect(studentTCdf(2.228_139, 10)).toBeCloseTo(0.975, 6)
    expect(studentTCdf(2.015_048, 5)).toBeCloseTo(0.95, 6)
    expect(studentTCdf(2.749_996, 30)).toBeCloseTo(0.995, 6)
    expect(studentTCdf(12.706_205, 1)).toBeCloseTo(0.975, 6)
  })

  it('keeps relative precision in the far tail and tends to the normal', () => {
    // ν = 1: P(T < −10⁶) = atan(10⁻⁶)/π, without the cancellation of ½ + atan(t)/π.
    const tail = studentTCdf(-1e6, 1)
    expect(Math.abs(tail / (Math.atan(1e-6) / Math.PI) - 1)).toBeLessThan(1e-10)
    expect(Math.abs(studentTCdf(-1.959_964, 1e7) - normalCdf(-1.959_964))).toBeLessThan(1e-7)
    expect(studentTCdf(Number.POSITIVE_INFINITY, 3)).toBe(1)
    expect(studentTCdf(Number.NEGATIVE_INFINITY, 3)).toBe(0)
  })

  it('accepts non-integer degrees of freedom and rejects invalid ones', () => {
    const lower = studentTCdf(1, 4)
    const upper = studentTCdf(1, 5)
    const between = studentTCdf(1, 4.5)
    expect(between).toBeGreaterThan(lower)
    expect(between).toBeLessThan(upper)
    expect(() => studentTCdf(1, 0)).toThrow(RangeError)
    expect(() => studentTCdf(Number.NaN, 3)).toThrow(RangeError)
  })
})

describe('chi-square distribution', () => {
  it('matches the closed forms for 1 to 4 degrees of freedom', () => {
    for (const x of [0.05, 0.5, 1, 3.841_458_820_694_124, 7.5, 20]) {
      const root = Math.sqrt(x)
      expect(chiSquareCdf(x, 1)).toBeCloseTo(2 * normalCdf(root) - 1, 13)
      expect(chiSquareCdf(x, 2)).toBeCloseTo(-Math.expm1(-x / 2), 14)
      expect(chiSquareCdf(x, 3)).toBeCloseTo(
        2 * normalCdf(root) - 1 - Math.sqrt((2 * x) / Math.PI) * Math.exp(-x / 2),
        13
      )
      expect(chiSquareSurvival(x, 4)).toBeCloseTo(Math.exp(-x / 2) * (1 + x / 2), 14)
    }
  })

  it('reproduces the 95 % critical values', () => {
    expect(chiSquareCdf(3.841_458_820_694_124, 1)).toBeCloseTo(0.95, 12)
    expect(chiSquareCdf(7.814_727_903_251_178, 3)).toBeCloseTo(0.95, 12)
  })

  it('computes the upper tail directly', () => {
    // Q(1, 50) = e^{−50}: the complement 1 − P would be 0.
    const survival = chiSquareSurvival(100, 2)
    expect(Math.abs(survival / Math.exp(-50) - 1)).toBeLessThan(1e-12)
    expect(chiSquareSurvival(0, 3)).toBe(1)
    expect(chiSquareCdf(Number.POSITIVE_INFINITY, 3)).toBe(1)
    expect(() => chiSquareCdf(-1, 3)).toThrow(RangeError)
    expect(() => chiSquareSurvival(1, 0)).toThrow(RangeError)
  })
})
