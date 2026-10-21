import { describe, expect, it } from 'bun:test'
import { normalQuantile } from '../../evaluation/normal'
import { createPrng } from '../../evaluation/prng'
import {
  averageQuantiles,
  cdfAt,
  distributionFromSamples,
  quantileAt,
  sampleFromDistribution,
} from './distribution'

const gaussianSamples = (mean: number, sd: number, count: number, seed: number) => {
  const prng = createPrng(seed)
  return Float64Array.from({ length: count }, () => mean + sd * prng.normal())
}

describe('return distributions', () => {
  it('summarises samples with exact moments and tail figures', () => {
    const distribution = distributionFromSamples(gaussianSamples(0.01, 0.05, 200_000, 7), 0.002)
    expect(distribution.mean).toBeCloseTo(0.01, 3)
    expect(distribution.stdev).toBeCloseTo(0.05, 3)
    expect(distribution.probPositive).toBeCloseTo(1 - 0.4207, 2)
    const q05 = distribution.quantiles[distribution.levels.indexOf(0.05)] as number
    expect(q05).toBeCloseTo(0.01 + 0.05 * normalQuantile(0.05), 3)
    // ES95 of N(μ, σ): μ − σ·φ(z)/0.05.
    expect(distribution.expectedShortfall95).toBeCloseTo(0.01 - 0.05 * 2.0627, 2)
    expect(distribution.meanExcess).toBeCloseTo(0.008, 3)
  })

  it('never returns a loss beyond −100 %', () => {
    const distribution = distributionFromSamples(gaussianSamples(-0.5, 0.8, 5000, 3), 0)
    expect(Math.min(...distribution.quantiles)).toBeGreaterThanOrEqual(-1)
    expect(quantileAt(distribution, 0.000_001)).toBeGreaterThanOrEqual(-1)
  })

  it('inverts the quantile function consistently', () => {
    const distribution = distributionFromSamples(gaussianSamples(0, 0.1, 50_000, 11), 0)
    for (const p of [0.03, 0.2, 0.5, 0.77, 0.96]) {
      expect(cdfAt(distribution, quantileAt(distribution, p))).toBeCloseTo(p, 6)
    }
  })

  it('averages quantiles: the mean is the weighted mean of the members', () => {
    const a = distributionFromSamples(gaussianSamples(0.0, 0.05, 50_000, 1), 0.001)
    const b = distributionFromSamples(gaussianSamples(0.04, 0.1, 50_000, 2), 0.001)
    const combined = averageQuantiles([
      { distribution: a, weight: 3 },
      { distribution: b, weight: 1 },
    ])
    expect(combined.mean).toBeCloseTo(0.75 * a.mean + 0.25 * b.mean, 3)
    const median = (d: typeof a) => d.quantiles[d.levels.indexOf(0.5)] as number
    expect(median(combined)).toBeCloseTo(0.75 * median(a) + 0.25 * median(b), 10)
    expect(combined.riskFree).toBeCloseTo(0.001, 12)
  })

  it('reproduces its own quantiles when sampled by inverse transform', () => {
    const distribution = distributionFromSamples(gaussianSamples(0.02, 0.07, 100_000, 5), 0)
    const prng = createPrng(9)
    const draws = sampleFromDistribution(
      distribution,
      Float64Array.from({ length: 100_000 }, () => prng.uniform())
    )
    const again = distributionFromSamples(draws, 0)
    expect(again.mean).toBeCloseTo(distribution.mean, 3)
    expect(again.stdev).toBeCloseTo(distribution.stdev, 3)
  })
})
