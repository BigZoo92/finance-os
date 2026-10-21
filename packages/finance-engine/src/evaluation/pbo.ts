/**
 * Probability of Backtest Overfitting by Combinatorially Symmetric
 * Cross-Validation (Bailey, Borwein, López de Prado & Zhu, "The probability of
 * backtest overfitting", J. Computational Finance 20(4), 2017; ledger EV-04;
 * study 06 §2).
 *
 * Input: the performance (typically per-period excess returns) of N strategy
 * configurations over the same T periods: the full trial matrix of a
 * hyperparameter search, failed configurations included. The question is not
 * "is the best configuration good?" but "does picking the best in-sample
 * configuration pick one that is better than the median out of sample?".
 * PBO near ½ means the selection is no better than a coin flip; PBO near 0
 * means the in-sample winner keeps winning.
 */
import { assertFinite, assertNonEmpty, assertPositiveInteger, valueAt } from './internal'

export type PerformanceStatistic = 'sharpe' | 'mean'

export type CscvCombination = {
  /** Indexes of the S/2 row blocks of the in-sample (training) set J, ascending. */
  readonly trainingBlocks: readonly number[]
  /** Configuration n* with the best in-sample statistic (the lowest index on ties). */
  readonly selected: number
  /** R_{n*}: its statistic on J. */
  readonly inSample: number
  /** R̄_{n*}: its statistic on the complement J̄. */
  readonly outOfSample: number
  /** ω̄ = rank of R̄_{n*} among R̄ (1 = worst, midranks on ties) / (N + 1). */
  readonly relativeRank: number
  /** λ = ln(ω̄ / (1 − ω̄)); ≤ 0 when n* is at or below the out-of-sample median. */
  readonly logit: number
}

export type BacktestOverfitting = {
  /** PBO = share of combinations with λ ≤ 0. */
  readonly probability: number
  /** One entry per combination J, in lexicographic order of the training blocks. */
  readonly combinations: readonly CscvCombination[]
  /**
   * OLS fit R̄_{n*} = intercept + slope·R_{n*} across combinations ("performance
   * degradation"; a negative slope means in-sample excellence predicts
   * out-of-sample disappointment). Null when every R_{n*} is equal.
   */
  readonly degradation: { readonly slope: number; readonly intercept: number } | null
  /** Share of combinations with R̄_{n*} < 0. */
  readonly probabilityOfLoss: number
  readonly configurations: number
  readonly splits: number
  /** Rows per block, ⌊T/S⌋. */
  readonly blockLength: number
  /** The T − S·⌊T/S⌋ oldest rows, left out so the blocks have equal size. */
  readonly droppedRows: number
  readonly statistic: PerformanceStatistic
}

/** C(S, S/2) = 184 756 combinations at S = 20: the upper bound keeps the cost bounded. */
const MAX_SPLITS = 20

/** CSCV needs an even number S of blocks in [2, 20]. */
export const assertCscvSplits = (splits: number): void => {
  assertPositiveInteger(splits, 'splits')
  if (splits % 2 !== 0 || splits > MAX_SPLITS) {
    throw new RangeError(
      `splits must be an even integer in [2, ${MAX_SPLITS}] (received ${splits}).`
    )
  }
}

/** Lexicographic k-subsets of {0 … n − 1}. */
const combinationsOf = (n: number, k: number): number[][] => {
  const result: number[][] = []
  const current = Array.from({ length: k }, (_, index) => index)
  for (;;) {
    result.push([...current])
    let position = k - 1
    while (position >= 0 && valueAt(current, position) === n - k + position) {
      position -= 1
    }
    if (position < 0) {
      return result
    }
    current[position] = valueAt(current, position) + 1
    for (let next = position + 1; next < k; next += 1) {
      current[next] = valueAt(current, next - 1) + 1
    }
  }
}

/** Midrank (1 … N) of values[target] among values. */
const midrankOf = (values: readonly number[], target: number): number => {
  const value = valueAt(values, target)
  let below = 0
  let equal = 0
  for (const other of values) {
    if (other < value) {
      below += 1
    } else if (other === value) {
      equal += 1
    }
  }
  return below + (equal + 1) / 2
}

/**
 * PBO by CSCV (Bailey et al. 2017, §2.3):
 *
 * 1. Drop the T mod S oldest rows and split the T×N matrix M into S blocks of
 *    ⌊T/S⌋ consecutive rows (S even).
 * 2. For each of the C(S, S/2) sets J of S/2 blocks, with complement J̄:
 *    compute the statistic of every configuration on J (vector R) and on J̄
 *    (vector R̄), take n* = argmax R, and its relative rank
 *    ω̄ = rank(R̄_{n*}) / (N + 1) and logit λ = ln(ω̄ / (1 − ω̄)).
 * 3. PBO = #{λ ≤ 0} / C(S, S/2).
 *
 * The relative rank is rank/(N + 1), which keeps ω̄ in (0, 1) as the paper
 * requires, so λ is always finite. `statistic` is the per-configuration
 * performance measure: `sharpe` (mean over sample standard deviation, the
 * paper's choice) or `mean`. Both are computed from per-block sums of
 * centred values (the testing half as the totals minus the training half),
 * so the cost is O(C(S, S/2)·N·S/2) after one O(T·N) pass. A configuration
 * that is constant and zero on a half has a Sharpe ratio of 0; constant and
 * non-zero, an infinite one, which is rejected (use `mean`).
 *
 * `performance[t][n]` is the performance of configuration n in period t
 * (rows are periods in time order, columns configurations). Requires N ≥ 2,
 * an even S in [2, 20] and T ≥ S (two rows per half for `sharpe`). S = 16 is
 * the paper's usual choice.
 */
