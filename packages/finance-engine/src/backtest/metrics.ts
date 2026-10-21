/**
 * Portfolio performance metrics from a valuation series with external cash
 * flows. Returns are time-weighted (flows assumed at the start of each
 * period), so contributions never look like performance.
 */

export type ValuationPoint = {
  readonly date: string
  readonly valueEur: number
  /** Cumulative external flows (deposits − withdrawals) up to this date. */
  readonly cumulativeExternalFlowsEur: number
}

export type PerformanceMetrics = {
  readonly periods: number
  readonly years: number
  readonly totalReturn: number
  readonly cagr: number | null
  readonly volatility: number | null
  readonly sharpe: number | null
  readonly sortino: number | null
  readonly maxDrawdown: number
  readonly calmar: number | null
  /** Mean of the worst 5 % of period returns (negative for losses). */
  readonly expectedShortfall95: number | null
  readonly periodReturns: readonly number[]
}

export const timeWeightedReturns = (points: readonly ValuationPoint[]) => {
  const returns: number[] = []
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1] as ValuationPoint
    const current = points[index] as ValuationPoint
    const flow = current.cumulativeExternalFlowsEur - previous.cumulativeExternalFlowsEur
    const base = previous.valueEur + flow
    returns.push(base > 0 ? current.valueEur / base - 1 : 0)
  }
  return returns
}

/**
 * Metrics of a valuation series sampled `periodsPerYear` times a year
 * (12 for month-ends). `riskFreePerPeriod` is the risk-free return of each
 * period (same length as the returns), or a constant.
 */
export const performanceMetrics = (
  points: readonly ValuationPoint[],
  periodsPerYear: number,
  riskFreePerPeriod: number | readonly number[] = 0
): PerformanceMetrics => {
  const returns = timeWeightedReturns(points)
  const count = returns.length
  const riskFree = (index: number) =>
    typeof riskFreePerPeriod === 'number' ? riskFreePerPeriod : (riskFreePerPeriod[index] ?? 0)
  let growth = 1
  let peak = 1
  let maxDrawdown = 0
  for (const value of returns) {
    growth *= 1 + value
    peak = Math.max(peak, growth)
    maxDrawdown = Math.min(maxDrawdown, growth / peak - 1)
  }
  const years = count / periodsPerYear
  const cagr = years > 0 && growth > 0 ? growth ** (1 / years) - 1 : null
  if (count < 2) {
    return {
      periods: count,
      years,
      totalReturn: growth - 1,
      cagr,
      volatility: null,
      sharpe: null,
      sortino: null,
      maxDrawdown,
      calmar: null,
      expectedShortfall95: null,
      periodReturns: returns,
    }
  }
  const mean = returns.reduce((sum, value) => sum + value, 0) / count
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (count - 1)
  const excess = returns.map((value, index) => value - riskFree(index))
  const excessMean = excess.reduce((sum, value) => sum + value, 0) / count
  const excessSd = Math.sqrt(
    excess.reduce((sum, value) => sum + (value - excessMean) ** 2, 0) / (count - 1)
  )
  const downside = Math.sqrt(
    excess.reduce((sum, value) => sum + Math.min(0, value) ** 2, 0) / count
  )
  const sorted = [...returns].sort((a, b) => a - b)
  const tail = Math.max(1, Math.floor(count * 0.05))
  const expectedShortfall95 = sorted.slice(0, tail).reduce((sum, value) => sum + value, 0) / tail
  return {
    periods: count,
    years,
    totalReturn: growth - 1,
    cagr,
    volatility: Math.sqrt(variance * periodsPerYear),
    sharpe: excessSd > 0 ? (excessMean / excessSd) * Math.sqrt(periodsPerYear) : null,
    sortino: downside > 0 ? (excessMean / downside) * Math.sqrt(periodsPerYear) : null,
    maxDrawdown,
    calmar: cagr !== null && maxDrawdown < 0 ? cagr / -maxDrawdown : null,
    expectedShortfall95,
    periodReturns: returns,
  }
}
