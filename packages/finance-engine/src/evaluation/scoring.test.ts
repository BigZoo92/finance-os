import { describe, expect, it } from 'bun:test'
import { RETURN_QUANTILE_LEVELS } from '../forecast/market/types'
import { normalQuantile } from './normal'
import { createPrng } from './prng'
import {
  brierScore,
  crpsFromEnsemble,
  crpsFromQuantiles,
  crpsGaussian,
  logScore,
  pinballLoss,
  qlikeLoss,
  skillScore,
  type BinaryOutcome,
} from './scoring'

const midpointLevels = (count: number) =>
  Array.from({ length: count }, (_, index) => (index + 0.5) / count)

const average = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0) / values.length

describe('known values', () => {
  it('Brier score', () => {
    expect(brierScore(0.7, 1)).toBeCloseTo(0.09, 15)
    expect(brierScore(0.7, 0)).toBeCloseTo(0.49, 15)
    expect(brierScore(0.5, 1)).toBe(0.25)
    expect(brierScore(0, 0)).toBe(0)
    expect(brierScore(1, 0)).toBe(1)
    const forecasts = [0.9, 0.2, 0.6]
    const outcomes: BinaryOutcome[] = [1, 0, 0]
    const scores = forecasts.map((forecast, index) => brierScore(forecast, outcomes[index] ?? 0))
    expect(average(scores)).toBeCloseTo((0.01 + 0.04 + 0.36) / 3, 15)
  })

  it('logarithmic score, with clipping', () => {
    expect(logScore(0.5, 1)).toBeCloseTo(Math.LN2, 15)
    expect(logScore(0.8, 0)).toBeCloseTo(-Math.log(0.2), 14)
    expect(logScore(0, 1)).toBeCloseTo(-Math.log(1e-6), 12)
    expect(logScore(1, 0)).toBeCloseTo(-Math.log(1e-6), 9)
    expect(logScore(0, 1, { epsilon: 0.01 })).toBeCloseTo(-Math.log(0.01), 14)
    expect(() => logScore(0.5, 1, { epsilon: 0 })).toThrow(RangeError)
  })

  it('pinball loss', () => {
    expect(pinballLoss({ quantile: 1, level: 0.9, outcome: 3 })).toBeCloseTo(1.8, 15)
    expect(pinballLoss({ quantile: 1, level: 0.9, outcome: 0 })).toBeCloseTo(0.1, 15)
    expect(pinballLoss({ quantile: 1, level: 0.9, outcome: 1 })).toBe(0)
  })

  it('CRPS of a degenerate forecast equals the absolute error', () => {
    const levels = midpointLevels(4)
    const pointMass = levels.map(() => 2)
    expect(crpsFromQuantiles({ levels, quantiles: pointMass, outcome: 5 })).toBeCloseTo(3, 14)
    expect(crpsFromQuantiles({ levels, quantiles: pointMass, outcome: -1 })).toBeCloseTo(3, 14)
    expect(crpsFromEnsemble({ members: [2, 2, 2], outcome: 5 })).toBe(3)
    expect(crpsGaussian({ mean: 2, standardDeviation: 0, outcome: -1 })).toBe(3)
  })

  it('CRPS of a small ensemble, plain and fair', () => {
    // Empirical CDF of {0, 1} against y = 0.5: ∫(F − 1{x ≥ 0.5})² dx = 0.25.
    expect(crpsFromEnsemble({ members: [1, 0], outcome: 0.5 })).toBe(0.25)
    expect(crpsFromEnsemble({ members: [1, 0], outcome: 0.5, fair: true })).toBe(0)
    expect(() => crpsFromEnsemble({ members: [1], outcome: 0, fair: true })).toThrow(RangeError)
  })

  it('closed-form Gaussian CRPS', () => {
    // (√2 − 1)/√π for the standard normal at its mean; second value from CPython.
    expect(crpsGaussian({ mean: 0, standardDeviation: 1, outcome: 0 })).toBeCloseTo(
      (Math.SQRT2 - 1) / Math.sqrt(Math.PI),
      15
    )
    expect(crpsGaussian({ mean: 0.5, standardDeviation: 2, outcome: 1.7 })).toBeCloseTo(
      0.746_311_761_871_509_2,
      14
    )
  })

  it('quantile and ensemble CRPS converge to the closed form', () => {
    const levels = midpointLevels(999)
    const quantiles = levels.map(level => normalQuantile(level))
    for (const outcome of [-2, 0.3, 1.5]) {
      const exact = crpsGaussian({ mean: 0, standardDeviation: 1, outcome })
      const approximation = crpsFromQuantiles({ levels, quantiles, outcome })
      expect(Math.abs(approximation / exact - 1)).toBeLessThan(1e-5)
    }
    const prng = createPrng(11)
    const members = Array.from({ length: 20_000 }, () => 1 + 2 * prng.normal())
    const exact = crpsGaussian({ mean: 1, standardDeviation: 2, outcome: 0.4 })
    const sampled = crpsFromEnsemble({ members, outcome: 0.4, fair: true })
    expect(Math.abs(sampled / exact - 1)).toBeLessThan(0.02)
  })

  it('QLIKE is zero at the realised variance and positive elsewhere', () => {
    expect(qlikeLoss({ forecastVariance: 2, realizedVariance: 2 })).toBe(0)
    expect(qlikeLoss({ forecastVariance: 1, realizedVariance: 2 })).toBeCloseTo(1 - Math.LN2, 15)
    expect(qlikeLoss({ forecastVariance: 4, realizedVariance: 2 })).toBeCloseTo(Math.LN2 - 0.5, 15)
    const grid = [1, 1.5, 1.9, 2.1, 2.5, 3].map(forecastVariance =>
      qlikeLoss({ forecastVariance, realizedVariance: 2 })
    )
    expect(grid.every(loss => loss > 0)).toBe(true)
  })

  it('skill score against a reference, undefined for a perfect reference', () => {
    expect(skillScore({ score: 0.15, referenceScore: 0.25 })).toBeCloseTo(0.4, 15)
    expect(skillScore({ score: 0.3, referenceScore: 0.25 })).toBeCloseTo(-0.2, 15)
    expect(skillScore({ score: 0.25, referenceScore: 0.25 })).toBe(0)
    expect(skillScore({ score: 0, referenceScore: 0 })).toBeNull()
    expect(skillScore({ score: 0.1, referenceScore: 0 })).toBeNull()
  })

  it('rejects invalid inputs', () => {
    // Untyped data (JSON, SQL rows) can carry any number at runtime.
    const untrustedOutcome = (value: number) => value as BinaryOutcome
    expect(() => brierScore(1.2, 1)).toThrow(RangeError)
    expect(() => brierScore(0.5, untrustedOutcome(2))).toThrow(RangeError)
    expect(() => pinballLoss({ quantile: 0, level: 1, outcome: 0 })).toThrow(RangeError)
    expect(() => qlikeLoss({ forecastVariance: 1, realizedVariance: 0 })).toThrow(RangeError)
    expect(() => qlikeLoss({ forecastVariance: -1, realizedVariance: 1 })).toThrow(RangeError)
    expect(() => crpsFromQuantiles({ levels: [0.5], quantiles: [1, 2], outcome: 0 })).toThrow(
      RangeError
    )
    expect(() => crpsFromEnsemble({ members: [], outcome: 0 })).toThrow(RangeError)
    expect(() => skillScore({ score: -0.1, referenceScore: 1 })).toThrow(RangeError)
  })
})

