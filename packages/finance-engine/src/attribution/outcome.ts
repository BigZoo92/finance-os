import { pitFromQuantiles } from '../evaluation/calibration'
import { brierScore } from '../evaluation/scoring'
import { quantileAt } from '../forecast/market/distribution'
import type { ReturnDistribution } from '../forecast/market/types'

/**
 * Outcome attribution. A good result does not prove a good forecast and a bad
 * result does not prove a bad one: decision outcomes and forecast quality are
 * decomposed separately, then a postmortem classifies the miss.
 */

// ---------------------------------------------------------------------------
// Decision attribution of one executed (or shadow) action
// ---------------------------------------------------------------------------

export type ActionOutcomeInput = {
  /** EUR committed by the action (positive for a buy, the sold value for a sale). */
  readonly amountEur: number
  /** Amount the policy alone would have committed (neutral sizing). */
  readonly neutralAmountEur: number
  /** Realised simple returns over the evaluation window. */
  readonly instrumentReturn: number
  /** Benchmark of the instrument's asset class (e.g. the broad index fund of the class). */
  readonly classBenchmarkReturn: number
  /** What the money would have earned otherwise (cash, livret or the do-nothing holding). */
  readonly alternativeReturn: number
  /** Return over the window if executed at the decision instant instead of the actual fill. */
  readonly returnIfFilledAtDecision: number
  readonly feesEur: number
  readonly slippageEur: number
  /** Taxes triggered in the chosen wrapper, and in the best eligible alternative wrapper. */
  readonly taxEur: number
  readonly taxInAlternativeWrapperEur: number
  /** A sale: gains come from avoiding the instrument, so the signs flip. */
  readonly side: 'BUY' | 'SELL'
}

export type ActionAttribution = {
  readonly totalEur: number
  readonly selectionEur: number
  readonly allocationEur: number
  readonly sizingEur: number
  readonly timingEur: number
  readonly wrapperTaxEur: number
  readonly feesEur: number
  readonly slippageEur: number
  readonly residualEur: number
}

/**
 * Value added versus the alternative, split into: selection (instrument vs
 * its class benchmark), allocation (class vs alternative), sizing (amount
 * beyond the neutral one), timing (actual fill vs decision instant),
 * wrapper/tax (tax paid vs the alternative wrapper), fees and slippage.
 * The parts sum to the total by construction (residual reported).
 */
export const attributeAction = (input: ActionOutcomeInput): ActionAttribution => {
  const sign = input.side === 'BUY' ? 1 : -1
  const amount = input.amountEur
  const excess = sign * (input.instrumentReturn - input.alternativeReturn)
  const gross = amount * excess
  const selection =
    sign * input.neutralAmountEur * (input.instrumentReturn - input.classBenchmarkReturn)
  const allocation =
    sign * input.neutralAmountEur * (input.classBenchmarkReturn - input.alternativeReturn)
  const sizing = (amount - input.neutralAmountEur) * excess
  const timing = sign * amount * (input.instrumentReturn - input.returnIfFilledAtDecision)
  const wrapperTax = input.taxInAlternativeWrapperEur - input.taxEur
  const total = gross - input.feesEur - input.slippageEur + wrapperTax
  const explained = selection + allocation + sizing + wrapperTax - input.feesEur - input.slippageEur
  return {
    totalEur: total,
    selectionEur: selection,
    allocationEur: allocation,
    sizingEur: sizing,
    // Timing is informative (what the delay cost); it is already inside the realised return.
    timingEur: timing,
    wrapperTaxEur: wrapperTax,
    feesEur: -input.feesEur,
    slippageEur: -input.slippageEur,
    residualEur: total - explained,
  }
}

// ---------------------------------------------------------------------------
// Forecast attribution
// ---------------------------------------------------------------------------

export type ForecastAttribution = {
  readonly pit: number
  /** Did the median's sign match the realised sign? */
  readonly directionHit: boolean
  readonly brierPositive: number
  /** |median − realised| in units of the forecast standard deviation. */
  readonly magnitudeError: number
  /** log(realised variance / forecast variance): > 0 the forecast was too narrow. */
  readonly volatilityLogRatio: number | null
  readonly tailMiss: 'lower' | 'upper' | null
  readonly regimeChanged: boolean | null
}

export const attributeForecast = (input: {
  readonly distribution: ReturnDistribution
  readonly realisedReturn: number
  readonly realisedVariance: number | null
  readonly forecastLogVariance: number | null
  readonly regimeAtIssue: string | null
  readonly regimeAtResolution: string | null
}): ForecastAttribution => {
  const { distribution, realisedReturn } = input
  const median = quantileAt(distribution, 0.5)
  const pit = pitFromQuantiles({
    levels: distribution.levels,
    quantiles: distribution.quantiles,
    outcome: realisedReturn,
  })
  return {
    pit,
    directionHit: Math.sign(median) === Math.sign(realisedReturn),
    brierPositive: brierScore(distribution.probPositive, realisedReturn > 0 ? 1 : 0),
    magnitudeError:
      distribution.stdev > 0 ? Math.abs(median - realisedReturn) / distribution.stdev : 0,
    volatilityLogRatio:
      input.realisedVariance &&
      input.forecastLogVariance &&
      input.realisedVariance > 0 &&
      input.forecastLogVariance > 0
        ? Math.log(input.realisedVariance / input.forecastLogVariance)
        : null,
    tailMiss: pit < 0.025 ? 'lower' : pit > 0.975 ? 'upper' : null,
    regimeChanged:
      input.regimeAtIssue === null || input.regimeAtResolution === null
        ? null
        : input.regimeAtIssue !== input.regimeAtResolution,
  }
}
