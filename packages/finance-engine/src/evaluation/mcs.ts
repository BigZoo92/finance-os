/**
 * Model Confidence Set (Hansen, Lunde & Nason, "The Model Confidence Set",
 * Econometrica 79(2), 2011; study 06 §8, design AF-05).
 *
 * Given the losses of m competing forecasters on the same T targets, the MCS
 * at level α is the subset that contains the best model(s) with probability
 * at least 1 − α. Unlike "pick the lowest mean loss", it says how many models
 * the data cannot tell apart: with little evidence the set stays large, and
 * that is the honest answer.
 *
 * Procedure: test H0,M "every model in M has the same expected loss"; if
 * rejected, eliminate the model the statistic singles out and test again.
 * The variances and null distributions come from one stationary block
 * bootstrap of the time indexes (Politis & Romano 1994), applied jointly to
 * all models so their cross-correlation is kept.
 */
import { stationaryBootstrapIndexes } from './bootstrap'
import {
  assertFinite,
  assertNonEmpty,
  assertOpenUnitInterval,
  assertPositiveInteger,
  valueAt,
} from './internal'

/**
 * - `max`: T_max = max_i t_i· with t_i· = d̄_i· / √Var(d̄_i·) and d̄_i· the mean
 *   loss of model i minus the mean loss over M; eliminates argmax_i t_i·.
 * - `range`: T_R = max_{i,j} |t_ij| with t_ij = d̄_ij / √Var(d̄_ij), d̄_ij the
 *   mean loss difference of models i and j; eliminates argmax_i max_j t_ij.
 */
export type ModelConfidenceSetStatistic = 'max' | 'range'

export type ModelConfidenceSetStep = {
  /** Models still in the set when this test ran, ascending. */
  readonly models: readonly number[]
  /** T_max or T_R of that set. */
  readonly statistic: number
  /** Bootstrap p-value of H0,M: #{T*_b ≥ T} / B. */
  readonly pValue: number
  /** The model eliminated after the test. */
  readonly eliminated: number
}

export type ModelConfidenceSet = {
  /** Models whose MCS p-value is ≥ α, ascending: the (1 − α) model confidence set. */
  readonly included: readonly number[]
  /** MCS p-value of each model, by input index (1 for the last model standing). */
  readonly pValues: readonly number[]
  /** Elimination sequence, run to the last model so every p-value is defined. */
  readonly steps: readonly ModelConfidenceSetStep[]
  readonly alpha: number
  readonly statistic: ModelConfidenceSetStatistic
}

/**
 * Model Confidence Set by the elimination algorithm of HLN (2011, §3):
 *
 *   p_{e_k} = max_{i ≤ k} P_{H0,M_i},   M̂*_{1−α} = { i : p_i ≥ α }
 *
 * where e_k is the k-th eliminated model and P_{H0,M_i} the p-value of the
 * equivalence test of the set M_i it was eliminated from. Variances of the
 * mean differences are bootstrap variances, (1/B) Σ_b (d̄*_b − d̄)², and the
 * null distribution of the statistic is that of the recentred bootstrap
 * statistics, as in HLN (2011, §4).
 *
 * `losses[t][i]` is the (negatively oriented) loss of model i on target t,
 * rows in time order. `meanBlockLength` should cover the dependence of the
 * loss differentials (at least h for h-step forecasts issued every period).
 * A model whose loss differential is constant is decided without
 * uncertainty: eliminated at p = 0 when worse, kept when equal. The default α
 * of 10 % is the 90 % MCS that HLN report.
 */
