import { describe, expect, it } from 'bun:test'
import {
  bernoulliKlDivergence,
  deflatedSharpeRatio,
  expectedEProcessRounds,
  expectedMaxSharpe,
  minimumTrackRecordLength,
  probabilisticSharpeRatio,
  requiredBinaryForecasts,
  sharpeRatioStatistics,
} from './backtest-stats'

describe('Deflated Sharpe Ratio', () => {
  it('reproduces the worked example of Bailey & López de Prado (2014)', () => {
    // N = 100 trials, V[SR_n] = 1/2 annualised, T = 1250 daily returns,
    // γ3 = −3, γ4 = 10, best annualised SR = 2.5 ⇒ SR*₀ ≈ 0.1132, DSR ≈ 0.9004.
    // Recomputed independently with CPython's statistics.NormalDist:
    // SR*₀ = 0.11317200186513217, DSR = 0.9003968344493902.
    const sharpeVariance = 0.5 / 250
    const benchmark = expectedMaxSharpe({ trials: 100, sharpeVariance })
    expect(benchmark).toBeCloseTo(0.113_172_001_865_132_17, 13)
    const dsr = deflatedSharpeRatio({
      sharpe: 2.5 / Math.sqrt(250),
      observations: 1250,
      trials: 100,
      sharpeVariance,
      skewness: -3,
      kurtosis: 10,
    })
    expect(dsr).toBeCloseTo(0.900_396_834_449_390_2, 12)
    expect(dsr ?? 0).toBeLessThan(0.95)
  })

  it('computes the expected maximum of N standard normal trials (ledger EV-02)', () => {
    // EV-02 quotes 1.58 / 2.53 / 3.26 (the first is 1.5746 before rounding).
    // Full-precision references from CPython's statistics.NormalDist.
    const values = [10, 100, 1000].map(trials => expectedMaxSharpe({ trials, sharpeVariance: 1 }))
    expect(values[0]).toBeCloseTo(1.574_598_301_345_749_9, 12)
    expect(values[1]).toBeCloseTo(2.530_602_893_201_685, 12)
    expect(values[2]).toBeCloseTo(3.255_121_513_652_722_5, 12)
    expect(expectedMaxSharpe({ trials: 1, sharpeVariance: 1 })).toBe(0)
  })
})

describe('Probabilistic Sharpe Ratio', () => {
  it('matches an independent computation', () => {
    // CPython statistics.NormalDist, same formula.
    expect(
      probabilisticSharpeRatio({ sharpe: 0.1, observations: 120, skewness: -0.5, kurtosis: 5 })
    ).toBeCloseTo(0.855_324_810_580_706_6, 12)
    expect(
      probabilisticSharpeRatio({
        sharpe: 0.25,
        observations: 36,
        benchmarkSharpe: 0.05,
        skewness: 0.3,
        kurtosis: 4.2,
      })
    ).toBeCloseTo(0.884_597_810_030_363, 12)
  })

  it('is one half at the benchmark and grows with the track record', () => {
    expect(probabilisticSharpeRatio({ sharpe: 0.2, observations: 60, benchmarkSharpe: 0.2 })).toBe(
      0.5
    )
    const short = probabilisticSharpeRatio({ sharpe: 0.1, observations: 24 }) ?? 0
    const long = probabilisticSharpeRatio({ sharpe: 0.1, observations: 240 }) ?? 0
    expect(long).toBeGreaterThan(short)
  })

  it('penalises negative skewness and fat tails', () => {
    const normal = probabilisticSharpeRatio({ sharpe: 0.15, observations: 120 }) ?? 0
    const crashProne =
      probabilisticSharpeRatio({ sharpe: 0.15, observations: 120, skewness: -2, kurtosis: 12 }) ?? 1
    expect(crashProne).toBeLessThan(normal)
  })

  it('returns null when the moments make the variance factor non-positive', () => {
    expect(
      probabilisticSharpeRatio({ sharpe: 1, observations: 50, skewness: 3, kurtosis: 3 })
    ).toBeNull()
    expect(() => probabilisticSharpeRatio({ sharpe: 0.1, observations: 1 })).toThrow(RangeError)
  })
})

describe('Minimum Track Record Length', () => {
  it('reproduces ledger EV-03 for monthly returns at 95 %', () => {
    const annualToMonthly = (sharpe: number) => sharpe / Math.sqrt(12)
    expect(minimumTrackRecordLength({ sharpe: annualToMonthly(1) })).toBeCloseTo(34.819_293, 5)
    expect(minimumTrackRecordLength({ sharpe: annualToMonthly(0.5) })).toBeCloseTo(132.218_858, 5)
  })

  it('is the track record at which PSR reaches 1 − α', () => {
    const inputs = { sharpe: 0.1, skewness: -0.5, kurtosis: 5, benchmarkSharpe: 0.02 }
    const length = minimumTrackRecordLength({ ...inputs, alpha: 0.05 }) ?? 0
    expect(probabilisticSharpeRatio({ ...inputs, observations: length })).toBeCloseTo(0.95, 12)
  })

  it('is infinite when the Sharpe ratio does not beat the benchmark', () => {
    expect(minimumTrackRecordLength({ sharpe: 0.1, benchmarkSharpe: 0.1 })).toBe(
      Number.POSITIVE_INFINITY
    )
    expect(minimumTrackRecordLength({ sharpe: -0.2 })).toBe(Number.POSITIVE_INFINITY)
  })
})

describe('sharpeRatioStatistics', () => {
  it('computes the per-period Sharpe ratio and moment estimators', () => {
    // Mean 0.01, sample sd √(0.001/4), m2 = 2e-4, m3 = 0, m4 = 6.8e-8.
    const statistics = sharpeRatioStatistics([0.01, 0.02, -0.01, 0.03, 0])
    expect(statistics?.observations).toBe(5)
    expect(statistics?.sharpe).toBeCloseTo(0.01 / Math.sqrt(0.001 / 4), 12)
    expect(statistics?.skewness).toBeCloseTo(0, 12)
    expect(statistics?.kurtosis).toBeCloseTo(1.7, 12)
  })

  it('returns null for short or constant series', () => {
    expect(sharpeRatioStatistics([0.01])).toBeNull()
    expect(sharpeRatioStatistics([0.1, 0.1, 0.1])).toBeNull()
    expect(sharpeRatioStatistics([0, 0, 0, 0])).toBeNull()
  })
})

describe('power for binary forecasts (ledger EV-13)', () => {
  it('needs 617 independent forecasts to detect 55 % against 50 % at α = 5 %, power 80 %', () => {
    // 616.16 before rounding up; the study quotes 616.
    expect(requiredBinaryForecasts({ p0: 0.5, p1: 0.55 })).toBe(617)
    expect(requiredBinaryForecasts({ p0: 0.5, p1: 0.6 })).toBeLessThan(200)
    expect(() => requiredBinaryForecasts({ p0: 0.55, p1: 0.5 })).toThrow(RangeError)
  })

  it('expects ln(1/α)/KL(p1‖p0) rounds for the optimal fixed-bet e-process', () => {
    expect(bernoulliKlDivergence(0.55, 0.5)).toBeCloseTo(0.005_008_366_846_356_888, 15)
    expect(bernoulliKlDivergence(0.5, 0.5)).toBe(0)
    expect(bernoulliKlDivergence(1, 0.5)).toBeCloseTo(Math.LN2, 15)
    expect(expectedEProcessRounds({ p0: 0.5, p1: 0.55 })).toBeCloseTo(598.145_536_350_457_7, 9)
  })
})
