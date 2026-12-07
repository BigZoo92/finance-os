import { describe, expect, it } from 'bun:test'
import { normalQuantile } from './normal'
import { createPrng } from './prng'
import {
  createCusum,
  createEProcess,
  createPredictableBettingEProcess,
  cusumAverageRunLength,
  eBenjaminiHochberg,
  eValueThreshold,
} from './sequential'

const ALPHA = 0.05
const ONE_SIDED_CRITICAL_Z = normalQuantile(1 - ALPHA)

/**
 * Monitors the same simulated streams of paired score differences in [−1, 1]
 * with the default mixture e-process and with a naive fixed-n one-sided z-test
 * recomputed every 10 rounds ("peeking"), plus the same z-test read only once
 * at the final round. Differences are uniform on [−1 + 2μ, 1], with mean μ.
 */
const simulateMonitoring = ({
  seed,
  replications,
  rounds,
  meanDifference,
}: {
  seed: number
  replications: number
  rounds: number
  meanDifference: number
}) => {
  const prng = createPrng(seed)
  let eProcessRejections = 0
  let peekedRejections = 0
  let finalRejections = 0
  for (let replication = 0; replication < replications; replication += 1) {
    const eProcess = createEProcess({ bound: 1 })
    let total = 0
    let totalSquares = 0
    let peekedRejected = false
    let zStatistic = 0
    for (let round = 1; round <= rounds; round += 1) {
      const difference = meanDifference + (1 - meanDifference) * (2 * prng.uniform() - 1)
      eProcess.update(difference)
      total += difference
      totalSquares += difference * difference
      if (round % 10 === 0) {
        const mean = total / round
        const variance = (totalSquares - round * mean * mean) / (round - 1)
        zStatistic = mean / Math.sqrt(variance / round)
        peekedRejected ||= zStatistic > ONE_SIDED_CRITICAL_Z
      }
    }
    eProcessRejections += eProcess.rejectsAt(ALPHA) ? 1 : 0
    peekedRejections += peekedRejected ? 1 : 0
    finalRejections += zStatistic > ONE_SIDED_CRITICAL_Z ? 1 : 0
  }
  return {
    eProcess: eProcessRejections / replications,
    peekedZTest: peekedRejections / replications,
    finalZTest: finalRejections / replications,
  }
}

describe('createEProcess', () => {
  it('starts at 1 and compounds a fixed bet', () => {
    const eProcess = createEProcess({ bound: 1, betFractions: [0.5] })
    expect(eProcess.value).toBe(1)
    expect(eProcess.update(0.4)).toBeCloseTo(1.2, 14)
    expect(eProcess.update(-0.2)).toBeCloseTo(1.08, 14)
    expect(eProcess.logValue).toBeCloseTo(Math.log(1.08), 14)
    expect(eProcess.maxValue).toBeCloseTo(1.2, 14)
    expect(eProcess.rounds).toBe(2)
  })

  it('averages the component wealths with the prior weights', () => {
    const eProcess = createEProcess({ bound: 2, betFractions: [0.5, 0.25], weights: [3, 1] })
    // Bets 0.25 and 0.125 on d = 0.8: wealths 1.2 and 1.1.
    expect(eProcess.update(0.8)).toBeCloseTo((3 * 1.2 + 1.1) / 4, 14)
  })

  it('keeps a sticky rejection once 1/α was reached', () => {
    const eProcess = createEProcess({ bound: 1, betFractions: [0.5] })
    for (let round = 0; round < 8; round += 1) {
      eProcess.update(1)
    }
    expect(eProcess.value).toBeCloseTo(1.5 ** 8, 10)
    expect(eProcess.rejectsAt(ALPHA)).toBe(true)
    eProcess.update(-1)
    eProcess.update(-1)
    expect(eProcess.value).toBeLessThan(1 / ALPHA)
    expect(eProcess.rejectsAt(ALPHA)).toBe(true)
    expect(eProcess.rejectsAt(0.001)).toBe(false)
  })

  it('stays finite in log space over long runs', () => {
    const eProcess = createEProcess({ bound: 1 })
    for (let round = 0; round < 20_000; round += 1) {
      eProcess.update(0.5)
    }
    expect(Number.isFinite(eProcess.logValue)).toBe(true)
    expect(eProcess.logValue).toBeCloseTo(20_000 * Math.log(1.25) - Math.log(8), 6)
    expect(eProcess.value).toBe(Number.POSITIVE_INFINITY)
    expect(eProcess.rejectsAt(1e-12)).toBe(true)
  })

  it('rejects differences outside the bound and invalid bets or weights', () => {
    expect(() => createEProcess({ bound: 1 }).update(1.01)).toThrow(RangeError)
    expect(() => createEProcess({ bound: 1 }).update(Number.NaN)).toThrow(RangeError)
    expect(() => createEProcess({ bound: 0 })).toThrow(RangeError)
    expect(() => createEProcess({ bound: 1, betFractions: [1] })).toThrow(RangeError)
    expect(() => createEProcess({ bound: 1, betFractions: [0.5], weights: [0] })).toThrow(
      RangeError
    )
    expect(() => createEProcess({ bound: 1 }).rejectsAt(1)).toThrow(RangeError)
  })

  it('is anytime-valid under H0 while a peeked fixed-n z-test is not (ledger EV-22)', () => {
    // 400 replications of 1000 rounds with mean difference 0 (the boundary of H0).
    const rates = simulateMonitoring({
      seed: 401,
      replications: 400,
      rounds: 1000,
      meanDifference: 0,
    })
    // Ville: P(ever ≥ 1/α) ≤ α; Monte Carlo sd ≈ 1.1 points.
    expect(rates.eProcess).toBeLessThanOrEqual(ALPHA + 0.02)
    // Read once, the z-test holds its level; read every 10 rounds it does not
    // (the study simulated 37.2 % against 2.8 % for the e-process).
    expect(rates.finalZTest).toBeGreaterThan(0.01)
    expect(rates.finalZTest).toBeLessThan(0.1)
    expect(rates.peekedZTest).toBeGreaterThan(0.25)
    expect(rates.peekedZTest).toBeGreaterThan(5 * rates.eProcess)
  })

  it('rejects with high power under H1', () => {
    const rates = simulateMonitoring({
      seed: 402,
      replications: 400,
      rounds: 1000,
      meanDifference: 0.1,
    })
    expect(rates.eProcess).toBeGreaterThanOrEqual(0.95)
  })
})

