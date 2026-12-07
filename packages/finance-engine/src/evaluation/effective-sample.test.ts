import { describe, expect, it } from 'bun:test'
import {
  effectiveResolutions,
  effectiveSampleSize,
  nonOverlappingSubset,
  type ResolutionWindow,
} from './effective-sample'
import { forecastLongRunVariance, longRunVariance, neweyWestLag } from './hac'
import { createPrng, type Prng } from './prng'

/** x_t = ε_t + … + ε_{t−h+1}: what h-step returns (or errors) issued every period look like. */
const overlappingSums = (prng: Prng, length: number, horizon: number) => {
  const shocks = Array.from({ length: length + horizon - 1 }, () => prng.normal())
  return Array.from({ length }, (_, start) =>
    shocks.slice(start, start + horizon).reduce((total, shock) => total + shock, 0)
  )
}

describe('longRunVariance', () => {
  // x = 1, 2, 3, 4: γ̂0 = 1.25, γ̂1 = 0.3125, γ̂2 = −0.375 (divisor T).
  const series = [1, 2, 3, 4]

  it('weights the autocovariances with the Bartlett or truncated kernel', () => {
    expect(longRunVariance({ series, lag: 0 }).longRunVariance).toBeCloseTo(1.25, 15)
    expect(longRunVariance({ series, lag: 1 }).longRunVariance).toBeCloseTo(1.5625, 15)
    expect(longRunVariance({ series, lag: 1, kernel: 'truncated' }).longRunVariance).toBeCloseTo(
      1.875,
      15
    )
    expect(longRunVariance({ series, lag: 2 }).longRunVariance).toBeCloseTo(
      1.25 + 0.625 / 1.5 - 0.25,
      14
    )
    expect(longRunVariance({ series, lag: 2, kernel: 'truncated' }).longRunVariance).toBeCloseTo(
      1.125,
      15
    )
    expect(longRunVariance({ series, lag: 2 }).mean).toBe(2.5)
  })

  it('falls back to Bartlett when the truncated estimate is not positive', () => {
    // Alternating signs: γ̂1 = −(T − 1)/T·γ̂0, so the truncated estimate is negative.
    const alternating = Array.from({ length: 10 }, (_, index) => (index % 2 === 0 ? 1 : -1))
    const estimate = forecastLongRunVariance({ series: alternating, horizon: 2 })
    expect(estimate.kernel).toBe('bartlett')
    expect(estimate.longRunVariance).toBeCloseTo(1 / 10, 14)
    expect(forecastLongRunVariance({ series, horizon: 2 }).kernel).toBe('truncated')
    expect(forecastLongRunVariance({ series, horizon: 50 }).lag).toBe(3)
  })

  it('recovers Ω for overlapping sums with the truncated kernel, about 2/3 of it with Bartlett', () => {
    // h = 4: γ_k = 4 − k, Ω = h² = 16; Bartlett at lag 3 expects 4 + 2(3·¾ + 2·½ + 1·¼) = 11.
    const prng = createPrng(701)
    let truncated = 0
    let bartlett = 0
    const replications = 200
    for (let replication = 0; replication < replications; replication += 1) {
      const sums = overlappingSums(prng, 1000, 4)
      truncated += longRunVariance({ series: sums, lag: 3, kernel: 'truncated' }).longRunVariance
      bartlett += longRunVariance({ series: sums, lag: 3 }).longRunVariance
    }
    expect(Math.abs(truncated / replications / 16 - 1)).toBeLessThan(0.03)
    expect(Math.abs(bartlett / replications / 11 - 1)).toBeLessThan(0.03)
  })

  it('treats null as a missing period, keeping lags in periods (Parzen 1963)', () => {
    // Present 1, 3, 4 (mean 8/3): γ̂0 = 14/9, γ̂1 = (4/3·1/3)/3 = 4/27, γ̂2 = (1/3·−5/3)/3 = −5/27.
    const gapped = [1, null, 3, 4]
    const estimate = longRunVariance({ series: gapped, lag: 2, kernel: 'truncated' })
    expect(estimate.mean).toBeCloseTo(8 / 3, 15)
    expect(estimate.variance).toBeCloseTo(14 / 9, 15)
    expect(estimate.longRunVariance).toBeCloseTo(14 / 9 + (2 * 4) / 27 - (2 * 5) / 27, 14)
    expect(estimate.observations).toBe(3)
    expect(() => longRunVariance({ series: [null, null], lag: 0 })).toThrow(RangeError)
  })

  it('uses the Newey–West (1994) rule-of-thumb lag', () => {
    expect(neweyWestLag(100)).toBe(4)
    expect(neweyWestLag(1000)).toBe(6)
    expect(neweyWestLag(1)).toBe(1)
  })

  it('rejects invalid lags and values', () => {
    expect(() => longRunVariance({ series, lag: 4 })).toThrow(RangeError)
    expect(() => longRunVariance({ series, lag: 1.5 })).toThrow(RangeError)
    expect(() => longRunVariance({ series: [], lag: 0 })).toThrow(RangeError)
    expect(() => longRunVariance({ series: [1, Number.NaN], lag: 0 })).toThrow(RangeError)
    expect(() => forecastLongRunVariance({ series, horizon: 0 })).toThrow(RangeError)
  })
})

