import { describe, expect, it } from 'bun:test'
import { corpReliabilityDiagram, effectiveWilsonInterval, wilsonInterval } from './calibration'
import { createPrng, type Prng } from './prng'
import { hierarchicalCalibration, type SegmentedResolution } from './segment-calibration'

const HIERARCHY = ['instrument:IWDA|21s', 'asset_class:equity|21s', 'horizon:21s', 'global']

/**
 * `count` calibrated forecasts on one instrument, issued every `spacing` days
 * for a 21-day horizon (spacing 21: non-overlapping; spacing 1: overlapping).
 */
const simulate = ({
  prng,
  count,
  spacing,
  segments,
  start = 0,
  probability,
}: {
  prng: Prng
  count: number
  spacing: number
  segments: readonly string[]
  start?: number
  probability?: number
}): SegmentedResolution[] =>
  Array.from({ length: count }, (_, index) => {
    const stated = probability ?? 0.05 + 0.9 * prng.uniform()
    const issuedAt = start + index * spacing
    return {
      probability: stated,
      outcome: prng.uniform() < stated ? 1 : 0,
      pit: prng.uniform(),
      issuedAt,
      resolvedAt: issuedAt + 21,
      segments,
    }
  })

describe('hierarchicalCalibration', () => {
  it('falls back to the most specific segment with enough effective resolutions', () => {
    const prng = createPrng(1401)
    const iwda = simulate({ prng, count: 12, spacing: 21, segments: HIERARCHY })
    // Another equity ETF over a later period: the asset class gets 12 + 30 windows.
    const cspx = simulate({
      prng,
      count: 30,
      spacing: 21,
      start: 12 * 21,
      segments: ['instrument:CSPX|21s', ...HIERARCHY.slice(1)],
    })
    const result = hierarchicalCalibration({
      resolutions: [...iwda, ...cspx],
      hierarchy: HIERARCHY,
      minEffectiveResolutions: 30,
    })
    expect(result.chosen?.segment).toBe('asset_class:equity|21s')
    expect(result.chosen?.resolutions).toBe(42)
    expect(result.chosen?.effectiveResolutions).toBe(42)
    expect(result.rejected).toEqual([
      {
        segment: 'instrument:IWDA|21s',
        resolutions: 12,
        effectiveResolutions: 12,
        reason: 'INSUFFICIENT_EFFECTIVE_RESOLUTIONS',
        detail: '12 effective resolutions in instrument:IWDA|21s (12 rows), 30 required.',
      },
    ])
  })

  it('refuses overlapping forecasts as independent evidence', () => {
    // 210 daily forecasts of 21-day returns: 210 rows, 10 non-overlapping windows.
    const prng = createPrng(1402)
    const result = hierarchicalCalibration({
      resolutions: simulate({ prng, count: 210, spacing: 1, segments: HIERARCHY }),
      hierarchy: HIERARCHY,
      minEffectiveResolutions: 30,
    })
    expect(result.chosen).toBeNull()
    expect(result.rejected).toHaveLength(4)
    expect(result.rejected.every(entry => entry.effectiveResolutions === 10)).toBe(true)
    expect(result.rejected.every(entry => entry.resolutions === 210)).toBe(true)
    expect(result.empiricalFrequencyFor(0.7)).toBeNull()
  })

  it('reports reliability, PIT histogram and CORP decomposition of the chosen segment', () => {
    const prng = createPrng(1403)
    const resolutions = simulate({ prng, count: 400, spacing: 21, segments: HIERARCHY })
    const result = hierarchicalCalibration({
      resolutions,
      hierarchy: HIERARCHY,
      minEffectiveResolutions: 30,
    })
    const chosen = result.chosen
    expect(chosen?.segment).toBe(HIERARCHY[0] ?? '')
    expect(result.rejected).toEqual([])
    expect(chosen?.buckets).toHaveLength(11)
    expect(chosen?.buckets.reduce((total, bucket) => total + bucket.count, 0)).toBe(400)
    expect(chosen?.pitHistogram.reduce((total, count) => total + count, 0)).toBe(400)
    expect(chosen?.decomposition).toEqual(
      corpReliabilityDiagram({
        forecasts: resolutions.map(resolution => resolution.probability),
        outcomes: resolutions.map(resolution => resolution.outcome),
      }).decomposition
    )
    const bucket = chosen?.buckets[7]
    expect(bucket?.lower).toBe(0.65)
    expect(bucket?.upper).toBe(0.75)
    // Non-overlapping windows: the effective count is the count, and the Wilson interval
    // is the usual one.
    expect(bucket?.effectiveCount).toBe(bucket?.count ?? -1)
    expect(bucket?.interval).toEqual(
      wilsonInterval({ successes: bucket?.events ?? 0, trials: bucket?.count ?? 1 })
    )
    // A calibrated forecaster's 65–75 % bucket covers 70 %.
    expect(bucket?.interval?.lower ?? 1).toBeLessThan(0.7)
    expect(bucket?.interval?.upper ?? 0).toBeGreaterThan(0.7)
  })

  it('widens bucket intervals to the effective count when horizons overlap', () => {
    const prng = createPrng(1404)
    // 2100 daily forecasts all stated at 72 %: 100 non-overlapping windows.
    const resolutions = simulate({
      prng,
      count: 2100,
      spacing: 1,
      segments: HIERARCHY,
      probability: 0.72,
    })
    const result = hierarchicalCalibration({
      resolutions,
      hierarchy: HIERARCHY,
      minEffectiveResolutions: 30,
    })
    const bucket = result.chosen?.buckets[7]
    expect(bucket?.count).toBe(2100)
    expect(bucket?.effectiveCount).toBe(100)
    const naive = wilsonInterval({ successes: bucket?.events ?? 0, trials: 2100 })
    expect(bucket?.interval).toEqual(
      effectiveWilsonInterval({ proportion: (bucket?.events ?? 0) / 2100, effectiveTrials: 100 })
    )
    const width = (interval: { lower: number; upper: number } | null | undefined) =>
      (interval?.upper ?? 0) - (interval?.lower ?? 0)
    expect(width(bucket?.interval) / width(naive)).toBeGreaterThan(4)
  })

  it('answers "what does 70 % mean?" from the most specific segment whose bucket is measured', () => {
    const prng = createPrng(1405)
    // IWDA has 60 windows overall, but only 10 of them stated 65–75 %.
    const iwdaOther = simulate({
      prng,
      count: 50,
      spacing: 21,
      segments: HIERARCHY,
      probability: 0.4,
    })
    const iwdaSeventy = simulate({
      prng,
      count: 10,
      spacing: 21,
      start: 50 * 21,
      segments: HIERARCHY,
      probability: 0.7,
    })
    const peers = simulate({
      prng,
      count: 40,
      spacing: 21,
      start: 60 * 21,
      segments: ['instrument:CSPX|21s', ...HIERARCHY.slice(1)],
      probability: 0.68,
    })
    const result = hierarchicalCalibration({
      resolutions: [...iwdaOther, ...iwdaSeventy, ...peers],
      hierarchy: HIERARCHY,
      minEffectiveResolutions: 30,
    })
    expect(result.chosen?.segment).toBe('instrument:IWDA|21s')
    const seventy = result.empiricalFrequencyFor(0.7)
    expect(seventy?.segment).toBe('asset_class:equity|21s')
    expect(seventy?.bucket).toEqual({ lower: 0.65, upper: 0.75 })
    expect(seventy?.resolutions).toBe(50)
    expect(seventy?.effectiveResolutions).toBe(50)
    expect(seventy?.rejected.map(entry => entry.segment)).toEqual(['instrument:IWDA|21s'])
    expect(seventy?.rejected[0]?.detail).toBe(
      '10 effective resolutions in instrument:IWDA|21s for P in [0.65, 0.75) (10 rows), 30 required.'
    )
    expect(seventy?.interval.lower ?? 1).toBeLessThan(seventy?.realizedFrequency ?? 0)
    // 40 % was stated 50 times on IWDA itself.
    expect(result.empiricalFrequencyFor(0.4)?.segment).toBe('instrument:IWDA|21s')
    // Nobody ever said 95 %+.
    expect(result.empiricalFrequencyFor(0.97)).toBeNull()
    expect(() => result.empiricalFrequencyFor(1.2)).toThrow(RangeError)
  })

  it('reports segments without resolutions', () => {
    const prng = createPrng(1406)
    const result = hierarchicalCalibration({
      resolutions: simulate({ prng, count: 40, spacing: 21, segments: ['global'] }),
      hierarchy: HIERARCHY,
      minEffectiveResolutions: 30,
    })
    expect(result.chosen?.segment).toBe('global')
    expect(result.rejected.map(entry => entry.reason)).toEqual([
      'NO_RESOLUTIONS',
      'NO_RESOLUTIONS',
      'NO_RESOLUTIONS',
    ])
  })

  it('rejects invalid inputs', () => {
    const valid = {
      resolutions: [] as SegmentedResolution[],
      hierarchy: HIERARCHY,
      minEffectiveResolutions: 30,
    }
    const resolution: SegmentedResolution = {
      probability: 0.6,
      outcome: 1,
      pit: 0.4,
      issuedAt: 0,
      resolvedAt: 21,
      segments: ['global'],
    }
    expect(() => hierarchicalCalibration({ ...valid, hierarchy: [] })).toThrow(RangeError)
    expect(() => hierarchicalCalibration({ ...valid, hierarchy: ['a', 'a'] })).toThrow(RangeError)
    expect(() => hierarchicalCalibration({ ...valid, minEffectiveResolutions: 0 })).toThrow(
      RangeError
    )
    expect(() => hierarchicalCalibration({ ...valid, bucketEdges: [0, 0.5] })).toThrow(RangeError)
    expect(() => hierarchicalCalibration({ ...valid, bucketEdges: [0, 0.6, 0.5, 1] })).toThrow(
      RangeError
    )
    expect(() =>
      hierarchicalCalibration({ ...valid, resolutions: [{ ...resolution, probability: 1.1 }] })
    ).toThrow(RangeError)
    expect(() =>
      hierarchicalCalibration({ ...valid, resolutions: [{ ...resolution, pit: -0.1 }] })
    ).toThrow(RangeError)
    expect(() =>
      hierarchicalCalibration({ ...valid, resolutions: [{ ...resolution, resolvedAt: 0 }] })
    ).toThrow(RangeError)
  })
})

describe('effectiveWilsonInterval', () => {
  it('equals the Wilson interval at the full count and widens below it', () => {
    expect(effectiveWilsonInterval({ proportion: 0.7, effectiveTrials: 100 })).toEqual(
      wilsonInterval({ successes: 70, trials: 100 })
    )
    const effective = effectiveWilsonInterval({ proportion: 0.7, effectiveTrials: 12.5 })
    expect(effective.upper - effective.lower).toBeGreaterThan(0.4)
    expect(() => effectiveWilsonInterval({ proportion: 0.7, effectiveTrials: 0 })).toThrow(
      RangeError
    )
    expect(() => effectiveWilsonInterval({ proportion: 1.5, effectiveTrials: 10 })).toThrow(
      RangeError
    )
  })
})