describe('createPredictableBettingEProcess', () => {
  const options = {
    alpha: 0.05,
    plannedRounds: 100,
    maxBetFraction: 0.9,
    priorStandardDeviation: 0.05,
  }

  it('keeps false rejections ≤ α under continuous monitoring, even for rare large losses', () => {
    // Mean-zero "steamroller": a loss of the full bound with probability 2 %,
    // a small gain otherwise. Most short samples never see the loss, which is
    // what makes a t-test over-reject; Ville's inequality does not care.
    const streams = 4_000
    let rejected = 0
    let tRejected = 0
    for (let seed = 1; seed <= streams; seed += 1) {
      const prng = createPrng(70_000 + seed)
      const process = createPredictableBettingEProcess(options)
      const values: number[] = []
      for (let round = 0; round < 100; round += 1) {
        const value = prng.uniform() < 0.02 ? -1 : 0.02 / 0.98
        values.push(value)
        process.update(value, 1)
      }
      if (process.rejectsAt(options.alpha)) rejected += 1
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length
      const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 99
      if (variance === 0 ? mean > 0 : mean / Math.sqrt(variance / 100) > ONE_SIDED_CRITICAL_Z) {
        tRejected += 1
      }
    }
    // Upper 99.9 % binomial bound at α = 0.05 with 4 000 streams is ≈ 0.061.
    expect(rejected / streams).toBeLessThan(0.061)
    // The fixed-n z-test, read once, rejects the true null far more often.
    expect(tRejected / streams).toBeGreaterThan(0.1)
  })

  it('bets up to the size the spread allows when the loss bound is tight', () => {
    // Mean 0.03, uniform on [−0.1, 0.16]; the loss can never exceed 0.1.
    let predictable = 0
    let symmetric = 0
    for (let seed = 1; seed <= 200; seed += 1) {
      const prng = createPrng(80_000 + seed)
      const tight = createPredictableBettingEProcess({ ...options, alpha: 0.001 })
      const global = createEProcess({ bound: 1 })
      for (let round = 0; round < 100; round += 1) {
        const value = -0.1 + 0.26 * prng.uniform()
        tight.update(value, 0.1)
        global.update(value)
      }
      if (tight.rejectsAt(0.001)) predictable += 1
      if (global.rejectsAt(0.001)) symmetric += 1
    }
    expect(predictable / 200).toBeGreaterThan(0.5)
    expect(symmetric).toBe(0)
  })

  it('refuses an observation below its predictable bound and stays positive at the bound', () => {
    const process = createPredictableBettingEProcess(options)
    for (let round = 0; round < 50; round += 1) process.update(-0.2, 0.2)
    expect(process.value).toBeGreaterThan(0)
    expect(Number.isFinite(process.logValue)).toBe(true)
    expect(() => process.update(-0.3, 0.2)).toThrow(RangeError)
    expect(() => createPredictableBettingEProcess({ ...options, maxBetFraction: 1 })).toThrow(
      RangeError
    )
    expect(() => createPredictableBettingEProcess({ ...options, plannedRounds: 0 })).toThrow(
      RangeError
    )
  })
})

