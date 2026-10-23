import { describe, expect, it } from 'bun:test'
import {
  applyParameterDraw,
  drawParameters,
  drawQuantile,
  evenDrawCount,
  predictiveCertaintyEquivalent,
} from './robustness'

const draws = drawParameters({
  factorOf: Int32Array.from([0, 0, 1, -1]),
  factorSds: [0.02, 0.01],
  draws: 32,
  volatilityLogSd: 0.15,
  seed: 7,
})

const moments = (values: readonly number[]) => {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
  return { mean, sd: Math.sqrt(variance) }
}

describe('parameter draws', () => {
  it('rounds the draw count up to antithetic pairs', () => {
    expect(evenDrawCount(31)).toBe(32)
    expect(evenDrawCount(0)).toBe(2)
    expect(draws).toHaveLength(32)
  })

  it('matches the prior moments exactly (moment matching, antithetic pairs)', () => {
    const equity = moments(draws.map(draw => draw.shift[0] as number))
    const bonds = moments(draws.map(draw => draw.shift[2] as number))
    const volatility = moments(draws.map(draw => Math.log(draw.scale)))
    expect(equity.mean).toBeCloseTo(0, 12)
    expect(equity.sd).toBeCloseTo(0.02, 12)
    expect(bonds.sd).toBeCloseTo(0.01, 12)
    expect(volatility.sd).toBeCloseTo(0.15, 12)
    // Equity and bond premia are separate factors: uncorrelated in the sample.
    const cross =
      draws.reduce((sum, draw) => sum + (draw.shift[0] as number) * (draw.shift[2] as number), 0) /
      draws.length
    expect(cross).toBeCloseTo(0, 12)
  })

  it('moves an index held in two wrappers as one and never touches a known return', () => {
    for (const draw of draws) {
      expect(draw.shift[0]).toBe(draw.shift[1] as number)
      expect(draw.shift[3]).toBe(0)
    }
  })

  it('is deterministic for a seed and changes with it', () => {
    const again = drawParameters({
      factorOf: Int32Array.from([0, 0, 1, -1]),
      factorSds: [0.02, 0.01],
      draws: 32,
      volatilityLogSd: 0.15,
      seed: 7,
    })
    expect(again).toEqual(draws)
    const other = drawParameters({
      factorOf: Int32Array.from([0]),
      factorSds: [0.02],
      draws: 4,
      volatilityLogSd: 0.15,
      seed: 8,
    })
    expect(other[0]?.shift[0]).not.toBe(draws[0]?.shift[0] as number)
  })
})

describe('applying a parameter draw', () => {
  const base = Float64Array.from([0.1, -0.2, 0.03, 0.05, 0.3, -0.4])
  const medians = Float64Array.from([Math.log1p(0.05), 0])
  const fixed = Uint8Array.from([0, 1])

  it('is the identity for a zero shift and unit scale', () => {
    const out = applyParameterDraw({
      base,
      out: new Float64Array(base.length),
      instrumentCount: 2,
      medians,
      fixed,
      years: 1,
      draw: { shift: Float64Array.from([0, 0]), scale: 1 },
    })
    for (let index = 0; index < base.length; index += 1)
      expect(out[index]).toBeCloseTo(base[index] as number, 12)
  })

  it('shifts the log return by δ·years, scales dispersion around the median, keeps fixed lines', () => {
    const out = applyParameterDraw({
      base,
      out: new Float64Array(base.length),
      instrumentCount: 2,
      medians,
      fixed,
      years: 0.5,
      draw: { shift: Float64Array.from([0.02, 0.5]), scale: 2 },
    })
    const median = Math.log1p(0.05)
    expect(out[0]).toBeCloseTo(Math.expm1(median + 0.01 + 2 * (Math.log1p(0.1) - median)), 12)
    expect(out[4]).toBeCloseTo(Math.expm1(median + 0.01 + 2 * (Math.log1p(0.3) - median)), 12)
    expect(out[1]).toBe(-0.2)
    expect(out[3]).toBe(0.05)
    expect(Math.min(...out)).toBeGreaterThan(-1)
  })
})

describe('draw summaries', () => {
  it('reads the lower quantile from the mean and spread of the draws', () => {
    const values = [-1, 1, -1, 1]
    expect(drawQuantile(values, 0.5)).toBeCloseTo(0, 12)
    expect(drawQuantile(values, 0.1)).toBeCloseTo(-1.2815515655446004, 9)
    expect(Number.isNaN(drawQuantile([], 0.1))).toBe(true)
  })

  it('pools the draws into the certainty equivalent of the mixture', () => {
    expect(predictiveCertaintyEquivalent([110, 110], 100, 3)).toBeCloseTo(110, 9)
    // Parameter uncertainty costs a risk-averse investor something (Jensen).
    const pooled = predictiveCertaintyEquivalent([90, 130], 100, 3)
    expect(pooled).toBeLessThan(110)
    expect(pooled).toBeGreaterThan(90)
    expect(predictiveCertaintyEquivalent([90, 130], 100, 1)).toBeCloseTo(Math.sqrt(90 * 130), 9)
    expect(predictiveCertaintyEquivalent([90, 130], 100, 0)).toBeCloseTo(110, 9)
  })
})
