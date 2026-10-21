import { describe, expect, it } from 'bun:test'
import { probabilityOfBacktestOverfitting } from './pbo'
import { createPrng } from './prng'

/** T×N matrix of i.i.d. N(edge_n, 1) returns: configuration n has true mean edge_n. */
const simulateTrials = ({
  seed,
  periods,
  edges,
}: {
  seed: number
  periods: number
  edges: readonly number[]
}): number[][] => {
  const prng = createPrng(seed)
  return Array.from({ length: periods }, () => edges.map(edge => edge + prng.normal()))
}

describe('probabilityOfBacktestOverfitting', () => {
  it('reproduces a hand-computed CSCV with two splits', () => {
    // A = [1, 1, −1, −1], B = 0. J = {block 0}: A wins in sample, loses out of sample;
    // J = {block 1}: B wins in sample, loses to A out of sample. Both ranks are 1 of 2.
    const result = probabilityOfBacktestOverfitting({
      performance: [
        [1, 0],
        [1, 0],
        [-1, 0],
        [-1, 0],
      ],
      splits: 2,
      statistic: 'mean',
    })
    expect(
      result.combinations.map(
        ({ trainingBlocks, selected, inSample, outOfSample, relativeRank }) => ({
          trainingBlocks,
          selected,
          inSample,
          outOfSample,
          relativeRank,
        })
      )
    ).toEqual([
      { trainingBlocks: [0], selected: 0, inSample: 1, outOfSample: -1, relativeRank: 1 / 3 },
      { trainingBlocks: [1], selected: 1, inSample: 0, outOfSample: 0, relativeRank: 1 / 3 },
    ])
    for (const { logit } of result.combinations) {
      expect(logit).toBeCloseTo(Math.log(0.5), 15)
    }
    expect(result.probability).toBe(1)
    expect(result.probabilityOfLoss).toBe(0.5)
    expect(result.degradation?.slope).toBeCloseTo(-1, 15)
    expect(result.degradation?.intercept).toBeCloseTo(0, 15)
    expect(result.blockLength).toBe(2)
    expect(result.droppedRows).toBe(0)
  })

  it('enumerates C(S, S/2) combinations and drops the oldest leftover rows', () => {
    const performance = simulateTrials({ seed: 1101, periods: 50, edges: [0, 0, 0] })
    const result = probabilityOfBacktestOverfitting({ performance, splits: 8 })
    expect(result.combinations).toHaveLength(70)
    expect(result.blockLength).toBe(6)
    expect(result.droppedRows).toBe(2)
    expect(result.combinations[0]?.trainingBlocks).toEqual([0, 1, 2, 3])
    expect(result.combinations[69]?.trainingBlocks).toEqual([4, 5, 6, 7])
    // Dropping the two oldest rows by hand gives the same answer.
    expect(
      probabilityOfBacktestOverfitting({ performance: performance.slice(2), splits: 8 })
    ).toEqual({ ...result, droppedRows: 0 })
  })

  it('computes the Sharpe ratio from block sums like a direct computation', () => {
    const performance = simulateTrials({ seed: 1102, periods: 16, edges: [0.3, -0.1] })
    const result = probabilityOfBacktestOverfitting({ performance, splits: 4 })
    const first = result.combinations[0]
    const sharpe = (values: number[]) => {
      const mean = values.reduce((total, value) => total + value, 0) / values.length
      const variance =
        values.reduce((total, value) => total + (value - mean) ** 2, 0) / (values.length - 1)
      return mean / Math.sqrt(variance)
    }
    // Training blocks {0, 1} = rows 0–7, testing blocks {2, 3} = rows 8–15.
    const column = (rows: number[][], index: number) => rows.map(row => row[index] ?? Number.NaN)
    const selected = first?.selected ?? 0
    expect(first?.inSample).toBeCloseTo(sharpe(column(performance.slice(0, 8), selected)), 12)
    expect(first?.outOfSample).toBeCloseTo(sharpe(column(performance.slice(8), selected)), 12)
  })

  it('is about one half when every configuration is noise', () => {
    // Bailey et al. (2017): with no skill the in-sample winner's out-of-sample rank is
    // uniform, so P(λ ≤ 0) = ½; CSCV also induces a negative degradation slope.
    let total = 0
    let negativeSlopes = 0
    const datasets = 20
    for (let dataset = 0; dataset < datasets; dataset += 1) {
      const result = probabilityOfBacktestOverfitting({
        performance: simulateTrials({
          seed: 1200 + dataset,
          periods: 240,
          edges: Array.from({ length: 20 }, () => 0),
        }),
        splits: 8,
      })
      total += result.probability
      negativeSlopes += (result.degradation?.slope ?? 0) < 0 ? 1 : 0
    }
    expect(Math.abs(total / datasets - 0.5)).toBeLessThan(0.1)
    expect(negativeSlopes).toBeGreaterThanOrEqual(18)
  })

  it('is near zero when one configuration genuinely dominates', () => {
    const edges = Array.from({ length: 20 }, (_, index) => (index === 7 ? 0.5 : 0))
    const result = probabilityOfBacktestOverfitting({
      performance: simulateTrials({ seed: 1103, periods: 480, edges }),
    })
    expect(result.combinations).toHaveLength(12_870)
    expect(result.probability).toBeLessThan(0.02)
    expect(result.probabilityOfLoss).toBeLessThan(0.02)
    const selections = result.combinations.filter(combination => combination.selected === 7)
    expect(selections.length / result.combinations.length).toBeGreaterThan(0.95)
  })

  it('gives a zero Sharpe ratio to a flat configuration and refuses a constant non-zero one', () => {
    const prng = createPrng(1104)
    const withCash = Array.from({ length: 8 }, () => [prng.normal(), 0])
    const result = probabilityOfBacktestOverfitting({ performance: withCash, splits: 2 })
    for (const combination of result.combinations) {
      if (combination.selected === 1) {
        expect(combination.inSample).toBe(0)
      }
    }
    const withCarry = Array.from({ length: 8 }, () => [prng.normal(), 0.01])
    expect(() => probabilityOfBacktestOverfitting({ performance: withCarry, splits: 2 })).toThrow(
      RangeError
    )
    expect(
      probabilityOfBacktestOverfitting({ performance: withCarry, splits: 2, statistic: 'mean' })
        .combinations
    ).toHaveLength(2)
  })

  it('rejects invalid inputs', () => {
    const performance = simulateTrials({ seed: 1105, periods: 20, edges: [0, 0] })
    expect(() => probabilityOfBacktestOverfitting({ performance, splits: 3 })).toThrow(RangeError)
    expect(() => probabilityOfBacktestOverfitting({ performance, splits: 22 })).toThrow(RangeError)
    expect(() => probabilityOfBacktestOverfitting({ performance, splits: 0 })).toThrow(RangeError)
    expect(() => probabilityOfBacktestOverfitting({ performance: [], splits: 2 })).toThrow(
      RangeError
    )
    expect(() =>
      probabilityOfBacktestOverfitting({ performance: performance.map(row => [row[0] ?? 0]) })
    ).toThrow(RangeError)
    expect(() =>
      probabilityOfBacktestOverfitting({ performance: [[1, 2], [3]], splits: 2 })
    ).toThrow(RangeError)
    expect(() =>
      probabilityOfBacktestOverfitting({
        performance: [
          [1, Number.NaN],
          [3, 4],
        ],
        splits: 2,
      })
    ).toThrow(RangeError)
    expect(() =>
      probabilityOfBacktestOverfitting({ performance: performance.slice(0, 2), splits: 4 })
    ).toThrow(RangeError)
    // Sharpe needs two rows per half.
    expect(() =>
      probabilityOfBacktestOverfitting({ performance: performance.slice(0, 2), splits: 2 })
    ).toThrow(RangeError)
  })
})