describe('CRPS from unequally spaced quantile levels (audit regression)', () => {
  // The 7 levels of the household-flow forecasts (forecast/household-flows.ts).
  const householdLevels = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95]

  /** Expected score of a calibrated N(0, 1) quantile forecast, by quadrature over y. */
  const expectedRatio = (levels: readonly number[], weighting: 'equal' | 'spacing') => {
    const quantiles = levels.map(level => normalQuantile(level))
    let score = 0
    let exact = 0
    const points = 4000
    for (let index = 0; index < points; index += 1) {
      const outcome = normalQuantile((index + 0.5) / points)
      score += crpsFromQuantiles({ levels, quantiles, outcome, weighting })
      exact += crpsGaussian({ mean: 0, standardDeviation: 1, outcome })
    }
    return score / exact
  }

  it('equal weights understate the CRPS on the repository level sets; spacing weights do not', () => {
    const marketLevels = [...RETURN_QUANTILE_LEVELS]
    expect(expectedRatio(marketLevels, 'equal')).toBeCloseTo(0.892, 2)
    expect(expectedRatio(householdLevels, 'equal')).toBeCloseTo(0.806, 2)
    expect(Math.abs(expectedRatio(marketLevels, 'spacing') - 1)).toBeLessThan(0.005)
    expect(Math.abs(expectedRatio(householdLevels, 'spacing') - 1)).toBeLessThan(0.02)
  })

  it('coincides with equal weights on midpoint levels and keeps the degenerate case', () => {
    const levels = midpointLevels(9)
    const quantiles = levels.map(level => normalQuantile(level))
    for (const outcome of [-2, 0.1, 1.3]) {
      expect(crpsFromQuantiles({ levels, quantiles, outcome, weighting: 'spacing' })).toBeCloseTo(
        crpsFromQuantiles({ levels, quantiles, outcome }),
        14
      )
    }
    const pointMass = RETURN_QUANTILE_LEVELS.map(() => 2)
    expect(
      crpsFromQuantiles({
        levels: [...RETURN_QUANTILE_LEVELS],
        quantiles: pointMass,
        outcome: 5,
        weighting: 'spacing',
      })
    ).toBeCloseTo(3, 13)
    expect(() =>
      crpsFromQuantiles({ levels: [0.5, 0.4], quantiles: [0, 1], outcome: 0, weighting: 'spacing' })
    ).toThrow(RangeError)
  })
})

