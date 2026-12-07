import { describe, expect, it } from 'bun:test'
import {
  corpReliabilityDiagram,
  isotonicRegression,
  pitFromQuantiles,
  pitHistogram,
  probabilityBucketCalibration,
  wilsonInterval,
} from './calibration'
import { normalQuantile } from './normal'
import { createPrng } from './prng'
import { brierScore, type BinaryOutcome } from './scoring'

const expectAllClose = (actual: readonly number[], expected: readonly number[]) => {
  expect(actual.length).toBe(expected.length)
  for (const [index, value] of actual.entries()) {
    expect(value).toBeCloseTo(expected[index] ?? Number.NaN, 12)
  }
}

describe('pitFromQuantiles', () => {
  const levels = [0.1, 0.5, 0.9]
  const quantiles = [-1, 0, 2]

  it('returns the level at a knot and interpolates linearly between knots', () => {
    expect(pitFromQuantiles({ levels, quantiles, outcome: 0 })).toBe(0.5)
    expect(pitFromQuantiles({ levels, quantiles, outcome: 1 })).toBeCloseTo(0.7, 15)
    expect(pitFromQuantiles({ levels, quantiles, outcome: -0.5 })).toBeCloseTo(0.3, 15)
  })

  it('uses the midpoint of the uncovered mass outside the quantiles and on point masses', () => {
    expect(pitFromQuantiles({ levels, quantiles, outcome: -5 })).toBeCloseTo(0.05, 15)
    expect(pitFromQuantiles({ levels, quantiles, outcome: 5 })).toBeCloseTo(0.95, 15)
    expect(
      pitFromQuantiles({ levels: [0.25, 0.5, 0.75], quantiles: [0, 1, 1], outcome: 1 })
    ).toBeCloseTo(0.625, 15)
  })

  it('rejects crossing quantiles and invalid levels', () => {
    expect(() => pitFromQuantiles({ levels, quantiles: [0, -1, 2], outcome: 0 })).toThrow(
      RangeError
    )
    expect(() => pitFromQuantiles({ levels: [0.5, 0.5, 0.9], quantiles, outcome: 0 })).toThrow(
      RangeError
    )
    expect(() => pitFromQuantiles({ levels: [0, 0.5, 0.9], quantiles, outcome: 0 })).toThrow(
      RangeError
    )
  })

  it('gives a flat histogram for a calibrated forecaster and a U shape for an over-confident one', () => {
    const prng = createPrng(201)
    const forecastLevels = Array.from({ length: 19 }, (_, index) => (index + 1) / 20)
    const standardQuantiles = forecastLevels.map(level => normalQuantile(level))
    const narrowQuantiles = standardQuantiles.map(quantile => 0.5 * quantile)
    const calibrated: number[] = []
    const overconfident: number[] = []
    for (let round = 0; round < 5000; round += 1) {
      const outcome = prng.normal()
      calibrated.push(
        pitFromQuantiles({ levels: forecastLevels, quantiles: standardQuantiles, outcome })
      )
      overconfident.push(
        pitFromQuantiles({ levels: forecastLevels, quantiles: narrowQuantiles, outcome })
      )
    }
    for (const count of pitHistogram(calibrated)) {
      expect(Math.abs(count / 500 - 1)).toBeLessThan(0.2)
    }
    // Expected counts with a 0.5× too narrow spread: ≈ 1304 in each edge bin, ≈ 252 in [0.4, 0.5).
    const histogram = pitHistogram(overconfident)
    expect(histogram[0]).toBeGreaterThan(1000)
    expect(histogram[9]).toBeGreaterThan(1000)
    expect(histogram[4]).toBeLessThan(350)
  })

  it('bins PIT values with a closed last bin', () => {
    expect(pitHistogram([0, 0.05, 0.1, 0.55, 1], 10)).toEqual([2, 1, 0, 0, 0, 1, 0, 0, 0, 1])
    expect(() => pitHistogram([1.2])).toThrow(RangeError)
  })
})

