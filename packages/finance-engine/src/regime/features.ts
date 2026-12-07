/**
 * Regime features (alphafabric/01_DESIGN.md §2, regime engine). Every series
 * is read through a `PointInTimePanel`, so a value at a date only uses records
 * known at the panel's cutoff, and each value at index t only uses inputs at
 * dates ≤ t: the feature history is a prefix-stable function of the panel.
 *
 * Calendar: the sessions of the reference instrument (or, without a fresh
 * reference, the union of the configured macro series' dates). Instruments
 * and series are joined as of each calendar date and count as missing beyond
 * `maxStalenessDays`. Prices are total-return levels rebuilt by the panel from
 * closes and corporate events, never provider-adjusted closes.
 *
 * Missing inputs give NaN internally and `value: null` in `RegimeFeature`:
 * nothing is interpolated or invented.
 */
import type { PointInTimePanel } from '../market/panel'
import type { IsoDate, MarketInstrument } from '../market/types'
import {
  REGIME_WINDOWS,
  TRADING_SESSIONS_PER_YEAR,
  type RegimeConfig,
  type RegimeFeatureId,
} from './config'
import { dayNumber, midRankPercentile } from './internal'
import type { RegimeDimension, RegimeFeature } from './types'

/**
 * Feature definitions, in output order (r_t: daily log total return of the
 * reference, L_t: its total-return level):
 * - `volatility.realised_21`: √(252 · mean of r² over 21 sessions) (zero-mean realised volatility);
 * - `volatility.vol_of_vol_63`: sample deviation of ln(realised_21) over 63 sessions;
 * - `volatility.implied`: implied-volatility index level (VIX);
 * - `correlation.average_pairwise_63`: mean over universe pairs of the Pearson
 *   correlation of simple returns over 63 sessions (a pair needs ≥ 48 joint returns);
 * - `trend.momentum_12_1`: L_{t−21} / L_{t−252} − 1;
 * - `trend.price_vs_sma_200`: L_t / mean(L over 200 sessions) − 1;
 * - `trend.drawdown_252`: L_t / max(L over 252 sessions) − 1 (≤ 0);
 * - `breadth.share_above_sma_200`: share of the universe whose level is above its 200-session mean;
 * - `rates.short_rate`, `rates.short_rate_change_63`: €STR level and its change over 63 sessions;
 * - `yield_curve.slope_10y_2y`: 10-year minus 2-year yield;
 * - `credit.high_yield_oas`: high-yield option-adjusted spread level (its
 *   percentile is the feature's `percentile`);
 * - `fx.realised_vol_21`: realised volatility of the FX pair over 21 fixings, annualised with 252.
 */
export const REGIME_FEATURE_DEFINITIONS: ReadonlyArray<{
  readonly id: RegimeFeatureId
  readonly dimension: RegimeDimension
}> = [
  { id: 'volatility.realised_21', dimension: 'volatility' },
  { id: 'volatility.vol_of_vol_63', dimension: 'volatility' },
  { id: 'volatility.implied', dimension: 'volatility' },
  { id: 'correlation.average_pairwise_63', dimension: 'correlation' },
  { id: 'trend.momentum_12_1', dimension: 'trend' },
  { id: 'trend.price_vs_sma_200', dimension: 'trend' },
  { id: 'trend.drawdown_252', dimension: 'trend' },
  { id: 'breadth.share_above_sma_200', dimension: 'breadth' },
  { id: 'rates.short_rate', dimension: 'rates' },
  { id: 'rates.short_rate_change_63', dimension: 'rates' },
  { id: 'yield_curve.slope_10y_2y', dimension: 'yield_curve' },
  { id: 'credit.high_yield_oas', dimension: 'credit' },
  { id: 'fx.realised_vol_21', dimension: 'fx' },
]

/**
 * Dimensions this engine computes. Liquidity, inflation, macro surprise,
 * systemic and geopolitical stress have no model yet and are never reported,
 * neither as values nor as missing.
 */
export const MODELLED_REGIME_DIMENSIONS: readonly RegimeDimension[] = [
  ...new Set(REGIME_FEATURE_DEFINITIONS.map(definition => definition.dimension)),
]