describe('nonOverlappingSubset', () => {
  it('counts one resolution per horizon for forecasts issued every period', () => {
    // 210 daily forecasts of 21-session returns: windows (t, t + 21].
    const windows = Array.from({ length: 210 }, (_, issuedAt) => ({
      issuedAt,
      resolvedAt: issuedAt + 21,
    }))
    const subset = nonOverlappingSubset(windows)
    expect(subset).toHaveLength(10)
    expect(subset.slice(0, 3)).toEqual([0, 21, 42])
  })

  it('treats touching windows as disjoint and identical windows as one', () => {
    expect(
      nonOverlappingSubset([
        { issuedAt: 0, resolvedAt: 1 },
        { issuedAt: 1, resolvedAt: 2 },
      ])
    ).toEqual([0, 1])
    expect(
      nonOverlappingSubset([
        { issuedAt: 0, resolvedAt: 2 },
        { issuedAt: 1, resolvedAt: 3 },
      ])
    ).toEqual([0])
    const sameWindow: ResolutionWindow[] = Array.from({ length: 5 }, () => ({
      issuedAt: 10,
      resolvedAt: 31,
    }))
    expect(nonOverlappingSubset(sameWindow)).toEqual([0])
    expect(nonOverlappingSubset([])).toEqual([])
  })

  it('is optimal where a first-issued-first greedy is not', () => {
    // A long window issued first would block the two short ones.
    const windows = [
      { issuedAt: 0, resolvedAt: 10 },
      { issuedAt: 1, resolvedAt: 3 },
      { issuedAt: 4, resolvedAt: 6 },
    ]
    expect(nonOverlappingSubset(windows)).toEqual([1, 2])
  })

  it('rejects empty or reversed windows', () => {
    expect(() => nonOverlappingSubset([{ issuedAt: 1, resolvedAt: 1 }])).toThrow(RangeError)
    expect(() => nonOverlappingSubset([{ issuedAt: 2, resolvedAt: 1 }])).toThrow(RangeError)
    expect(() => nonOverlappingSubset([{ issuedAt: Number.NaN, resolvedAt: 1 }])).toThrow(
      RangeError
    )
  })
})

describe('effectiveSampleSize', () => {
  it('stays near T for independent data', () => {
    const prng = createPrng(702)
    const series = Array.from({ length: 2000 }, () => prng.normal())
    const effective = effectiveSampleSize({ series }) ?? 0
    expect(effective).toBeGreaterThan(0.8 * 2000)
    expect(effective).toBeLessThanOrEqual(2000)
  })

  it('is about T/h for overlapping h-step sums', () => {
    const prng = createPrng(703)
    const series = overlappingSums(prng, 3000, 10)
    const effective = effectiveSampleSize({ series, horizon: 10 }) ?? 0
    expect(Math.abs(effective / 300 - 1)).toBeLessThan(0.2)
  })

  it('is about T(1 − φ)/(1 + φ) for an AR(1) series', () => {
    const prng = createPrng(704)
    let state = 0
    const series = Array.from({ length: 4000 }, () => {
      state = 0.6 * state + prng.normal()
      return state
    })
    // Lag ⌊4·40^(2/9)⌋ = 9 truncates Σφ^k: the target is 4000/(1 + 2·Σ_{k≤9} 0.6^k) ≈ 1008.
    const effective = effectiveSampleSize({ series }) ?? 0
    expect(Math.abs(effective / 1000 - 1)).toBeLessThan(0.15)
  })

  it('is null when undefined and never exceeds T', () => {
    expect(effectiveSampleSize({ series: [1] })).toBeNull()
    expect(effectiveSampleSize({ series: [] })).toBeNull()
    expect(effectiveSampleSize({ series: [2, 2, 2, 2] })).toBeNull()
    const alternating = Array.from({ length: 50 }, (_, index) => (index % 2 === 0 ? 1 : -1))
    expect(effectiveSampleSize({ series: alternating })).toBe(50)
    expect(() => effectiveSampleSize({ series: [1, 2], horizon: 0 })).toThrow(RangeError)
  })
})

describe('effectiveResolutions', () => {
  it('takes the smaller of the window count and the autocorrelation bound', () => {
    const prng = createPrng(705)
    const values = overlappingSums(prng, 630, 21)
    const resolutions = values.map((value, issuedAt) => ({
      issuedAt,
      resolvedAt: issuedAt + 21,
      value,
    }))
    const result = effectiveResolutions({ resolutions, horizon: 21 })
    expect(result.observations).toBe(630)
    expect(result.nonOverlapping).toBe(30)
    expect(result.autocorrelationAdjusted).not.toBeNull()
    expect(result.effective).toBe(
      Math.min(result.nonOverlapping, result.autocorrelationAdjusted ?? Number.POSITIVE_INFINITY)
    )
    expect(result.effective).toBeLessThanOrEqual(30)
  })

  it('orders values by issue date before measuring the autocorrelation', () => {
    const resolutions = [3, 1, 2, 0].map(issuedAt => ({
      issuedAt,
      resolvedAt: issuedAt + 1,
      value: issuedAt % 2 === 0 ? 1 : -1,
    }))
    // In issue order the values alternate: the bound is T = 4, the window count 4.
    expect(effectiveResolutions({ resolutions })).toEqual({
      observations: 4,
      nonOverlapping: 4,
      autocorrelationAdjusted: 4,
      effective: 4,
    })
    const constant = resolutions.map(resolution => ({ ...resolution, value: 0 }))
    expect(effectiveResolutions({ resolutions: constant }).effective).toBe(4)
  })
})
