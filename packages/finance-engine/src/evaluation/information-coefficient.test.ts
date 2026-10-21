import { describe, expect, it } from 'bun:test'
import {
  informationCoefficient,
  pearsonCorrelation,
  spearmanCorrelation,
  type CrossSection,
} from './information-coefficient'
import { createPrng } from './prng'

/** Cross-sections whose outcomes load on the forecasts with signal `beta` plus unit noise. */
const simulateCrossSections = ({
  seed,
  periods,
  instruments,
  beta,
}: {
  seed: number
  periods: number
  instruments: number
  beta: number
}): CrossSection[] => {
  const prng = createPrng(seed)
  return Array.from({ length: periods }, () => {
    const forecasts = Array.from({ length: instruments }, () => prng.normal())
    return { forecasts, outcomes: forecasts.map(value => beta * value + prng.normal()) }
  })
}

describe('correlations', () => {
  it('computes Pearson correlation', () => {
    // Σdxdy = 6, Σdx² = 10, Σdy² = 6.
    expect(pearsonCorrelation([1, 2, 3, 4, 5], [2, 4, 5, 4, 5])).toBeCloseTo(Math.sqrt(0.6), 14)
    expect(pearsonCorrelation([1, 2, 3], [3, 2, 1])).toBe(-1)
  })

  it('computes Spearman correlation with midranks for ties', () => {
    // SciPy documentation example: spearmanr([1,2,3,4,5], [5,6,7,8,7]) = 0.8207826816681233.
    expect(spearmanCorrelation([1, 2, 3, 4, 5], [5, 6, 7, 8, 7])).toBeCloseTo(
      0.820_782_681_668_123_3,
      14
    )
    // Invariant to monotone transforms, unlike Pearson.
    const x = [0.1, 0.5, 0.2, 0.9, 0.4]
    const y = [1, 3, 2, 10, 2.5]
    expect(spearmanCorrelation(x, y)).toBeCloseTo(
      spearmanCorrelation(
        x.map(value => Math.exp(10 * value)),
        y
      ) ?? Number.NaN,
      15
    )
    expect(spearmanCorrelation(x, y)).toBe(1)
  })

  it('is null for a constant side or fewer than two pairs', () => {
    expect(pearsonCorrelation([1, 1, 1], [1, 2, 3])).toBeNull()
    expect(spearmanCorrelation([1, 2, 3], [4, 4, 4])).toBeNull()
    expect(pearsonCorrelation([1], [2])).toBeNull()
    expect(() => pearsonCorrelation([1, 2], [1])).toThrow(RangeError)
    expect(() => spearmanCorrelation([1, Number.NaN], [1, 2])).toThrow(RangeError)
  })
})

