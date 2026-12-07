import { describe, expect, it } from 'bun:test'
import { normalQuantile } from '../../evaluation/normal'
import { quantileAt } from '../../forecast/market/distribution'
import { RETURN_QUANTILE_LEVELS } from '../../forecast/market/types'
import {
  correlationCholesky,
  generateScenarios,
  type MarginalQuantiles,
} from './scenario-generator'

const lognormal = (mu: number, sigma: number): MarginalQuantiles => ({
  levels: [...RETURN_QUANTILE_LEVELS],
  quantiles: RETURN_QUANTILE_LEVELS.map(p => Math.exp(mu + sigma * normalQuantile(p)) - 1),
})

/** A skewed marginal (crypto-like) defined directly on the quantile grid. */
const skewed: MarginalQuantiles = {
  levels: [...RETURN_QUANTILE_LEVELS],
  quantiles: RETURN_QUANTILE_LEVELS.map(
    p => 0.9 * (Math.exp(0.6 * normalQuantile(p)) - 1) + 0.05 * p
  ),
}

const column = (
  returns: Float64Array,
  horizons: number,
  instruments: number,
  h: number,
  i: number
) => {
  const count = returns.length / (horizons * instruments)
  return Float64Array.from(
    { length: count },
    (_, s) => returns[(s * horizons + h) * instruments + i] as number
  )
}

const ranks = (values: Float64Array) => {
  const order = Array.from(values.keys()).sort(
    (a, b) => (values[a] as number) - (values[b] as number)
  )
  const result = new Float64Array(values.length)
  order.forEach((index, rank) => {
    result[index] = rank
  })
  return result
}

const pearson = (x: Float64Array, y: Float64Array) => {
  const n = x.length
  let mx = 0
  let my = 0
  for (let k = 0; k < n; k += 1) {
    mx += (x[k] as number) / n
    my += (y[k] as number) / n
  }
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let k = 0; k < n; k += 1) {
    const dx = (x[k] as number) - mx
    const dy = (y[k] as number) - my
    sxy += dx * dy
    sxx += dx * dx
    syy += dy * dy
  }
  return sxy / Math.sqrt(sxx * syy)
}

const spearman = (x: Float64Array, y: Float64Array) => pearson(ranks(x), ranks(y))