export type RegimeFeatureFrame = {
  /** Calendar dates, ascending, all ≤ the cutoff date. */
  readonly dates: readonly IsoDate[]
  /** Feature values aligned on `dates`; NaN = missing at that date. */
  readonly values: Readonly<Record<RegimeFeatureId, Float64Array>>
  readonly referenceInstrumentId: string | null
  /** Daily log total returns of the reference on `dates` (NaN at index 0); null without reference. */
  readonly referenceLogReturns: Float64Array | null
  /** Universe instruments with a usable total-return history at the cutoff. */
  readonly universeIds: readonly string[]
  /** The last calendar date is older than `maxStalenessDays` at the cutoff. */
  readonly stale: boolean
}

type LevelSeries = {
  readonly dates: readonly IsoDate[]
  readonly days: Int32Array
  /** Total-return level, 1 at the first session. */
  readonly levels: Float64Array
}

/** Total-return level of an instrument on its own sessions, or null without two sessions. */
const totalReturnLevels = (panel: PointInTimePanel, id: string): LevelSeries | null => {
  const closes = panel.closes(id)
  const returns = panel.totalReturns(id)
  const first = closes.dates[0]
  if (first === undefined || returns.dates.length === 0) return null
  const dates: IsoDate[] = [first]
  const levels: number[] = [1]
  let level = 1
  for (let index = 0; index < returns.dates.length; index += 1) {
    const gross = 1 + (returns.values[index] as number)
    // A total loss (delisting without payment) ends the usable history.
    if (!(gross > 0) || !Number.isFinite(gross)) break
    level *= gross
    dates.push(returns.dates[index] as IsoDate)
    levels.push(level)
  }
  if (dates.length < 2) return null
  return { dates, days: Int32Array.from(dates, dayNumber), levels: Float64Array.from(levels) }
}

/**
 * For each calendar day, the index of the last source day ≤ it, or −1 when
 * there is none or it is older than `maxStaleness` days.
 */
const asOfIndexes = (
  calendarDays: Int32Array,
  sourceDays: Int32Array,
  maxStaleness: number
): Int32Array => {
  const result = new Int32Array(calendarDays.length).fill(-1)
  let source = -1
  for (let index = 0; index < calendarDays.length; index += 1) {
    const day = calendarDays[index] as number
    while (source + 1 < sourceDays.length && (sourceDays[source + 1] as number) <= day) source += 1
    if (source >= 0 && day - (sourceDays[source] as number) <= maxStaleness) result[index] = source
  }
  return result
}

const alignAsOf = (
  calendarDays: Int32Array,
  sourceDays: Int32Array,
  sourceValues: Float64Array,
  maxStaleness: number
): Float64Array => {
  const indexes = asOfIndexes(calendarDays, sourceDays, maxStaleness)
  const result = new Float64Array(calendarDays.length).fill(Number.NaN)
  for (let index = 0; index < indexes.length; index += 1) {
    const source = indexes[index] as number
    if (source >= 0) result[index] = sourceValues[source] as number
  }
  return result
}

const nanSeries = (length: number) => new Float64Array(length).fill(Number.NaN)

/** Annualised zero-mean realised volatility over `window` log returns ending at each index. */
const realisedVolatility = (logReturns: Float64Array, window: number): Float64Array => {
  const result = nanSeries(logReturns.length)
  for (let end = window - 1; end < logReturns.length; end += 1) {
    let sum = 0
    let valid = true
    for (let index = end - window + 1; index <= end; index += 1) {
      const value = logReturns[index] as number
      if (Number.isNaN(value)) {
        valid = false
        break
      }
      sum += value * value
    }
    if (valid) result[end] = Math.sqrt((TRADING_SESSIONS_PER_YEAR * sum) / window)
  }
  return result
}