describe('propriety by simulation: the true distribution has the lowest mean score', () => {
  it('Brier and log scores for a 30 % event', () => {
    const prng = createPrng(101)
    const outcomes = Array.from({ length: 20_000 }, (): BinaryOutcome =>
      prng.uniform() < 0.3 ? 1 : 0
    )
    const meanScore = (score: (p: number, o: BinaryOutcome) => number, probability: number) =>
      average(outcomes.map(outcome => score(probability, outcome)))
    for (const score of [brierScore, (p: number, o: BinaryOutcome) => logScore(p, o)]) {
      const truth = meanScore(score, 0.3)
      for (const misreport of [0.2, 0.25, 0.35, 0.4]) {
        expect(truth).toBeLessThan(meanScore(score, misreport))
      }
    }
  })

  it('pinball loss for the 90 % quantile of N(0, 1)', () => {
    const prng = createPrng(102)
    const outcomes = Array.from({ length: 20_000 }, () => prng.normal())
    const trueQuantile = normalQuantile(0.9)
    const meanLoss = (quantile: number) =>
      average(outcomes.map(outcome => pinballLoss({ quantile, level: 0.9, outcome })))
    expect(meanLoss(trueQuantile)).toBeLessThan(meanLoss(trueQuantile - 0.4))
    expect(meanLoss(trueQuantile)).toBeLessThan(meanLoss(trueQuantile + 0.4))
  })

  it('ensemble and quantile CRPS against shifted, too wide and too narrow forecasts', () => {
    const prng = createPrng(103)
    const levels = midpointLevels(19)
    const standardQuantiles = levels.map(level => normalQuantile(level))
    const candidates = [
      { name: 'truth', mean: 0, scale: 1 },
      { name: 'shifted', mean: 0.5, scale: 1 },
      { name: 'wide', mean: 0, scale: 2 },
      { name: 'narrow', mean: 0, scale: 0.5 },
    ]
    const ensembleTotals = candidates.map(() => 0)
    const quantileTotals = candidates.map(() => 0)
    for (let round = 0; round < 2000; round += 1) {
      const outcome = prng.normal()
      for (const [index, { mean, scale }] of candidates.entries()) {
        const members = Array.from({ length: 100 }, () => mean + scale * prng.normal())
        const quantiles = standardQuantiles.map(quantile => mean + scale * quantile)
        ensembleTotals[index] =
          (ensembleTotals[index] ?? 0) + crpsFromEnsemble({ members, outcome })
        quantileTotals[index] =
          (quantileTotals[index] ?? 0) + crpsFromQuantiles({ levels, quantiles, outcome })
      }
    }
    for (const totals of [ensembleTotals, quantileTotals]) {
      const [truth = 0, ...others] = totals
      for (const other of others) {
        expect(truth).toBeLessThan(other - 0.02 * 2000)
      }
    }
  })

  it('QLIKE is minimised at the true variance despite a noisy squared-return proxy', () => {
    // Patton (2011): a conditionally unbiased proxy (E[r²] = σ²) keeps the ranking.
    const prng = createPrng(104)
    const trueVariance = 2
    const proxies = Array.from({ length: 20_000 }, () => trueVariance * prng.normal() ** 2)
    const meanLoss = (forecastVariance: number) =>
      average(proxies.map(realizedVariance => qlikeLoss({ forecastVariance, realizedVariance })))
    const atTruth = meanLoss(trueVariance)
    for (const misreport of [1.5, 1.8, 2.3, 2.6]) {
      expect(atTruth).toBeLessThan(meanLoss(misreport))
    }
  })
})