describe('scenario generator (Gaussian copula)', () => {
  const marginals = [
    [lognormal(0.02, 0.1), lognormal(0.06, 0.18)],
    [lognormal(0.01, 0.04), lognormal(0.03, 0.07)],
    [skewed, skewed],
  ]
  const correlation = [
    [1, 0.6, -0.4],
    [0.6, 1, 0],
    [-0.4, 0, 1],
  ]
  const scenarioCount = 20_000
  const generated = generateScenarios({ marginals, correlation, scenarioCount, seed: 42 })

  it('preserves every marginal (empirical CDF at its quantiles within Monte Carlo error)', () => {
    for (let i = 0; i < 3; i += 1) {
      for (let h = 0; h < 2; h += 1) {
        const draws = column(generated.returns, 2, 3, h, i)
        for (const p of [0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99]) {
          const threshold = quantileAt(
            (marginals[i] as MarginalQuantiles[])[h] as MarginalQuantiles,
            p
          )
          let below = 0
          for (const value of draws) if (value <= threshold) below += 1
          const tolerance = 4.5 * Math.sqrt((p * (1 - p)) / scenarioCount)
          expect(Math.abs(below / scenarioCount - p)).toBeLessThan(tolerance)
        }
      }
    }
  })

  it('recovers the copula correlation (Spearman ρ_S = 6/π · asin(ρ/2))', () => {
    const expected = (rho: number) => (6 / Math.PI) * Math.asin(rho / 2)
    for (let h = 0; h < 2; h += 1) {
      const a = column(generated.returns, 2, 3, h, 0)
      const b = column(generated.returns, 2, 3, h, 1)
      const c = column(generated.returns, 2, 3, h, 2)
      expect(Math.abs(spearman(a, b) - expected(0.6))).toBeLessThan(0.02)
      expect(Math.abs(spearman(a, c) - expected(-0.4))).toBeLessThan(0.02)
      expect(Math.abs(spearman(b, c))).toBeLessThan(0.03)
    }
  })

  it('uses the same copula draw at every horizon (identical scenario ranks)', () => {
    for (let i = 0; i < 3; i += 1) {
      const short = ranks(column(generated.returns, 2, 3, 0, i))
      const long = ranks(column(generated.returns, 2, 3, 1, i))
      expect(Buffer.from(short.buffer).equals(Buffer.from(long.buffer))).toBe(true)
    }
  })

  it('is deterministic for a seed and changes with it', () => {
    const again = generateScenarios({ marginals, correlation, scenarioCount: 500, seed: 42 })
    const same = generateScenarios({ marginals, correlation, scenarioCount: 500, seed: 42 })
    const other = generateScenarios({ marginals, correlation, scenarioCount: 500, seed: 43 })
    expect(Buffer.from(again.returns.buffer).equals(Buffer.from(same.returns.buffer))).toBe(true)
    expect(Buffer.from(again.returns.buffer).equals(Buffer.from(other.returns.buffer))).toBe(false)
    // A longer run extends the same stream: the first scenarios are unchanged.
    expect(
      Buffer.from(again.returns.buffer).equals(
        Buffer.from(generated.returns.buffer, 0, again.returns.byteLength)
      )
    ).toBe(true)
  })

  it('needs no repair for a positive-definite matrix', () => {
    expect(generated.appliedJitter).toBe(0)
    const { lower } = correlationCholesky(correlation)
    // L·Lᵀ reproduces the matrix.
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 3; c += 1) {
        let value = 0
        for (let k = 0; k < 3; k += 1)
          value += (lower[r * 3 + k] as number) * (lower[c * 3 + k] as number)
        expect(value).toBeCloseTo((correlation[r] as number[])[c] as number, 12)
      }
    }
  })

  it('repairs an indefinite correlation matrix with the smallest working jitter', () => {
    const indefinite = [
      [1, 0.9, 0.9],
      [0.9, 1, -0.9],
      [0.9, -0.9, 1],
    ]
    const { appliedJitter } = correlationCholesky(indefinite)
    expect(appliedJitter).toBeGreaterThan(0)
    expect(appliedJitter).toBeLessThanOrEqual(10)
    const repaired = generateScenarios({
      marginals,
      correlation: indefinite,
      scenarioCount: 200,
      seed: 1,
    })
    expect(repaired.appliedJitter).toBe(appliedJitter)
    for (const value of repaired.returns) expect(Number.isFinite(value)).toBe(true)
    // A merely semi-definite matrix (perfect correlation) gets the tiniest jitter.
    const perfect = correlationCholesky([
      [1, 1],
      [1, 1],
    ])
    expect(perfect.appliedJitter).toBeGreaterThan(0)
    expect(perfect.appliedJitter).toBeLessThan(1e-6)
  })

  it('rejects malformed inputs', () => {
    expect(() =>
      generateScenarios({ marginals, correlation: [[1]], scenarioCount: 10, seed: 1 })
    ).toThrow(RangeError)
    expect(() =>
      generateScenarios({
        marginals,
        correlation: [
          [1, 0.2, 0],
          [0.3, 1, 0],
          [0, 0, 1],
        ],
        scenarioCount: 10,
        seed: 1,
      })
    ).toThrow(RangeError)
    expect(() => generateScenarios({ marginals, correlation, scenarioCount: 0, seed: 1 })).toThrow(
      RangeError
    )
    expect(() =>
      generateScenarios({
        marginals: [[lognormal(0, 0.1)], []],
        correlation: [
          [1, 0],
          [0, 1],
        ],
        scenarioCount: 1,
        seed: 1,
      })
    ).toThrow(RangeError)
  })
})