/** Sample standard deviation of log(volatility) over `window` indexes ending at each index. */
const logVolatilityDispersion = (volatility: Float64Array, window: number): Float64Array => {
  const result = nanSeries(volatility.length)
  for (let end = window - 1; end < volatility.length; end += 1) {
    let sum = 0
    let valid = true
    for (let index = end - window + 1; index <= end; index += 1) {
      const value = volatility[index] as number
      if (!(value > 0)) {
        valid = false
        break
      }
      sum += Math.log(value)
    }
    if (!valid) continue
    const mean = sum / window
    let squares = 0
    for (let index = end - window + 1; index <= end; index += 1) {
      const deviation = Math.log(volatility[index] as number) - mean
      squares += deviation * deviation
    }
    result[end] = Math.sqrt(squares / (window - 1))
  }
  return result
}

/** level / mean(level over the last `window` indexes) − 1, from prefix sums. */
const relativeToMovingAverage = (levels: Float64Array, window: number): Float64Array => {
  const result = nanSeries(levels.length)
  const prefix = new Float64Array(levels.length + 1)
  for (let index = 0; index < levels.length; index += 1) {
    prefix[index + 1] = (prefix[index] as number) + (levels[index] as number)
  }
  for (let end = window - 1; end < levels.length; end += 1) {
    const mean = ((prefix[end + 1] as number) - (prefix[end + 1 - window] as number)) / window
    result[end] = (levels[end] as number) / mean - 1
  }
  return result
}

/** Pearson correlations of every pair of columns over a rolling window, averaged per date. */
const averagePairwiseCorrelation = (
  returns: readonly Float64Array[],
  window: number,
  minInstruments: number
): Float64Array => {
  const length = returns[0]?.length ?? 0
  const result = nanSeries(length)
  if (returns.length < 2) return result
  const minJoint = Math.ceil(0.75 * window)
  const sums = new Float64Array(length)
  const pairs = new Int32Array(length)
  // An instrument counts at a date when it has enough returns in the window.
  const present = new Int32Array(length)
  for (const column of returns) {
    let count = 0
    for (let index = 0; index < length; index += 1) {
      if (!Number.isNaN(column[index])) count += 1
      if (index >= window && !Number.isNaN(column[index - window])) count -= 1
      if (count >= minJoint) present[index] = (present[index] as number) + 1
    }
  }
  for (let first = 0; first < returns.length; first += 1) {
    const x = returns[first] as Float64Array
    for (let second = first + 1; second < returns.length; second += 1) {
      const y = returns[second] as Float64Array
      let n = 0
      let sx = 0
      let sy = 0
      let sxx = 0
      let syy = 0
      let sxy = 0
      for (let index = 0; index < length; index += 1) {
        const xi = x[index] as number
        const yi = y[index] as number
        if (!Number.isNaN(xi) && !Number.isNaN(yi)) {
          n += 1
          sx += xi
          sy += yi
          sxx += xi * xi
          syy += yi * yi
          sxy += xi * yi
        }
        if (index >= window) {
          const xo = x[index - window] as number
          const yo = y[index - window] as number
          if (!Number.isNaN(xo) && !Number.isNaN(yo)) {
            n -= 1
            sx -= xo
            sy -= yo
            sxx -= xo * xo
            syy -= yo * yo
            sxy -= xo * yo
          }
        }
        if (n < minJoint) continue
        const varianceX = sxx - (sx * sx) / n
        const varianceY = syy - (sy * sy) / n
        if (!(varianceX > 0 && varianceY > 0)) continue
        const correlation = (sxy - (sx * sy) / n) / Math.sqrt(varianceX * varianceY)
        sums[index] = (sums[index] as number) + Math.max(-1, Math.min(1, correlation))
        pairs[index] = (pairs[index] as number) + 1
      }
    }
  }
  for (let index = 0; index < length; index += 1) {
    if ((present[index] as number) >= minInstruments && (pairs[index] as number) > 0) {
      result[index] = (sums[index] as number) / (pairs[index] as number)
    }
  }
  return result
}

const pickReference = (
  config: RegimeConfig,
  universe: ReadonlyArray<{ instrument: MarketInstrument; series: LevelSeries }>
): string | null => {
  if (config.referenceInstrumentId !== null) return config.referenceInstrumentId
  const longest = (rows: typeof universe) => {
    let best: (typeof universe)[number] | null = null
    for (const row of rows) {
      if (!best || row.series.levels.length > best.series.levels.length) best = row
    }
    return best?.instrument.id ?? null
  }
  const equity = universe.filter(row => row.instrument.assetClass === 'equity')
  return longest(equity.filter(row => row.instrument.isBroadIndex)) ?? longest(equity)
}

