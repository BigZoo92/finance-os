import { describe, expect, it } from 'bun:test'
import { modelConfidenceSet } from './mcs'
import { createPrng } from './prng'

/**
 * T×m losses: a common shock (all models face the same hard periods) plus an
 * idiosyncratic one, around each model's expected loss.
 */
const simulateLosses = ({
  seed,
  observations,
  expectedLosses,
}: {
  seed: number
  observations: number
  expectedLosses: readonly number[]
}): number[][] => {
  const prng = createPrng(seed)
  return Array.from({ length: observations }, () => {
    const common = prng.normal()
    return expectedLosses.map(expected => expected + common + prng.normal())
  })
}

describe('modelConfidenceSet', () => {
  it('eliminates clearly worse models and keeps equally good ones', () => {
    // Models 0, 2, 4 are equally good; 1 and 3 are worse by 0.5 and 1 loss unit.
    const expectedLosses = [1, 1.5, 1, 2, 1]
    let equalKept = 0
    let worseEliminated = 0
    const datasets = 20
    for (let dataset = 0; dataset < datasets; dataset += 1) {
      for (const statistic of ['max', 'range'] as const) {
        const result = modelConfidenceSet({
          losses: simulateLosses({ seed: 1300 + dataset, observations: 300, expectedLosses }),
          statistic,
          seed: dataset,
          replications: 500,
          meanBlockLength: 2,
        })
        equalKept += [0, 2, 4].every(model => result.included.includes(model)) ? 1 : 0
        worseEliminated += [1, 3].every(model => !result.included.includes(model)) ? 1 : 0
      }
    }
    // The equal models are all kept with probability ≈ 90 % at α = 10 %.
    expect(equalKept / (2 * datasets)).toBeGreaterThan(0.8)
    expect(worseEliminated).toBe(2 * datasets)
  })

  it('eliminates in order of evidence with monotone MCS p-values', () => {
    const result = modelConfidenceSet({
      losses: simulateLosses({ seed: 1350, observations: 400, expectedLosses: [1, 3, 1.4, 1] }),
      seed: 7,
      replications: 500,
      meanBlockLength: 1,
    })
    expect(result.steps).toHaveLength(3)
    expect(result.steps[0]?.eliminated).toBe(1)
    expect(result.steps[0]?.models).toEqual([0, 1, 2, 3])
    expect(result.steps[0]?.pValue).toBe(0)
    const ordered = result.steps.map(step => result.pValues[step.eliminated] ?? Number.NaN)
    for (const [index, pValue] of ordered.entries()) {
      expect(pValue).toBeGreaterThanOrEqual(ordered[index - 1] ?? 0)
      expect(pValue).toBeGreaterThanOrEqual(result.steps[index]?.pValue ?? 1)
    }
    const survivor = [0, 1, 2, 3].find(
      model => !result.steps.some(step => step.eliminated === model)
    )
    expect(result.pValues[survivor ?? -1]).toBe(1)
    expect(result.included).toContain(survivor ?? -1)
    expect(result.included).not.toContain(1)
  })

  it('keeps identical models with p-value 1 and drops a deterministically worse one', () => {
    const prng = createPrng(1351)
    const base = Array.from({ length: 50 }, () => prng.uniform())
    const identical = base.map(value => [value, value, value])
    const result = modelConfidenceSet({
      losses: identical,
      seed: 1,
      replications: 99,
      meanBlockLength: 1,
    })
    expect(result.pValues).toEqual([1, 1, 1])
    expect(result.included).toEqual([0, 1, 2])

    // Model 2 always loses exactly 0.1 more: worse with no sampling uncertainty.
    const shifted = base.map(value => [value, value, value + 0.1])
    for (const statistic of ['max', 'range'] as const) {
      const decided = modelConfidenceSet({
        losses: shifted,
        statistic,
        seed: 1,
        replications: 99,
        meanBlockLength: 1,
      })
      expect(decided.steps[0]?.eliminated).toBe(2)
      expect(decided.pValues[2]).toBe(0)
      expect(decided.included).toEqual([0, 1])
    }
  })

  it('is reproducible for a seed', () => {
    const options = {
      losses: simulateLosses({ seed: 1352, observations: 120, expectedLosses: [1, 1.1, 1.2] }),
      seed: 42,
      replications: 200,
      meanBlockLength: 3,
    }
    expect(modelConfidenceSet(options)).toEqual(modelConfidenceSet(options))
  })

  it('rejects invalid inputs', () => {
    const options = { seed: 1, replications: 10, meanBlockLength: 1 }
    expect(() => modelConfidenceSet({ ...options, losses: [] })).toThrow(RangeError)
    expect(() => modelConfidenceSet({ ...options, losses: [[1], [2]] })).toThrow(RangeError)
    expect(() => modelConfidenceSet({ ...options, losses: [[1, 2]] })).toThrow(RangeError)
    expect(() => modelConfidenceSet({ ...options, losses: [[1, 2], [3]] })).toThrow(RangeError)
    expect(() =>
      modelConfidenceSet({
        ...options,
        losses: [
          [1, Number.NaN],
          [3, 4],
        ],
      })
    ).toThrow(RangeError)
    expect(() =>
      modelConfidenceSet({
        ...options,
        losses: [
          [1, 2],
          [3, 4],
        ],
        alpha: 1,
      })
    ).toThrow(RangeError)
    expect(() =>
      modelConfidenceSet({
        ...options,
        losses: [
          [1, 2],
          [3, 4],
        ],
        meanBlockLength: 0,
      })
    ).toThrow(RangeError)
  })
})
