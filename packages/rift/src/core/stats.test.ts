import { describe, expect, it } from 'bun:test'
import { createRng } from './rng'
import {
  benjaminiHochberg,
  betaPosterior,
  compareMeans,
  compareProportions,
  entropyBits,
  normalCdf,
  percentileRank,
  quantile,
  wilsonInterval,
} from './stats'

describe('wilsonInterval', () => {
  it('matches the published worked example (Wilson 1927, 8 successes in 10)', () => {
    // Reference values computed with R: prop.test(8, 10, correct = FALSE)$conf.int
    const interval = wilsonInterval(8, 10)
    expect(interval.low).toBeCloseTo(0.4902, 3)
    expect(interval.high).toBeCloseTo(0.9433, 3)
  })

  it('returns the full range without data', () => {
    expect(wilsonInterval(0, 0)).toEqual({ low: 0, high: 1 })
  })
})

describe('normalCdf', () => {
  it('matches standard table values', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6)
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 5)
    expect(normalCdf(-1)).toBeCloseTo(0.158655, 5)
  })
})

describe('quantile and percentileRank', () => {
  it('interpolates like R type 7', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5)
    expect(quantile([10, 20, 30, 40, 50], 0.25)).toBe(20)
  })

  it('uses mid-ranks for ties', () => {
    expect(percentileRank([1, 2, 2, 3], 2)).toBe(0.5)
  })
})

describe('benjaminiHochberg', () => {
  it('matches R p.adjust(method = "BH")', () => {
    // p.adjust(c(0.01, 0.04, 0.03, 0.005), "BH") = 0.02 0.04 0.04 0.02
    const adjusted = benjaminiHochberg([0.01, 0.04, 0.03, 0.005])
    expect(adjusted.map(value => Number(value.toFixed(4)))).toEqual([0.02, 0.04, 0.04, 0.02])
  })
})

describe('compareProportions', () => {
  it('flags small groups as insufficient-sample', () => {
    expect(compareProportions(3, 5, 10, 20).status).toBe('insufficient-sample')
  })

  it('detects a large known difference', () => {
    const result = compareProportions(70, 100, 40, 100)
    expect(result.difference).toBeCloseTo(0.3, 6)
    expect(result.pValue).toBeLessThan(0.001)
    expect(result.interval.low).toBeGreaterThan(0)
  })
})

describe('compareMeans', () => {
  it('recovers a planted mean shift', () => {
    const rng = createRng(7)
    const a = Array.from({ length: 400 }, () => rng.normal(10, 2))
    const b = Array.from({ length: 400 }, () => rng.normal(9, 2))
    const result = compareMeans(a, b)
    expect(result.interval.low).toBeLessThan(1)
    expect(result.interval.high).toBeGreaterThan(1)
    expect(result.effectSize).toBeGreaterThan(0.3)
  })
})

describe('betaPosterior', () => {
  it('shrinks a tiny sample toward the prior', () => {
    const posterior = betaPosterior(3, 3, 0.5, 20)
    expect(posterior.mean).toBeCloseTo(13 / 23, 6)
  })
})

describe('entropyBits', () => {
  it('is 2 bits for four equal outcomes', () => {
    expect(entropyBits([5, 5, 5, 5])).toBeCloseTo(2, 9)
  })
})

describe('createRng', () => {
  it('is deterministic per seed', () => {
    const a = createRng(42)
    const b = createRng(42)
    expect([a.next(), a.next(), a.int(0, 9)]).toEqual([b.next(), b.next(), b.int(0, 9)])
  })
})