describe('isotonicRegression (PAV)', () => {
  const ascending = [1, 2, 3, 4, 5]

  it('pools adjacent violators on hand-checked inputs', () => {
    expectAllClose(
      isotonicRegression({ x: ascending, y: [1, 3, 2, 4, 3.5] }),
      [1, 2.5, 2.5, 3.75, 3.75]
    )
    expectAllClose(isotonicRegression({ x: ascending, y: [1, 2, 3, 4, 5] }), [1, 2, 3, 4, 5])
    expectAllClose(isotonicRegression({ x: [1, 2, 3], y: [3, 2, 1] }), [2, 2, 2])
    // A late violator cascades back through earlier blocks.
    expectAllClose(isotonicRegression({ x: [1, 2, 3, 4], y: [1, 2, 3, 0] }), [
      1,
      5 / 3,
      5 / 3,
      5 / 3,
    ])
  })

  it('honours weights, ties in x and the input order', () => {
    expectAllClose(isotonicRegression({ x: [1, 2], y: [2, 0], weights: [3, 1] }), [1.5, 1.5])
    expectAllClose(isotonicRegression({ x: [1, 1, 2], y: [1, 0, 0] }), [1 / 3, 1 / 3, 1 / 3])
    expectAllClose(isotonicRegression({ x: [3, 1, 2], y: [0, 1, 0.5] }), [0.5, 0.5, 0.5])
    expectAllClose(isotonicRegression({ x: [2, 1, 3], y: [0.2, 0.9, 0.4] }), [0.5, 0.5, 0.5])
    expectAllClose(isotonicRegression({ x: [2, 1, 3], y: [0.2, 0.9, 0.95] }), [0.55, 0.55, 0.95])
  })

  it('matches the max–min formula of Barlow et al. on random sequences', () => {
    // m_i = max_{s ≤ i} min_{t ≥ i} mean(y_s … y_t) for distinct, sorted x.
    const prng = createPrng(202)
    for (let trial = 0; trial < 20; trial += 1) {
      const y = Array.from({ length: 25 }, () => Math.round(prng.normal() * 100) / 100)
      const x = y.map((_, index) => index)
      const reference = y.map((_, index) => {
        let best = Number.NEGATIVE_INFINITY
        for (let start = 0; start <= index; start += 1) {
          let smallest = Number.POSITIVE_INFINITY
          let total = 0
          for (let end = start; end < y.length; end += 1) {
            total += y[end] ?? 0
            if (end >= index) {
              smallest = Math.min(smallest, total / (end - start + 1))
            }
          }
          best = Math.max(best, smallest)
        }
        return best
      })
      expectAllClose(isotonicRegression({ x, y }), reference)
    }
  })

  it('rejects mismatched lengths and non-positive weights', () => {
    expect(() => isotonicRegression({ x: [1, 2], y: [1] })).toThrow(RangeError)
    expect(() => isotonicRegression({ x: [1, 2], y: [1, 2], weights: [1, 0] })).toThrow(RangeError)
  })
})

describe('corpReliabilityDiagram', () => {
  it('reproduces a hand-computed CORP decomposition', () => {
    const { points, decomposition } = corpReliabilityDiagram({
      forecasts: [0.1, 0.4, 0.4, 0.8],
      outcomes: [0, 1, 0, 1],
    })
    expect(points).toEqual([
      { forecast: 0.1, calibrated: 0, count: 1 },
      { forecast: 0.4, calibrated: 0.5, count: 2 },
      { forecast: 0.8, calibrated: 1, count: 1 },
    ])
    expect(decomposition.score).toBeCloseTo(0.1425, 14)
    expect(decomposition.miscalibration).toBeCloseTo(0.0175, 14)
    expect(decomposition.discrimination).toBeCloseTo(0.125, 14)
    expect(decomposition.uncertainty).toBeCloseTo(0.25, 14)
  })

  it('pools a reliability violation', () => {
    const { points, decomposition } = corpReliabilityDiagram({
      forecasts: [0.2, 0.6, 0.9],
      outcomes: [1, 0, 1],
    })
    expect(points.map(point => point.calibrated)).toEqual([0.5, 0.5, 1])
    expect(decomposition.score).toBeCloseTo(1.01 / 3, 14)
    expect(decomposition.miscalibration).toBeCloseTo(0.17, 14)
    expect(decomposition.discrimination).toBeCloseTo(2 / 9 - 1 / 6, 14)
    expect(decomposition.uncertainty).toBeCloseTo(2 / 9, 14)
  })

  it('satisfies Brier = MCB − DSC + UNC with MCB, DSC ≥ 0, and separates calibration from discrimination', () => {
    const prng = createPrng(203)
    const truth = Array.from({ length: 4000 }, () => prng.uniform())
    const outcomes = truth.map((probability): BinaryOutcome =>
      prng.uniform() < probability ? 1 : 0
    )
    const calibrated = truth.map(probability => Math.round(probability * 100) / 100)
    const overconfident = truth.map(probability =>
      Math.min(1, Math.max(0, Math.round((0.5 + 1.5 * (probability - 0.5)) * 100) / 100))
    )
    const results = [calibrated, overconfident].map(forecasts =>
      corpReliabilityDiagram({ forecasts, outcomes })
    )
    for (const [index, { decomposition }] of results.entries()) {
      const forecasts = index === 0 ? calibrated : overconfident
      const meanBrier =
        forecasts.reduce(
          (total, forecast, position) => total + brierScore(forecast, outcomes[position] ?? 0),
          0
        ) / forecasts.length
      const { score, miscalibration, discrimination, uncertainty } = decomposition
      expect(score).toBeCloseTo(meanBrier, 12)
      expect(miscalibration - discrimination + uncertainty).toBeCloseTo(score, 12)
      expect(miscalibration).toBeGreaterThanOrEqual(0)
      expect(discrimination).toBeGreaterThan(0)
    }
    const [calibratedResult, overconfidentResult] = results
    expect(calibratedResult?.decomposition.miscalibration).toBeLessThan(0.004)
    expect(overconfidentResult?.decomposition.miscalibration).toBeGreaterThan(0.006)
  })

  it('gives zero discrimination and miscalibration to the base-rate forecast', () => {
    const { points, decomposition } = corpReliabilityDiagram({
      forecasts: [0.5, 0.5, 0.5, 0.5],
      outcomes: [1, 0, 1, 0],
    })
    expect(points).toEqual([{ forecast: 0.5, calibrated: 0.5, count: 4 }])
    expect(decomposition).toEqual({
      score: 0.25,
      miscalibration: 0,
      discrimination: 0,
      uncertainty: 0.25,
    })
  })
})