describe('informationCoefficient', () => {
  it('summarises per-period ICs with mean, dispersion and hit rate', () => {
    const crossSections: CrossSection[] = [
      { forecasts: [1, 2, 3], outcomes: [1, 2, 3] },
      { forecasts: [1, 2, 3], outcomes: [3, 1, 2] },
      { forecasts: [1, 2, 3], outcomes: [2, 1, 3] },
      { forecasts: [1, 2], outcomes: [1, 2] },
      { forecasts: [1, 1, 1], outcomes: [1, 2, 3] },
    ]
    const summary = informationCoefficient({ crossSections })
    // Rank ICs: 1, −0.5, 0.5; the 2-instrument and constant cross-sections are skipped.
    expect(summary.coefficients).toEqual([1, -0.5, 0.5, null, null])
    expect(summary.periods).toBe(3)
    expect(summary.mean).toBeCloseTo(1 / 3, 15)
    expect(summary.standardDeviation).toBeCloseTo(Math.sqrt(7 / 12), 14)
    expect(summary.informationRatio).toBeCloseTo(1 / 3 / Math.sqrt(7 / 12), 14)
    expect(summary.hitRate).toBeCloseTo(2 / 3, 15)
  })

  it('finds a real signal and not a spurious one', () => {
    const signal = informationCoefficient({
      crossSections: simulateCrossSections({ seed: 901, periods: 120, instruments: 30, beta: 0.2 }),
    })
    expect(signal.mean ?? 0).toBeGreaterThan(0.1)
    expect(signal.tStatistic ?? 0).toBeGreaterThan(4)
    expect(signal.pValue ?? 1).toBeLessThan(0.001)
    expect(signal.hitRate ?? 0).toBeGreaterThan(0.7)

    const noise = informationCoefficient({
      crossSections: simulateCrossSections({ seed: 902, periods: 120, instruments: 30, beta: 0 }),
      method: 'pearson',
    })
    expect(Math.abs(noise.tStatistic ?? 99)).toBeLessThan(2.6)
  })

  it('widens the t-statistic for overlapping horizons', () => {
    // Persistent ICs (an AR(1) around 0.02) as overlapping 21-day forecasts produce.
    const prng = createPrng(903)
    let state = 0
    const crossSections = Array.from({ length: 250 }, () => {
      state = 0.9 * state + 0.05 * prng.normal()
      const forecasts = [1, 2, 3, 4, 5]
      const tilt = 0.02 + state
      return {
        forecasts,
        outcomes: forecasts.map((value, index) => tilt * value + (index % 2) * 0.01),
      }
    })
    const oneStep = informationCoefficient({ crossSections, method: 'pearson' })
    const overlapping = informationCoefficient({ crossSections, method: 'pearson', horizon: 21 })
    expect(overlapping.mean).toBe(oneStep.mean)
    expect(Math.abs(overlapping.tStatistic ?? 0)).toBeLessThan(Math.abs(oneStep.tStatistic ?? 0))
  })

  it('keeps skipped cross-sections as missing periods in the long-run variance', () => {
    // Rank ICs 1, −0.5, (skipped), 0.5, −1, 1, 0.5 for h = 2.
    const outcomesFor = [[1, 2, 3], [3, 1, 2], null, [1, 3, 2], [3, 2, 1], [1, 2, 3], [2, 1, 3]]
    const crossSections = outcomesFor.map(outcomes =>
      outcomes === null
        ? { forecasts: [1, 2], outcomes: [2, 1] }
        : { forecasts: [1, 2, 3], outcomes }
    )
    const summary = informationCoefficient({ crossSections, horizon: 2 })
    expect(summary.coefficients).toEqual([1, -0.5, null, 0.5, -1, 1, 0.5])
    expect(summary.periods).toBe(6)
    // Hand computation: mean 0.25, lag max(1, ⌊4·0.06^(2/9)⌋) = 2 periods, pairs taken
    // across the gap by period: 6γ̂0 = 3.375, 6γ̂1 = −1.625, 6γ̂2 = −0.3125. The truncated
    // estimate is negative, so Bartlett: Ω̂ = (3.375 − 4/3·1.625 − 2/3·0.3125)/6 = 1/6,
    // and t = 0.25 / √(Ω̂/6) = 1.5.
    expect(summary.tStatistic).toBeCloseTo(1.5, 13)
    // Dropping the gap instead would pair −0.5 with 0.5 as one period apart.
    const compressed = informationCoefficient({
      crossSections: crossSections.filter((_, index) => index !== 2),
      horizon: 2,
    })
    expect(compressed.tStatistic).not.toBeCloseTo(1.5, 3)
  })

  it('returns null statistics when they are undefined and rejects invalid options', () => {
    expect(informationCoefficient({ crossSections: [] }).mean).toBeNull()
    const single = informationCoefficient({
      crossSections: [{ forecasts: [1, 2, 3], outcomes: [1, 3, 2] }],
    })
    expect(single.mean).toBe(0.5)
    expect(single.tStatistic).toBeNull()
    const constant = informationCoefficient({
      crossSections: [
        { forecasts: [1, 2, 3], outcomes: [1, 2, 3] },
        { forecasts: [3, 2, 1], outcomes: [3, 2, 1] },
      ],
    })
    expect(constant.mean).toBe(1)
    expect(constant.informationRatio).toBeNull()
    expect(constant.tStatistic).toBeNull()
    expect(() => informationCoefficient({ crossSections: [], horizon: 0 })).toThrow(RangeError)
    expect(() =>
      informationCoefficient({ crossSections: [{ forecasts: [1, 2], outcomes: [1] }] })
    ).toThrow(RangeError)
  })
})
