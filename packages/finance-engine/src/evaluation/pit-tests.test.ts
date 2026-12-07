import { describe, expect, it } from 'bun:test'
import { pitFromQuantiles } from './calibration'
import { normalCdf, normalQuantile } from './normal'
import { berkowitzTest, pitUniformityTest } from './pit-tests'
import { createPrng, type Prng } from './prng'

/** PITs of a calibrated h-step forecaster issued every period: Φ of overlapping sums / √h. */
const overlappingCalibratedPits = (prng: Prng, length: number, horizon: number) => {
  const shocks = Array.from({ length: length + horizon - 1 }, () => prng.normal())
  return Array.from({ length }, (_, start) => {
    let sum = 0
    for (let lag = 0; lag < horizon; lag += 1) {
      sum += shocks[start + lag] ?? 0
    }
    return normalCdf(sum / Math.sqrt(horizon))
  })
}

describe('pitUniformityTest', () => {
  it('computes the Kolmogorov–Smirnov distance from the order statistics', () => {
    // u = 0.1, 0.4, 0.8: max(1/3 − 0.1, 2/3 − 0.4, 1 − 0.8, …) = 2/3 − 0.4.
    const test = pitUniformityTest({
      pitValues: [0.8, 0.1, 0.4],
      seed: 1,
      replications: 19,
      meanBlockLength: 1,
    })
    expect(test.statistic).toBeCloseTo(2 / 3 - 0.4, 15)
    expect(test.pValue).toBeGreaterThan(0)
    expect(test.pValue).toBeLessThanOrEqual(1)
    // Same seed, same p-value.
    expect(
      pitUniformityTest({
        pitValues: [0.8, 0.1, 0.4],
        seed: 1,
        replications: 19,
        meanBlockLength: 1,
      })
    ).toEqual(test)
  })

  it('holds its level for independent calibrated PITs and rejects miscalibration', () => {
    const prng = createPrng(1001)
    let rejections = 0
    const datasets = 200
    for (let dataset = 0; dataset < datasets; dataset += 1) {
      const pitValues = Array.from({ length: 200 }, () => prng.uniform())
      const { pValue } = pitUniformityTest({
        pitValues,
        seed: dataset,
        replications: 199,
        meanBlockLength: 1,
      })
      rejections += pValue < 0.05 ? 1 : 0
    }
    // Binomial sd ≈ 1.5 points around 5 %.
    expect(rejections / datasets).toBeLessThan(0.09)
    expect(rejections / datasets).toBeGreaterThan(0.01)

    // Over-confident forecaster: N(0, 1) outcomes, N(0, 0.5²) forecasts.
    const narrow = Array.from({ length: 300 }, () => normalCdf(prng.normal() / 0.5))
    expect(
      pitUniformityTest({ pitValues: narrow, seed: 7, replications: 199, meanBlockLength: 1 })
        .pValue
    ).toBeLessThan(0.01)
  })

  it('needs blocks for overlapping horizons: the i.i.d. bootstrap rejects calibrated forecasts', () => {
    const prng = createPrng(1002)
    let iid = 0
    let blocks = 0
    const datasets = 120
    for (let dataset = 0; dataset < datasets; dataset += 1) {
      const pitValues = overlappingCalibratedPits(prng, 600, 3)
      const options = { pitValues, seed: dataset, replications: 99 }
      iid += pitUniformityTest({ ...options, meanBlockLength: 1 }).pValue < 0.05 ? 1 : 0
      blocks += pitUniformityTest({ ...options, meanBlockLength: 12 }).pValue < 0.05 ? 1 : 0
    }
    expect(iid / datasets).toBeGreaterThan(0.15)
    expect(blocks / datasets).toBeLessThan(0.1)
  })

  it('evaluates quantile-forecast PITs at the forecast levels', () => {
    // A calibrated forecaster with quartiles only: beyond the extreme levels the PIT is a
    // point mass (0.125 and 0.875), so the full-range distance is ≥ 0.125 by construction.
    const prng = createPrng(1003)
    const levels = [0.25, 0.5, 0.75]
    const quantiles = levels.map(level => normalQuantile(level))
    const pitValues = Array.from({ length: 2000 }, () =>
      pitFromQuantiles({ levels, quantiles, outcome: prng.normal() })
    )
    const options = { pitValues, seed: 3, replications: 99, meanBlockLength: 1 }
    const fullRange = pitUniformityTest(options)
    const atLevels = pitUniformityTest({ ...options, levels })
    expect(fullRange.statistic).toBeGreaterThanOrEqual(0.125)
    expect(fullRange.pValue).toBeLessThan(0.02)
    expect(atLevels.statistic).toBeLessThan(0.04)
    expect(atLevels.pValue).toBeGreaterThan(0.05)
  })

  it('rejects invalid inputs', () => {
    const options = { seed: 1, replications: 9, meanBlockLength: 1 }
    expect(() => pitUniformityTest({ ...options, pitValues: [] })).toThrow(RangeError)
    expect(() => pitUniformityTest({ ...options, pitValues: [1.2] })).toThrow(RangeError)
    expect(() => pitUniformityTest({ ...options, pitValues: [0.5], levels: [0.5, 0.4] })).toThrow(
      RangeError
    )
    expect(() => pitUniformityTest({ ...options, pitValues: [0.5], meanBlockLength: 0.5 })).toThrow(
      RangeError
    )
  })
})

