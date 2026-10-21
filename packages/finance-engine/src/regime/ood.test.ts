import { describe, expect, it } from 'bun:test'
import { createPrng } from '../evaluation/prng'
import { choleskyDecomposition, ledoitWolfCovariance, mahalanobisOutOfDistribution } from './ood'

describe('Ledoit–Wolf shrinkage covariance', () => {
  it('matches a hand-computed example', () => {
    // Rows (0,0) (2,1) (4,5) (6,6) (8,8): mean (4, 4), centred rows
    // (−4,−4) (−2,−3) (0,1) (2,2) (4,4).
    //   S   = [[40, 42], [42, 46]] / 5 = [[8, 8.4], [8.4, 9.2]]
    //   m   = (8 + 9.2) / 2 = 8.6
    //   d²  = ((8 − 8.6)² + (9.2 − 8.6)² + 2·8.4²) / 2 = 70.92
    //   ‖x_k x_kᵀ − S‖²_F = 225.76, 27.56, 272.36, 81.76, 225.76 (sum 833.2)
    //   b̄²  = 833.2 / 2 / 5² = 16.664 ≤ d², so b² = 16.664
    //   δ   = 16.664 / 70.92 = 2083/8865
    //   Σ*  = δ·8.6·I + (1 − δ)·S
    //       = [[120283, 94948], [94948, 133847]] / 14775
    const estimate = ledoitWolfCovariance([
      [0, 0],
      [2, 1],
      [4, 5],
      [6, 6],
      [8, 8],
    ])
    expect(estimate.mean).toEqual([4, 4])
    expect(estimate.sample[0]?.[0]).toBeCloseTo(8, 13)
    expect(estimate.sample[0]?.[1]).toBeCloseTo(8.4, 13)
    expect(estimate.sample[1]?.[1]).toBeCloseTo(9.2, 13)
    expect(estimate.target).toBeCloseTo(8.6, 13)
    expect(estimate.shrinkage).toBeCloseTo(2083 / 8865, 13)
    expect(estimate.covariance[0]?.[0]).toBeCloseTo(120_283 / 14_775, 12)
    expect(estimate.covariance[0]?.[1]).toBeCloseTo(94_948 / 14_775, 12)
    expect(estimate.covariance[1]?.[0]).toBeCloseTo(94_948 / 14_775, 12)
    expect(estimate.covariance[1]?.[1]).toBeCloseTo(133_847 / 14_775, 12)
  })

  it('shrinks fully to m·I when b̄² exceeds d² (hand-computed)', () => {
    // Centred rows (−2,−1) (0,−2) (−1,1) (3,2): S = [[3.5, 1.75], [1.75, 2.5]], m = 3,
    // d² = 53/16, b̄² = 231/64 > d², so δ = 1 and Σ* = 3·I.
    const estimate = ledoitWolfCovariance([
      [1, 2],
      [3, 1],
      [2, 4],
      [6, 5],
    ])
    expect(estimate.shrinkage).toBe(1)
    expect(estimate.covariance).toEqual([
      [3, 0],
      [0, 3],
    ])
  })

  it('shrinks less as observations accumulate and stays positive definite when p > n', () => {
    const prng = createPrng(5)
    const draw = (n: number, p: number) =>
      Array.from({ length: n }, () => {
        const common = prng.normal()
        return Array.from({ length: p }, () => 0.7 * common + 0.7 * prng.normal())
      })
    const small = ledoitWolfCovariance(draw(30, 10))
    const large = ledoitWolfCovariance(draw(3000, 10))
    expect(small.shrinkage).toBeGreaterThan(large.shrinkage)
    expect(large.shrinkage).toBeLessThan(0.05)
    const wide = ledoitWolfCovariance(draw(8, 20))
    expect(wide.shrinkage).toBeGreaterThan(0)
    expect(choleskyDecomposition(wide.covariance)).not.toBeNull()
    expect(choleskyDecomposition(wide.sample)).toBeNull()
  })

  it('rejects malformed input', () => {
    expect(() => ledoitWolfCovariance([[1, 2]])).toThrow(RangeError)
    expect(() => ledoitWolfCovariance([[1, 2], [3]])).toThrow(RangeError)
    expect(() =>
      ledoitWolfCovariance([
        [1, Number.NaN],
        [3, 4],
      ])
    ).toThrow(RangeError)
  })
})

describe('Cholesky decomposition', () => {
  it('factorises a known matrix and refuses an indefinite one', () => {
    // [[4, 2], [2, 3]] = L Lᵀ with L = [[2, 0], [1, √2]].
    const lower = choleskyDecomposition([
      [4, 2],
      [2, 3],
    ])
    expect(lower?.[0]).toEqual([2, 0])
    expect(lower?.[1]?.[0]).toBe(1)
    expect(lower?.[1]?.[1]).toBeCloseTo(Math.SQRT2, 15)
    expect(
      choleskyDecomposition([
        [1, 2],
        [2, 1],
      ])
    ).toBeNull()
  })
})

describe('Mahalanobis out-of-distribution score', () => {
  const prng = createPrng(9)
  // Correlated history: x2 follows x1, x3 is independent with another scale.
  const history = Array.from({ length: 2000 }, () => {
    const a = prng.normal()
    return [a, 0.9 * a + 0.3 * prng.normal(), 50 + 10 * prng.normal()]
  })

  it('flags an injected extreme day and not a typical one', () => {
    const typical = mahalanobisOutOfDistribution(history, [0.1, 0.05, 52])
    expect(typical.isOutOfDistribution).toBe(false)
    expect(typical.percentile).toBeLessThan(0.5)
    const extreme = mahalanobisOutOfDistribution(history, [6, 5.5, 110])
    expect(extreme.isOutOfDistribution).toBe(true)
    expect(extreme.percentile).toBe(1)
    expect(extreme.distance).toBeGreaterThan(50)
  })

  it('sees a break of correlation that no single feature shows', () => {
    // Each coordinate is within ±1.5σ, but x2 = −x1 contradicts their joint law.
    const broken = mahalanobisOutOfDistribution(history, [1.5, -1.4, 50])
    expect(broken.isOutOfDistribution).toBe(true)
  })

  it('agrees with the exact distance when shrinkage vanishes', () => {
    // One feature: Σ* = S, so the distance is ((x − mean) / sd)².
    const values = history.map(values => [values[2] as number])
    let mean = 0
    for (const [value] of values) mean += (value as number) / values.length
    let variance = 0
    for (const [value] of values) variance += ((value as number) - mean) ** 2 / values.length
    const score = mahalanobisOutOfDistribution(values, [80])
    expect(score.shrinkage).toBe(0)
    expect(score.distance).toBeCloseTo((80 - mean) ** 2 / variance, 9)
  })

  it('uses the configured percentile threshold and drops constant features', () => {
    const flat = history.map(values => [...values, 7])
    const score = mahalanobisOutOfDistribution(flat, [1.2, 1.1, 60, 7], {
      thresholdPercentile: 0.5,
    })
    expect(score.dimension).toBe(3)
    expect(score.percentile).toBeGreaterThan(0.5)
    expect(score.isOutOfDistribution).toBe(true)
    expect(() => mahalanobisOutOfDistribution(history, [0, 0], {})).toThrow(RangeError)
    expect(() =>
      mahalanobisOutOfDistribution(history, [0, 0, 0], { thresholdPercentile: 1 })
    ).toThrow(RangeError)
  })
})
