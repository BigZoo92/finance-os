import { describe, expect, it } from 'bun:test'
import {
  compareForecasters,
  comparisonScale,
  empiricalQuantile,
  forecastEwmaResiduals,
  forecastTrailingQuantiles,
  scoreQuantileForecast,
  type MonthlyTotal,
} from './household-flows'

const months = (totals: number[]): MonthlyTotal[] =>
  totals.map((total, index) => ({
    month: `2025-${String(index + 1).padStart(2, '0')}`,
    total,
  }))

describe('household flow forecasts', () => {
  it('interpolates empirical quantiles', () => {
    expect(empiricalQuantile([1, 2, 3, 4, 5], 0.5)).toBe(3)
    expect(empiricalQuantile([1, 2, 3, 4], 0.5)).toBe(2.5)
    expect(empiricalQuantile([10], 0.9)).toBe(10)
  })

  it('abstains without enough complete months', () => {
    expect(forecastTrailingQuantiles(months([1, 2, 3]))).toMatchObject({
      status: 'abstained',
      code: 'INSUFFICIENT_EVIDENCE',
    })
    expect(forecastEwmaResiduals(months([1, 2, 3, 4, 5, 6, 7, 8])).status).toBe('abstained')
  })

  it('uses only the last 12 months for the reference, whatever the input order', () => {
    const history = months([
      9_000, 9_000, 9_000, 1_000, 1_100, 1_200, 1_300, 1_400, 1_500, 1_600, 1_700, 1_800, 1_900,
      2_000, 2_100,
    ])
    const shuffled = [...history].reverse()
    const forecast = forecastTrailingQuantiles(shuffled)
    expect(forecast.status).toBe('issued')
    if (forecast.status !== 'issued') return
    // The three 9 000 months fell out of the 12-month window.
    expect(forecast.quantiles.at(-1)).toBeLessThan(2_100)
    expect(forecast.quantiles).toEqual([...forecast.quantiles].sort((left, right) => left - right))
  })

  it('keeps challenger quantiles non-negative and non-decreasing', () => {
    const forecast = forecastEwmaResiduals(
      months([100, 2_000, 50, 1_800, 30, 2_200, 80, 1_900, 60, 2_100])
    )
    expect(forecast.status).toBe('issued')
    if (forecast.status !== 'issued') return
    expect(forecast.quantiles.every(value => value >= 0)).toBe(true)
    expect(forecast.quantiles).toEqual([...forecast.quantiles].sort((left, right) => left - right))
  })

  it('scores a quantile forecast with CRPS, median pinball and 90 % coverage', () => {
    const levels = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95]
    const quantiles = [800, 850, 900, 1_000, 1_100, 1_150, 1_200]
    const inside = scoreQuantileForecast({ levels, quantiles, outcome: 1_000 })
    const outside = scoreQuantileForecast({ levels, quantiles, outcome: 2_000 })
    expect(inside.covered90).toBe(1)
    expect(outside.covered90).toBe(0)
    expect(inside.crps).toBeLessThan(outside.crps)
    expect(inside.pinballMedian).toBe(0)
    expect(comparisonScale(quantiles)).toBe(100)
  })
})

describe('sequential comparison', () => {
  it('claims nothing when the challenger is no better', () => {
    const rounds = Array.from({ length: 200 }, (_, index) => ({
      referenceCrps: 100,
      challengerCrps: index % 2 === 0 ? 90 : 110,
      scale: 50,
    }))
    const result = compareForecasters(rounds)
    expect(result.status).toBe('NO_DEMONSTRATED_EDGE')
    expect(result.meanScaledImprovement).toBe(0)
  })

  it('demonstrates an edge only after enough consistently better rounds', () => {
    const better = { referenceCrps: 100, challengerCrps: 60, scale: 50 }
    expect(compareForecasters([better, better, better]).status).toBe('NO_DEMONSTRATED_EDGE')
    expect(compareForecasters(Array.from({ length: 60 }, () => better)).status).toBe(
      'EDGE_DEMONSTRATED'
    )
  })

  it('clips extreme rounds so one outlier month cannot decide', () => {
    const outlier = { referenceCrps: 10_000, challengerCrps: 0, scale: 10 }
    const result = compareForecasters([outlier])
    expect(result.meanScaledImprovement).toBe(1)
    expect(result.status).toBe('NO_DEMONSTRATED_EDGE')
  })
})
