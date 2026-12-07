import { describe, expect, it } from 'bun:test'
import { normalCdf, normalPdf, normalQuantile } from './normal'

// Reference values: 0.5·erfc(−x/√2) and bisection on it, computed with CPython's
// `math` module (an independent implementation).
describe('standard normal helpers', () => {
  it('matches reference CDF values to double precision', () => {
    const cases: Array<[number, number]> = [
      [-3, 0.001_349_898_031_630_095_7],
      [-1, 0.158_655_253_931_457_05],
      [-0.5, 0.308_537_538_725_986_94],
      [0, 0.5],
      [0.3, 0.617_911_422_188_952_56],
      [1, 0.841_344_746_068_542_93],
      [1.959_963_984_540_054, 0.975],
      [3, 0.998_650_101_968_369_9],
    ]
    for (const [x, expected] of cases) {
      expect(Math.abs(normalCdf(x) - expected)).toBeLessThan(1e-15)
    }
  })

  it('keeps relative precision deep in the lower tail', () => {
    expect(Math.abs(normalCdf(-8) / 6.220_960_574_271_820_4e-16 - 1)).toBeLessThan(1e-8)
    expect(Math.abs(normalCdf(-20) / 2.753_624_118_606_331_4e-89 - 1)).toBeLessThan(1e-9)
    expect(normalCdf(-40)).toBe(0)
    expect(normalCdf(40)).toBe(1)
  })

  it('inverts the CDF, symmetrically and with exact edges', () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.959_963_984_540_054, 14)
    expect(normalQuantile(0.95)).toBeCloseTo(1.644_853_626_951_472_4, 14)
    expect(normalQuantile(0.001)).toBeCloseTo(-3.090_232_306_167_813_2, 13)
    expect(normalQuantile(1e-10)).toBeCloseTo(-6.361_340_902_404_057_5, 8)
    expect(normalQuantile(0.5)).toBe(0)
    // Mirrored tails: exact for probabilities whose complement is representable.
    expect(normalQuantile(0.25)).toBe(-normalQuantile(0.75))
    expect(normalQuantile(0.015_625)).toBe(-normalQuantile(0.984_375))
    expect(normalQuantile(0)).toBe(Number.NEGATIVE_INFINITY)
    expect(normalQuantile(1)).toBe(Number.POSITIVE_INFINITY)
    for (const p of [1e-6, 0.01, 0.024, 0.025, 0.2, 0.5, 0.8, 0.99]) {
      expect(Math.abs(normalCdf(normalQuantile(p)) - p)).toBeLessThan(2e-16)
    }
  })

  it('rejects probabilities outside [0, 1]', () => {
    expect(() => normalQuantile(-0.1)).toThrow(RangeError)
    expect(() => normalQuantile(1.1)).toThrow(RangeError)
    expect(() => normalQuantile(Number.NaN)).toThrow(RangeError)
  })

  it('computes the density', () => {
    expect(normalPdf(0)).toBeCloseTo(1 / Math.sqrt(2 * Math.PI), 15)
    expect(normalPdf(1.5)).toBeCloseTo(normalPdf(-1.5), 15)
  })
})