describe('berkowitzTest', () => {
  it('matches the closed-form likelihood ratios on a small sample', () => {
    const pitValues = [0.3, 0.8, 0.55, 0.1, 0.65, 0.9, 0.4]
    const z = pitValues.map(value => normalQuantile(value))
    const previous = z.slice(0, -1)
    const current = z.slice(1)
    const n = current.length
    const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / n
    const meanX = mean(previous)
    const meanY = mean(current)
    let sxx = 0
    let sxy = 0
    let syy = 0
    for (const [index, value] of current.entries()) {
      const dx = (previous[index] ?? 0) - meanX
      sxx += dx * dx
      sxy += dx * (value - meanY)
      syy += (value - meanY) ** 2
    }
    const rho = sxy / sxx
    const intercept = meanY - rho * meanX
    const residuals = current.map(
      (value, index) => value - intercept - rho * (previous[index] ?? 0)
    )
    const sigma2 = residuals.reduce((total, value) => total + value * value, 0) / n
    // ℓ = Σ log φ_σ(residual): unrestricted vs (c, ρ, σ²) = (0, 0, 1) vs ρ = 0.
    const logLikelihood = (values: number[], variance: number) =>
      values.reduce(
        (total, value) =>
          total - 0.5 * Math.log(2 * Math.PI * variance) - (value * value) / (2 * variance),
        0
      )
    const unrestricted = logLikelihood(residuals, sigma2)
    const restricted = logLikelihood(current, 1)
    const independent = logLikelihood(
      current.map(value => value - meanY),
      syy / n
    )

    const test = berkowitzTest({ pitValues })
    expect(test?.observations).toBe(7)
    expect(test?.autocorrelation).toBeCloseTo(rho, 13)
    expect(test?.intercept).toBeCloseTo(intercept, 13)
    expect(test?.innovationVariance).toBeCloseTo(sigma2, 13)
    expect(test?.statistic).toBeCloseTo(2 * (unrestricted - restricted), 12)
    expect(test?.independenceStatistic).toBeCloseTo(2 * (unrestricted - independent), 12)
  })

  it('holds its level for calibrated PITs and detects bias, dispersion and dependence', () => {
    const prng = createPrng(1004)
    let rejections = 0
    for (let dataset = 0; dataset < 400; dataset += 1) {
      const pitValues = Array.from({ length: 250 }, () => normalCdf(prng.normal()))
      rejections += (berkowitzTest({ pitValues })?.pValue ?? 0) < 0.05 ? 1 : 0
    }
    expect(Math.abs(rejections / 400 - 0.05)).toBeLessThan(0.025)

    const biased = Array.from({ length: 250 }, () => normalCdf(0.4 + prng.normal()))
    expect(berkowitzTest({ pitValues: biased })?.pValue ?? 1).toBeLessThan(0.01)
    const overDispersed = Array.from({ length: 250 }, () => normalCdf(1.4 * prng.normal()))
    expect(berkowitzTest({ pitValues: overDispersed })?.pValue ?? 1).toBeLessThan(0.01)
    let state = 0
    const dependent = Array.from({ length: 250 }, () => {
      state = 0.5 * state + Math.sqrt(0.75) * prng.normal()
      return normalCdf(state)
    })
    const dependence = berkowitzTest({ pitValues: dependent })
    expect(dependence?.independencePValue ?? 1).toBeLessThan(0.001)
    expect(dependence?.autocorrelation ?? 0).toBeGreaterThan(0.35)
  })

  it('thins overlapping PITs to every h-th one', () => {
    const prng = createPrng(1005)
    let raw = 0
    let thinned = 0
    for (let dataset = 0; dataset < 200; dataset += 1) {
      const pitValues = overlappingCalibratedPits(prng, 500, 5)
      raw += (berkowitzTest({ pitValues })?.pValue ?? 0) < 0.05 ? 1 : 0
      thinned += (berkowitzTest({ pitValues, horizon: 5 })?.pValue ?? 0) < 0.05 ? 1 : 0
    }
    expect(raw / 200).toBeGreaterThan(0.9)
    expect(thinned / 200).toBeLessThan(0.1)
    expect(
      berkowitzTest({ pitValues: [0.2, 0.4, 0.6, 0.8, 0.5, 0.3, 0.7], horizon: 2 })?.observations
    ).toBe(4)
  })

  it('returns null below four PITs and rejects PITs of 0 or 1', () => {
    expect(berkowitzTest({ pitValues: [0.2, 0.7, 0.4] })).toBeNull()
    expect(berkowitzTest({ pitValues: [0.2, 0.7, 0.4, 0.6, 0.5], horizon: 2 })).toBeNull()
    expect(() => berkowitzTest({ pitValues: [0.2, 0, 0.5] })).toThrow(RangeError)
    expect(() => berkowitzTest({ pitValues: [0.2, 1, 0.5] })).toThrow(RangeError)
    expect(() => berkowitzTest({ pitValues: [0.2, 0.3, 0.5], horizon: 0 })).toThrow(RangeError)
  })
})