/** Computes every regime feature series on the calendar of the panel. */
export const computeRegimeFeatures = (
  panel: PointInTimePanel,
  config: RegimeConfig
): RegimeFeatureFrame => {
  const cutoffDay = dayNumber(panel.cutoffDate)
  const staleness = config.maxStalenessDays

  // Universe, sorted by id so that every loop runs in a canonical order.
  const universeIds = [...(config.universeIds ?? panel.instruments().map(row => row.id))].sort()
  const universe: Array<{ instrument: MarketInstrument; series: LevelSeries }> = []
  for (const id of new Set(universeIds)) {
    const instrument = panel.instrument(id)
    const series = instrument ? totalReturnLevels(panel, id) : null
    if (instrument && series) universe.push({ instrument, series })
  }

  // Reference: must exist and be fresh at the cutoff.
  const referenceId = pickReference(config, universe)
  const referenceSeries =
    referenceId === null
      ? null
      : (universe.find(row => row.instrument.id === referenceId)?.series ??
        (panel.instrument(referenceId) ? totalReturnLevels(panel, referenceId) : null))
  const reference =
    referenceSeries && cutoffDay - (referenceSeries.days.at(-1) as number) <= staleness
      ? referenceSeries
      : null

  const ids = config.seriesIds
  const macro = {
    shortRate: panel.series(ids.shortRate),
    yield2y: panel.series(ids.yield2y),
    yield10y: panel.series(ids.yield10y),
    highYieldSpread: panel.series(ids.highYieldSpread),
    impliedVolatility: panel.series(ids.impliedVolatility),
    fx: panel.fx(config.fxPair.base, config.fxPair.quote),
  }

  // A series period can be dated after the cutoff date (a scheduled value); it never joins the calendar.
  const dates: readonly IsoDate[] = reference
    ? reference.dates
    : [...new Set(Object.values(macro).flatMap(series => series.dates))]
        .filter(date => date <= panel.cutoffDate)
        .sort()
  const length = dates.length
  const days = Int32Array.from(dates, dayNumber)
  const values = Object.fromEntries(
    REGIME_FEATURE_DEFINITIONS.map(definition => [definition.id, nanSeries(length)])
  ) as Record<RegimeFeatureId, Float64Array>

  let referenceLogReturns: Float64Array | null = null
  if (reference) {
    const levels = reference.levels
    const logReturns = nanSeries(length)
    for (let index = 1; index < length; index += 1) {
      logReturns[index] = Math.log((levels[index] as number) / (levels[index - 1] as number))
    }
    referenceLogReturns = logReturns
    const volatility = realisedVolatility(logReturns, REGIME_WINDOWS.realisedVolatility)
    values['volatility.realised_21'] = volatility
    values['volatility.vol_of_vol_63'] = logVolatilityDispersion(
      volatility,
      REGIME_WINDOWS.volatilityOfVolatility
    )
    const momentum = values['trend.momentum_12_1']
    for (let index = REGIME_WINDOWS.momentumLookback; index < length; index += 1) {
      momentum[index] =
        (levels[index - REGIME_WINDOWS.momentumSkip] as number) /
          (levels[index - REGIME_WINDOWS.momentumLookback] as number) -
        1
    }
    values['trend.price_vs_sma_200'] = relativeToMovingAverage(levels, REGIME_WINDOWS.movingAverage)
    const drawdown = values['trend.drawdown_252']
    for (let index = REGIME_WINDOWS.drawdown - 1; index < length; index += 1) {
      let high = 0
      for (let back = index - REGIME_WINDOWS.drawdown + 1; back <= index; back += 1) {
        high = Math.max(high, levels[back] as number)
      }
      drawdown[index] = (levels[index] as number) / high - 1
    }
  }

  // Correlation and breadth over the universe, joined as of each calendar date.
  const alignedReturns: Float64Array[] = []
  const breadthColumns: Float64Array[] = []
  for (const { series } of universe) {
    const level = alignAsOf(days, series.days, series.levels, staleness)
    const returns = nanSeries(length)
    for (let index = 1; index < length; index += 1) {
      const current = level[index] as number
      const previous = level[index - 1] as number
      if (!Number.isNaN(current) && !Number.isNaN(previous)) returns[index] = current / previous - 1
    }
    alignedReturns.push(returns)
    const relative = relativeToMovingAverage(series.levels, REGIME_WINDOWS.movingAverage)
    const above = relative.map(value => (Number.isNaN(value) ? Number.NaN : value > 0 ? 1 : 0))
    breadthColumns.push(alignAsOf(days, series.days, above, staleness))
  }
  values['correlation.average_pairwise_63'] = averagePairwiseCorrelation(
    alignedReturns,
    REGIME_WINDOWS.correlation,
    config.minUniverseInstruments
  )
  const breadth = values['breadth.share_above_sma_200']
  for (let index = 0; index < length; index += 1) {
    let count = 0
    let above = 0
    for (const column of breadthColumns) {
      const value = column[index] as number
      if (Number.isNaN(value)) continue
      count += 1
      above += value
    }
    if (count >= config.minUniverseInstruments) breadth[index] = above / count
  }

  // Macro series, as of each calendar date.
  const asOf = (series: { dates: readonly IsoDate[]; values: Float64Array }) =>
    alignAsOf(days, Int32Array.from(series.dates, dayNumber), series.values, staleness)
  const shortRate = asOf(macro.shortRate)
  values['rates.short_rate'] = shortRate
  const rateChange = values['rates.short_rate_change_63']
  for (let index = REGIME_WINDOWS.rateChange; index < length; index += 1) {
    rateChange[index] =
      (shortRate[index] as number) - (shortRate[index - REGIME_WINDOWS.rateChange] as number)
  }
  const yield2y = asOf(macro.yield2y)
  const yield10y = asOf(macro.yield10y)
  const slope = values['yield_curve.slope_10y_2y']
  for (let index = 0; index < length; index += 1) {
    slope[index] = (yield10y[index] as number) - (yield2y[index] as number)
  }
  values['credit.high_yield_oas'] = asOf(macro.highYieldSpread)
  values['volatility.implied'] = asOf(macro.impliedVolatility)
  const fxLogReturns = nanSeries(macro.fx.values.length)
  for (let index = 1; index < macro.fx.values.length; index += 1) {
    fxLogReturns[index] = Math.log(
      (macro.fx.values[index] as number) / (macro.fx.values[index - 1] as number)
    )
  }
  values['fx.realised_vol_21'] = asOf({
    dates: macro.fx.dates,
    values: realisedVolatility(fxLogReturns, REGIME_WINDOWS.fxVolatility),
  })

  const lastDay = days.at(-1)
  return {
    dates,
    values,
    referenceInstrumentId: reference ? referenceId : null,
    referenceLogReturns,
    universeIds: universe.map(row => row.instrument.id),
    stale: lastDay === undefined || cutoffDay - lastDay > staleness,
  }
}

/** The feature vector at the last calendar date, with its percentile in its own history. */
export const latestRegimeFeatures = (frame: RegimeFeatureFrame): RegimeFeature[] => {
  const last = frame.dates.length - 1
  return REGIME_FEATURE_DEFINITIONS.map(({ id, dimension }) => {
    const series = frame.values[id]
    const value = last >= 0 && !frame.stale ? (series[last] as number) : Number.NaN
    if (Number.isNaN(value)) return { dimension, id, value: null, percentile: null }
    return { dimension, id, value, percentile: midRankPercentile(series, last + 1, value) }
  })
}

/** Modelled dimensions none of whose features has a value. */
export const missingRegimeDimensions = (features: readonly RegimeFeature[]): RegimeDimension[] =>
  MODELLED_REGIME_DIMENSIONS.filter(dimension =>
    features.every(feature => feature.dimension !== dimension || feature.value === null)
  )
