import { describe, expect, it } from 'bun:test'
import { normalQuantile } from '../evaluation/normal'
import { createPrng } from '../evaluation/prng'
import { RETURN_QUANTILE_LEVELS } from '../forecast/market/types'
import { crpsLossBound, crpsOfDistribution } from './forecast-walk-forward'

const gaussian = (mean: number, sd: number) => ({
  levels: [...RETURN_QUANTILE_LEVELS],
  quantiles: RETURN_QUANTILE_LEVELS.map(level => mean + sd * normalQuantile(level)),
})

describe('crpsLossBound', () => {
  it('bounds the CRPS loss against the reference for every outcome, and is attained', () => {
    const prng = createPrng(2026)
    for (let trial = 0; trial < 60; trial += 1) {
      const reference = gaussian(0.002 * prng.normal(), 0.02 + 0.08 * prng.uniform())
      const model = gaussian(0.01 * prng.normal(), 0.02 + 0.08 * prng.uniform())
      const bound = crpsLossBound(model, reference)
      let worst = Number.NEGATIVE_INFINITY
      const outcomes = [
        ...Array.from({ length: 400 }, () => 0.4 * prng.normal()),
        ...model.quantiles,
        ...reference.quantiles,
        -0.99,
        5,
      ]
      for (const outcome of outcomes) {
        const loss = crpsOfDistribution(model, outcome) - crpsOfDistribution(reference, outcome)
        expect(loss).toBeLessThanOrEqual(bound + 1e-12)
        worst = Math.max(worst, loss)
      }
      expect(bound).toBeGreaterThanOrEqual(0)
      // The supremum sits at a kink of the scoring grid; sampled outcomes come close to it.
      expect(worst).toBeGreaterThan(bound * 0.9 - 1e-9)
    }
  })

  it('is zero for identical forecasts and grows with their difference', () => {
    const reference = gaussian(0, 0.05)
    expect(crpsLossBound(reference, reference)).toBe(0)
    const near = crpsLossBound(gaussian(0, 0.045), reference)
    const far = crpsLossBound(gaussian(0, 0.03), reference)
    expect(near).toBeGreaterThan(0)
    expect(far).toBeGreaterThan(near)
  })
})