describe('wilsonInterval', () => {
  it('matches Newcombe (1998), Stat. Med. 17(8), Wilson score intervals', () => {
    const cases: Array<[number, number, number, number]> = [
      [81, 263, 0.2553, 0.3662],
      [15, 148, 0.0624, 0.1605],
      [0, 20, 0, 0.1611],
      [1, 29, 0.0061, 0.1718],
    ]
    for (const [successes, trials, lower, upper] of cases) {
      const interval = wilsonInterval({ successes, trials })
      expect(interval.lower).toBeCloseTo(lower, 4)
      expect(interval.upper).toBeCloseTo(upper, 4)
    }
    expect(wilsonInterval({ successes: 0, trials: 20 }).lower).toBe(0)
  })

  it('rejects impossible counts', () => {
    expect(() => wilsonInterval({ successes: 5, trials: 4 })).toThrow(RangeError)
    expect(() => wilsonInterval({ successes: 1, trials: 0 })).toThrow(RangeError)
  })
})

describe('probabilityBucketCalibration ("if Finance-OS says 70 %")', () => {
  const simulate = (seed: number, inBucket: number) => {
    const prng = createPrng(seed)
    const forecasts: number[] = []
    const outcomes: BinaryOutcome[] = []
    for (let index = 0; index < inBucket; index += 1) {
      const forecast = 0.65 + 0.1 * prng.uniform()
      forecasts.push(forecast)
      outcomes.push(prng.uniform() < forecast ? 1 : 0)
    }
    for (let index = 0; index < 500; index += 1) {
      const forecast = prng.uniform() < 0.5 ? 0.2 : 0.9
      forecasts.push(forecast)
      outcomes.push(prng.uniform() < forecast ? 1 : 0)
    }
    return { forecasts, outcomes }
  }

  it('reports the realised frequency with a Wilson interval once measurable', () => {
    const bucket = probabilityBucketCalibration({
      ...simulate(204, 1000),
      lower: 0.65,
      upper: 0.75,
    })
    expect(bucket.count).toBe(1000)
    expect(bucket.measurable).toBe(true)
    expect(bucket.meanForecast).toBeCloseTo(0.7, 2)
    const frequency = bucket.realizedFrequency ?? Number.NaN
    expect(frequency).toBe(bucket.events / bucket.count)
    // Calibrated by construction: sd of the frequency ≈ √(0.21/1000) ≈ 0.0145.
    expect(Math.abs(frequency - 0.7)).toBeLessThan(0.05)
    const interval = bucket.interval ?? { lower: Number.NaN, upper: Number.NaN }
    expect(interval.lower).toBeLessThan(frequency)
    expect(interval.upper).toBeGreaterThan(frequency)
    // 95 % Wilson width at n = 1000 and p ≈ 0.7: 2·1.96·√(0.21/1000) ≈ 0.057.
    expect(interval.upper - interval.lower).toBeLessThan(0.06)
  })

  it('flags small buckets as not yet measurable, with a configurable minimum', () => {
    const data = simulate(205, 120)
    const strict = probabilityBucketCalibration({ ...data, lower: 0.65, upper: 0.75 })
    expect(strict.count).toBe(120)
    expect(strict.measurable).toBe(false)
    expect(strict.interval).not.toBeNull()
    const relaxed = probabilityBucketCalibration({
      ...data,
      lower: 0.65,
      upper: 0.75,
      minimumCount: 100,
    })
    expect(relaxed.measurable).toBe(true)
  })

  it('uses half-open buckets, closed at 1, and reports empty buckets as null', () => {
    const forecasts = [0.65, 0.75, 0.9, 1]
    const outcomes: BinaryOutcome[] = [1, 0, 1, 1]
    expect(
      probabilityBucketCalibration({ forecasts, outcomes, lower: 0.65, upper: 0.75 }).count
    ).toBe(1)
    expect(probabilityBucketCalibration({ forecasts, outcomes, lower: 0.9, upper: 1 }).count).toBe(
      2
    )
    expect(probabilityBucketCalibration({ forecasts, outcomes, lower: 0.3, upper: 0.4 })).toEqual({
      lower: 0.3,
      upper: 0.4,
      count: 0,
      events: 0,
      meanForecast: null,
      realizedFrequency: null,
      interval: null,
      measurable: false,
    })
  })
})