export const modelConfidenceSet = ({
  losses,
  alpha = 0.1,
  statistic = 'max',
  seed,
  replications = 1000,
  meanBlockLength,
}: {
  readonly losses: readonly (readonly number[])[]
  readonly alpha?: number
  readonly statistic?: ModelConfidenceSetStatistic
  readonly seed: number
  readonly replications?: number
  readonly meanBlockLength: number
}): ModelConfidenceSet => {
  assertNonEmpty(losses, 'losses')
  assertOpenUnitInterval(alpha, 'alpha')
  assertPositiveInteger(replications, 'replications')
  const observations = losses.length
  const models = losses[0]?.length ?? 0
  if (models < 2) {
    throw new RangeError(`At least two models are needed (received ${models}).`)
  }
  if (observations < 2) {
    throw new RangeError(`At least two observations are needed (received ${observations}).`)
  }
  let scale = 0
  const means = Array.from({ length: models }, () => 0)
  for (const row of losses) {
    if (row.length !== models) {
      throw new RangeError('Every row of losses must have one value per model.')
    }
    for (const [model, value] of row.entries()) {
      assertFinite(value, 'loss')
      means[model] = valueAt(means, model) + value / observations
      scale = Math.max(scale, Math.abs(value))
    }
  }
  // Below this a mean difference or its standard error is rounding noise.
  const tolerance = 1e-12 * scale

  // Bootstrap mean losses L̄*_{b,i}, one row per replication.
  const bootstrapMeans: number[][] = []
  for (const indexes of stationaryBootstrapIndexes(observations, {
    seed,
    replications,
    meanBlockLength,
  })) {
    const sums = new Float64Array(models)
    for (const index of indexes) {
      const row = losses[index] ?? []
      for (let model = 0; model < models; model += 1) {
        sums[model] = valueAt(sums, model) + valueAt(row, model)
      }
    }
    bootstrapMeans.push(Array.from(sums, sum => sum / observations))
  }

  /** t-statistic of a mean difference with its bootstrap deviations d̄*_b − d̄. */
  const studentize = (difference: number, deviations: readonly number[]) => {
    let variance = 0
    for (const deviation of deviations) {
      variance += (deviation * deviation) / replications
    }
    const standardError = Math.sqrt(variance)
    if (standardError <= tolerance) {
      // Decided without sampling uncertainty.
      const decided =
        Math.abs(difference) <= tolerance ? 0 : Math.sign(difference) * Number.POSITIVE_INFINITY
      return { t: decided, bootstrapT: deviations.map(() => 0) }
    }
    return {
      t: difference / standardError,
      bootstrapT: deviations.map(deviation => deviation / standardError),
    }
  }

  const testMax = (set: readonly number[]) => {
    const setMean = (values: readonly number[]) =>
      set.reduce((total, model) => total + valueAt(values, model), 0) / set.length
    const sampleSetMean = setMean(means)
    const bootstrapSetMeans = bootstrapMeans.map(row => setMean(row))
    let observed = Number.NEGATIVE_INFINITY
    let eliminated = valueAt(set, 0)
    const bootstrapMaxima = Array.from({ length: replications }, () => Number.NEGATIVE_INFINITY)
    for (const model of set) {
      const difference = valueAt(means, model) - sampleSetMean
      const deviations = bootstrapMeans.map(
        (row, replication) =>
          valueAt(row, model) - valueAt(bootstrapSetMeans, replication) - difference
      )
      const { t, bootstrapT } = studentize(difference, deviations)
      if (t > observed) {
        observed = t
        eliminated = model
      }
      for (const [replication, value] of bootstrapT.entries()) {
        bootstrapMaxima[replication] = Math.max(valueAt(bootstrapMaxima, replication), value)
      }
    }
    return { observed, eliminated, bootstrapMaxima }
  }

  const testRange = (set: readonly number[]) => {
    let observed = 0
    const bootstrapMaxima = Array.from({ length: replications }, () => 0)
    const worstAgainstAny = new Map(set.map(model => [model, Number.NEGATIVE_INFINITY]))
    for (const [position, first] of set.entries()) {
      for (const second of set.slice(position + 1)) {
        const difference = valueAt(means, first) - valueAt(means, second)
        const deviations = bootstrapMeans.map(
          row => valueAt(row, first) - valueAt(row, second) - difference
        )
        const { t, bootstrapT } = studentize(difference, deviations)
        observed = Math.max(observed, Math.abs(t))
        // t_ij > 0 when i has the larger loss: track how much worse each model is than any other.
        worstAgainstAny.set(first, Math.max(worstAgainstAny.get(first) ?? t, t))
        worstAgainstAny.set(second, Math.max(worstAgainstAny.get(second) ?? -t, -t))
        for (const [replication, value] of bootstrapT.entries()) {
          bootstrapMaxima[replication] = Math.max(
            valueAt(bootstrapMaxima, replication),
            Math.abs(value)
          )
        }
      }
    }
    let eliminated = valueAt(set, 0)
    for (const model of set) {
      if ((worstAgainstAny.get(model) ?? 0) > (worstAgainstAny.get(eliminated) ?? 0)) {
        eliminated = model
      }
    }
    return { observed, eliminated, bootstrapMaxima }
  }

  const pValues = Array.from({ length: models }, () => 1)
  const steps: ModelConfidenceSetStep[] = []
  let set = Array.from({ length: models }, (_, model) => model)
  let runningMaximum = 0
  while (set.length > 1) {
    const { observed, eliminated, bootstrapMaxima } =
      statistic === 'max' ? testMax(set) : testRange(set)
    // The slack only matters for exact ties, such as 0 ≥ 0 when every model is identical.
    const exceedances = bootstrapMaxima.filter(value => value >= observed - 1e-12).length
    const pValue = exceedances / replications
    runningMaximum = Math.max(runningMaximum, pValue)
    pValues[eliminated] = runningMaximum
    steps.push({ models: set, statistic: observed, pValue, eliminated })
    set = set.filter(model => model !== eliminated)
  }
  return {
    included: pValues.flatMap((pValue, model) => (pValue >= alpha ? [model] : [])),
    pValues,
    steps,
    alpha,
    statistic,
  }
}
