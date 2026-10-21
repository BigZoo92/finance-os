import { describe, expect, it } from 'bun:test'
import { dieboldMarianoTest } from './diebold-mariano'
import { longRunVariance } from './hac'
import type { HacKernel } from './hac'
import { createPrng } from './prng'

/**
 * Rejection rate at 5 % (two-sided) on loss differentials that are overlapping
 * h-step sums of i.i.d. shocks with mean `mean` (MA(h − 1), as for h-step
 * forecasts issued every period).
 */
const rejectionRate = ({
  seed,
  replications,
  observations,
  horizon,
  kernel,
  mean = 0,
}: {
  seed: number
  replications: number
  observations: number
  horizon: number
  kernel: HacKernel
  mean?: number
}) => {
  const prng = createPrng(seed)
  let rejections = 0
  for (let replication = 0; replication < replications; replication += 1) {
    const shocks = Array.from({ length: observations + horizon - 1 }, () => prng.normal())
    const differences = Array.from({ length: observations }, (_, start) => {
      let sum = mean
      for (let lag = 0; lag < horizon; lag += 1) {
        sum += shocks[start + lag] ?? 0
      }
      return sum
    })
    const test = dieboldMarianoTest({ differences, horizon, kernel })
    rejections += test !== null && test.pValueTwoSided < 0.05 ? 1 : 0
  }
  return rejections / replications
}

describe('dieboldMarianoTest', () => {
  it('reduces to the paired t-test for one-step forecasts (Student, sleep data)', () => {
    // Cushny & Peebles data as analysed by "Student" (1908); R t.test(paired):
    // t = 4.0621, df = 9, p-value = 0.002833.
    const differences = [1.2, 2.4, 1.3, 1.3, 0, 1, 1.8, 0.8, 4.6, 1.4]
    const test = dieboldMarianoTest({ differences })
    expect(test?.statistic).toBeCloseTo(4.062_128, 6)
    expect(test?.degreesOfFreedom).toBe(9)
    expect(test?.pValueTwoSided).toBeCloseTo(0.002_833, 6)
    expect(test?.pValueGreater).toBeCloseTo(0.002_833 / 2, 6)
    expect((test?.pValueGreater ?? 0) + (test?.pValueLess ?? 0)).toBeCloseTo(1, 14)
    expect(test?.meanDifference).toBeCloseTo(1.58, 14)
  })

  it('applies the long-run variance at lag h − 1 and the HLN factor', () => {
    const differences = [0.4, -0.1, 0.9, 0.3, 0.6, -0.2, 0.8, 0.1, 0.5, 0.7, -0.3, 0.2]
    const observations = differences.length
    for (const kernel of ['truncated', 'bartlett'] as const) {
      const test = dieboldMarianoTest({ differences, horizon: 3, kernel })
      const { mean, longRunVariance: omega } = longRunVariance({
        series: differences,
        lag: 2,
        kernel,
      })
      const dm = mean / Math.sqrt(omega / observations)
      const factor = Math.sqrt((observations + 1 - 6 + 6 / observations) / observations)
      expect(test?.kernel).toBe(kernel)
      expect(test?.lag).toBe(2)
      expect(test?.dieboldMariano).toBeCloseTo(dm, 13)
      expect(test?.statistic).toBeCloseTo(dm * factor, 13)
    }
  })

  it('holds its size on overlapping forecasts with the truncated kernel, not with Newey–West', () => {
    // The finding behind the default: Bartlett weights at lag h − 1 under-estimate
    // the long-run variance of MA(h − 1) differentials (≈ 11/16 of it for h = 4).
    const common = { seed: 801, replications: 1500, observations: 120, horizon: 4 }
    const truncated = rejectionRate({ ...common, kernel: 'truncated' })
    const neweyWest = rejectionRate({ ...common, kernel: 'bartlett' })
    expect(truncated).toBeGreaterThan(0.03)
    expect(truncated).toBeLessThan(0.08)
    expect(neweyWest).toBeGreaterThan(0.08)
    // One-step forecasts: both kernels reduce to the t-test and hold the level.
    const oneStep = rejectionRate({ ...common, horizon: 1, kernel: 'truncated' })
    expect(Math.abs(oneStep - 0.05)).toBeLessThan(0.02)
  })

  it('detects a real accuracy difference', () => {
    const power = rejectionRate({
      seed: 802,
      replications: 400,
      observations: 120,
      horizon: 4,
      kernel: 'truncated',
      mean: 2,
    })
    expect(power).toBeGreaterThan(0.9)
    const prng = createPrng(803)
    const differences = Array.from({ length: 200 }, () => 0.3 + prng.normal())
    const test = dieboldMarianoTest({ differences })
    expect(test?.pValueGreater ?? 1).toBeLessThan(0.01)
    expect(test?.pValueLess ?? 0).toBeGreaterThan(0.99)
  })

  it('is null when the statistic is undefined', () => {
    expect(dieboldMarianoTest({ differences: [0.5] })).toBeNull()
    expect(dieboldMarianoTest({ differences: [] })).toBeNull()
    // Identical forecasts: every differential is 0.
    expect(dieboldMarianoTest({ differences: [0, 0, 0, 0] })).toBeNull()
    // T + 1 − 2h + h(h − 1)/T = 3 + 1 − 6 + 2 = 0: too short for a 3-step correction.
    expect(dieboldMarianoTest({ differences: [1, -1, 2], horizon: 3 })).toBeNull()
  })

  it('rejects invalid inputs', () => {
    expect(() => dieboldMarianoTest({ differences: [1, 2], horizon: 0 })).toThrow(RangeError)
    expect(() => dieboldMarianoTest({ differences: [1, Number.NaN, 2] })).toThrow(RangeError)
    expect(() => dieboldMarianoTest({ differences: [Number.POSITIVE_INFINITY] })).toThrow(
      RangeError
    )
  })
})