export const probabilityOfBacktestOverfitting = ({
  performance,
  splits = 16,
  statistic = 'sharpe',
}: {
  readonly performance: readonly (readonly number[])[]
  readonly splits?: number
  readonly statistic?: PerformanceStatistic
}): BacktestOverfitting => {
  assertNonEmpty(performance, 'performance')
  assertCscvSplits(splits)
  const rows = performance.length
  const configurations = performance[0]?.length ?? 0
  if (configurations < 2) {
    throw new RangeError(`At least two configurations are needed (received ${configurations}).`)
  }
  for (const row of performance) {
    if (row.length !== configurations) {
      throw new RangeError('Every row of performance must have one value per configuration.')
    }
    for (const value of row) {
      assertFinite(value, 'performance value')
    }
  }
  if (rows < splits) {
    throw new RangeError(`performance needs at least ${splits} rows (received ${rows}).`)
  }
  const blockLength = Math.floor(rows / splits)
  const halfLength = blockLength * (splits / 2)
  if (statistic === 'sharpe' && halfLength < 2) {
    throw new RangeError('The Sharpe ratio needs at least two rows per half.')
  }
  const droppedRows = rows - blockLength * splits

  // Centre each column (on the rows kept) so the sums of squares do not cancel.
  const centres = Array.from({ length: configurations }, () => 0)
  const scales = Array.from({ length: configurations }, () => 0)
  for (const row of performance.slice(droppedRows)) {
    for (const [column, value] of row.entries()) {
      centres[column] = valueAt(centres, column) + value / (rows - droppedRows)
      scales[column] = Math.max(valueAt(scales, column), Math.abs(value))
    }
  }
  const blockSums = Array.from({ length: splits }, () =>
    Array.from({ length: configurations }, () => 0)
  )
  const blockSquares = Array.from({ length: splits }, () =>
    Array.from({ length: configurations }, () => 0)
  )
  for (const [offset, row] of performance.slice(droppedRows).entries()) {
    const block = Math.floor(offset / blockLength)
    const sums = blockSums[block] ?? []
    const squares = blockSquares[block] ?? []
    for (const [column, value] of row.entries()) {
      const deviation = value - valueAt(centres, column)
      sums[column] = valueAt(sums, column) + deviation
      squares[column] = valueAt(squares, column) + deviation * deviation
    }
  }

  const totalSums = centres.map((_, column) =>
    blockSums.reduce((total, sums) => total + valueAt(sums, column), 0)
  )
  const totalSquares = centres.map((_, column) =>
    blockSquares.reduce((total, squares) => total + valueAt(squares, column), 0)
  )

  /** Statistic of a configuration on a half, from its centred sum and sum of squares. */
  const statisticOf = (column: number, sum: number, squares: number): number => {
    const meanDeviation = sum / halfLength
    const mean = valueAt(centres, column) + meanDeviation
    if (statistic === 'mean') {
      return mean
    }
    const variance = (squares - halfLength * meanDeviation * meanDeviation) / (halfLength - 1)
    const tolerance = 1e-12 * valueAt(scales, column)
    if (!(Math.sqrt(Math.max(0, variance)) > tolerance)) {
      if (Math.abs(mean) <= tolerance) {
        return 0
      }
      throw new RangeError(
        `Configuration ${column} is constant and non-zero on a half: its Sharpe ratio is infinite; use statistic 'mean'.`
      )
    }
    return mean / Math.sqrt(variance)
  }

  const combinations = combinationsOf(splits, splits / 2).map(trainingBlocks => {
    const inSampleStatistics: number[] = []
    const outOfSampleStatistics: number[] = []
    for (let column = 0; column < configurations; column += 1) {
      let sum = 0
      let squares = 0
      for (const block of trainingBlocks) {
        sum += valueAt(blockSums[block] ?? [], column)
        squares += valueAt(blockSquares[block] ?? [], column)
      }
      // The testing half J̄ holds every other block: its sums are the totals minus J's.
      inSampleStatistics.push(statisticOf(column, sum, squares))
      outOfSampleStatistics.push(
        statisticOf(
          column,
          valueAt(totalSums, column) - sum,
          valueAt(totalSquares, column) - squares
        )
      )
    }
    let selected = 0
    for (const [column, value] of inSampleStatistics.entries()) {
      if (value > valueAt(inSampleStatistics, selected)) {
        selected = column
      }
    }
    const relativeRank = midrankOf(outOfSampleStatistics, selected) / (configurations + 1)
    return {
      trainingBlocks,
      selected,
      inSample: valueAt(inSampleStatistics, selected),
      outOfSample: valueAt(outOfSampleStatistics, selected),
      relativeRank,
      logit: Math.log(relativeRank / (1 - relativeRank)),
    }
  })

  const count = combinations.length
  let overfit = 0
  let losses = 0
  let meanInSample = 0
  let meanOutOfSample = 0
  for (const combination of combinations) {
    overfit += combination.logit <= 0 ? 1 : 0
    losses += combination.outOfSample < 0 ? 1 : 0
    meanInSample += combination.inSample / count
    meanOutOfSample += combination.outOfSample / count
  }
  let sxx = 0
  let sxy = 0
  for (const { inSample, outOfSample } of combinations) {
    sxx += (inSample - meanInSample) ** 2
    sxy += (inSample - meanInSample) * (outOfSample - meanOutOfSample)
  }
  const slope = sxx > 0 ? sxy / sxx : null
  return {
    probability: overfit / count,
    combinations,
    degradation:
      slope === null ? null : { slope, intercept: meanOutOfSample - slope * meanInSample },
    probabilityOfLoss: losses / count,
    configurations,
    splits,
    blockLength,
    droppedRows,
    statistic,
  }
}
