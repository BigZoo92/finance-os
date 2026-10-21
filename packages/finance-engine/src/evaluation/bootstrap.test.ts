import { describe, expect, it } from 'bun:test'
import {
  bootstrapPercentileInterval,
  stationaryBootstrap,
  stationaryBootstrapIndexes,
} from './bootstrap'
import { createPrng } from './prng'

const mean = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0) / values.length

describe('stationaryBootstrap', () => {
  const length = 50
  const series = Array.from({ length }, (_, index) => index)

  it('is deterministic per seed and draws values from the series', () => {
    const options = { seed: 601, replications: 20, meanBlockLength: 5 }
    const samples = stationaryBootstrap(series, options)
    expect(samples).toEqual(stationaryBootstrap(series, options))
    expect(samples).not.toEqual(stationaryBootstrap(series, { ...options, seed: 602 }))
    expect(samples).toHaveLength(20)
    for (const sample of samples) {
      expect(sample).toHaveLength(length)
      expect(sample.every(value => Number.isInteger(value) && value >= 0 && value < length)).toBe(
        true
      )
    }
  })

  it('draws circular blocks with geometric lengths of the requested mean', () => {
    // On 0 … n−1 a block continues exactly when the next value is the circular
    // successor; a restart lands on the successor by chance with probability 1/n.
    const samples = stationaryBootstrap(series, {
      seed: 603,
      replications: 400,
      meanBlockLength: 8,
    })
    let breaks = 0
    let steps = 0
    for (const sample of samples) {
      for (const [index, value] of sample.entries()) {
        if (index > 0) {
          steps += 1
          breaks += value === ((sample[index - 1] ?? 0) + 1) % length ? 0 : 1
        }
      }
    }
    expect(breaks / steps).toBeCloseTo((1 / 8) * (1 - 1 / length), 2)
  })

  it('reduces to a circular shift when blocks never restart', () => {
    const [shifted = []] = stationaryBootstrap(series, {
      seed: 604,
      replications: 1,
      meanBlockLength: 1e15,
    })
    const start = shifted[0] ?? 0
    expect(shifted).toEqual(series.map(index => (start + index) % length))
  })

  it('yields the same resamples as time indexes, lazily', () => {
    const options = { seed: 610, replications: 5, meanBlockLength: 4 }
    const values = series.map(index => index * 10)
    const viaIndexes = [...stationaryBootstrapIndexes(length, options)].map(indexes =>
      indexes.map(index => values[index] ?? Number.NaN)
    )
    expect(viaIndexes).toEqual(stationaryBootstrap(values, options))
    // Validation happens on the call, before any iteration.
    expect(() => stationaryBootstrapIndexes(0, options)).toThrow(RangeError)
    expect(() => stationaryBootstrapIndexes(5, { ...options, replications: 0 })).toThrow(RangeError)
  })

  it('rejects invalid inputs', () => {
    const options = { seed: 1, replications: 10, meanBlockLength: 2 }
    expect(() => stationaryBootstrap([], options)).toThrow(RangeError)
    expect(() => stationaryBootstrap([1, Number.NaN], options)).toThrow(RangeError)
    expect(() => stationaryBootstrap(series, { ...options, replications: 0 })).toThrow(RangeError)
    expect(() => stationaryBootstrap(series, { ...options, meanBlockLength: 0.5 })).toThrow(
      RangeError
    )
  })
})

describe('bootstrapPercentileInterval', () => {
  it('matches the normal-theory interval for the mean of i.i.d. data', () => {
    const prng = createPrng(605)
    const data = Array.from({ length: 400 }, () => prng.normal())
    const sampleMean = mean(data)
    const standardDeviation = Math.sqrt(
      data.reduce((total, value) => total + (value - sampleMean) ** 2, 0) / (data.length - 1)
    )
    const halfWidth = (1.959_964 * standardDeviation) / Math.sqrt(data.length)
    const interval = bootstrapPercentileInterval({
      series: data,
      statistic: mean,
      seed: 606,
      replications: 2000,
      meanBlockLength: 1,
    })
    expect(interval.estimate).toBe(sampleMean)
    expect(interval.lower).toBeLessThan(sampleMean)
    expect(interval.upper).toBeGreaterThan(sampleMean)
    expect(Math.abs((interval.upper - interval.lower) / (2 * halfWidth) - 1)).toBeLessThan(0.1)
    expect(Math.abs((interval.lower + interval.upper) / 2 - sampleMean)).toBeLessThan(
      0.2 * halfWidth
    )
  })

  it('uses the resamples of stationaryBootstrap for the same seed', () => {
    const data = [3, 1, 4, 1, 5, 9, 2, 6]
    const replicates = stationaryBootstrap(data, { seed: 607, replications: 9, meanBlockLength: 2 })
      .map(mean)
      .sort((left, right) => left - right)
    const interval = bootstrapPercentileInterval({
      series: data,
      statistic: mean,
      seed: 607,
      replications: 9,
      meanBlockLength: 2,
      confidence: 0.5,
    })
    // Nine replicates: the 25 % and 75 % type-7 quantiles are order statistics 3 and 7.
    expect(interval.lower).toBe(replicates[2] ?? Number.NaN)
    expect(interval.upper).toBe(replicates[6] ?? Number.NaN)
  })

  it('widens for autocorrelated data when blocks preserve the dependence', () => {
    // AR(1) with φ = 0.6: the long-run variance of the mean is (1 + φ)/(1 − φ) = 4
    // times the i.i.d. one, so an honest interval is about twice as wide.
    const prng = createPrng(608)
    const data: number[] = []
    let state = 0
    for (let index = 0; index < 1000; index += 1) {
      state = 0.6 * state + prng.normal()
      data.push(state)
    }
    const width = (meanBlockLength: number) => {
      const { lower, upper } = bootstrapPercentileInterval({
        series: data,
        statistic: mean,
        seed: 609,
        replications: 1000,
        meanBlockLength,
      })
      return upper - lower
    }
    const ratio = width(20) / width(1)
    expect(ratio).toBeGreaterThan(1.5)
    expect(ratio).toBeLessThan(2.5)
  })

  it('rejects a statistic that is not finite', () => {
    expect(() =>
      bootstrapPercentileInterval({
        series: [1, 2, 3],
        statistic: () => Number.NaN,
        seed: 1,
        meanBlockLength: 1,
      })
    ).toThrow(RangeError)
  })
})