describe('multiple challengers', () => {
  it('raises the threshold to K/α for family-wise control', () => {
    expect(eValueThreshold({ alpha: 0.05 })).toBe(20)
    expect(eValueThreshold({ alpha: 0.05, challengers: 4 })).toBe(80)
    expect(() => eValueThreshold({ alpha: 0.05, challengers: 0 })).toThrow(RangeError)
  })

  it('applies e-BH with the largest qualifying rank', () => {
    // K = 4, α = 0.1: thresholds 40, 20, 13.3, 10 for ranks 1–4.
    expect(eBenjaminiHochberg({ eValues: [100, 30, 5, 1], alpha: 0.1 })).toEqual([0, 1])
    expect(eBenjaminiHochberg({ eValues: [1, 30, 100, 5], alpha: 0.1 })).toEqual([1, 2])
    // K = 3: rank 1 fails (15 < 30) but rank 3 passes (15 ≥ 10), so all three are rejected.
    expect(eBenjaminiHochberg({ eValues: [15, 15, 15], alpha: 0.1 })).toEqual([0, 1, 2])
    expect(eBenjaminiHochberg({ eValues: [10, 10], alpha: 0.05 })).toEqual([])
    expect(eBenjaminiHochberg({ eValues: [], alpha: 0.05 })).toEqual([])
    expect(() => eBenjaminiHochberg({ eValues: [-1], alpha: 0.05 })).toThrow(RangeError)
  })
})

describe('createCusum', () => {
  it('accumulates standardised exceedances and alarms above h', () => {
    const detector = createCusum()
    const alarms = [0, 0, 3, 3, 3].map(value => detector.update(value))
    expect(alarms).toEqual([false, false, false, false, true])
    expect(detector.statistic).toBeCloseTo(7.5, 14)
    expect(detector.alarmRound).toBe(5)

    const standardised = createCusum({ inControlMean: 1, inControlStandardDeviation: 2 })
    expect([1, 7, 7, 7].map(value => standardised.update(value))).toEqual([
      false,
      false,
      false,
      true,
    ])
  })

  it('keeps the first alarm after the statistic resets', () => {
    const detector = createCusum({ decisionInterval: 1 })
    detector.update(3)
    detector.update(-10)
    expect(detector.statistic).toBe(0)
    expect(detector.alarm).toBe(true)
    expect(detector.alarmRound).toBe(1)
  })

  it('matches Siegmund average run lengths in and out of control', () => {
    const prng = createPrng(403)
    const meanRunLength = (runs: number, shift: number) => {
      let total = 0
      for (let run = 0; run < runs; run += 1) {
        const detector = createCusum()
        while (!detector.update(prng.normal() + shift)) {
          // Feed observations until the first alarm.
        }
        total += detector.rounds
      }
      return total / runs
    }
    // Run lengths are roughly geometric: sd of the mean ≈ 938/√400 ≈ 5 %.
    const inControl = meanRunLength(400, 0)
    expect(Math.abs(inControl / cusumAverageRunLength({ shift: 0 }) - 1)).toBeLessThan(0.2)
    const shifted = meanRunLength(2000, 1)
    expect(Math.abs(shifted / cusumAverageRunLength({ shift: 1 }) - 1)).toBeLessThan(0.1)
  })

  it('reproduces the published Siegmund approximations for k = 0.5, h = 5', () => {
    // Montgomery, Introduction to Statistical Quality Control, §9.1: 938.2 and 10.34.
    expect(cusumAverageRunLength({ shift: 0 })).toBeCloseTo(938.2, 1)
    expect(cusumAverageRunLength({ shift: 1 })).toBeCloseTo(10.34, 2)
    expect(cusumAverageRunLength({ shift: 0.5 })).toBeCloseTo(6.166 ** 2, 10)
    expect(cusumAverageRunLength({ shift: 0.500_000_01 })).toBeCloseTo(6.166 ** 2, 4)
  })
})
