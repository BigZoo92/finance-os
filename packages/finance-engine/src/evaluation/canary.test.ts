import { describe, expect, it } from 'bun:test'
import { expectedEProcessRounds } from './backtest-stats'
import { corpReliabilityDiagram } from './calibration'
import { CANARY_SCORE_BOUND, createHitRateCanary, expectedDetectionRounds } from './canary'
import { createPrng } from './prng'
import type { BinaryOutcome } from './scoring'
import { createEProcess } from './sequential'

const ALPHA = 0.05
const THEORY = expectedDetectionRounds({ hitRate: 0.55, alpha: ALPHA })

/**
 * Runs consecutive detection episodes on one canary stream. Each round goes
 * through the scoring chain under test: `resolve` plays the oracle (it returns
 * the resolution of the event the canary called), the chain scores the call
 * against it, and the e-process consumes hit − ½. An episode ends at the first
 * round where the e-process reaches 1/α, or undetected after `maxRounds`.
 */
const runDetectionEpisodes = ({
  seed,
  episodes,
  maxRounds,
  strategy = 'optimal-fixed-bet',
  resolve,
}: {
  seed: number
  episodes: number
  maxRounds: number
  strategy?: 'optimal-fixed-bet' | 'default-mixture'
  resolve: (outcome: BinaryOutcome) => BinaryOutcome
}) => {
  const canary = createHitRateCanary({ seed, hitRate: 0.55 })
  const delays: number[] = []
  let undetected = 0
  for (let episode = 0; episode < episodes; episode += 1) {
    const eProcess =
      strategy === 'optimal-fixed-bet'
        ? createEProcess({
            bound: CANARY_SCORE_BOUND,
            betFractions: [canary.optimalBetFraction],
          })
        : createEProcess({ bound: CANARY_SCORE_BOUND })
    while (!eProcess.rejectsAt(ALPHA) && eProcess.rounds < maxRounds) {
      const round = canary.next()
      const resolution = resolve(round.outcome)
      eProcess.update((round.call === resolution ? 1 : 0) - 0.5)
    }
    if (eProcess.rejectsAt(ALPHA)) {
      delays.push(eProcess.rounds)
    } else {
      undetected += 1
    }
  }
  const meanDelay = delays.reduce((total, delay) => total + delay, 0) / delays.length
  return { meanDelay, detectedShare: delays.length / episodes, undetected }
}

const faithfulOracle = (outcome: BinaryOutcome) => outcome

describe('createHitRateCanary', () => {
  it('is deterministic for a seed and branded as synthetic', () => {
    const first = createHitRateCanary({ seed: 501 })
    const second = createHitRateCanary({ seed: 501 })
    const rounds = Array.from({ length: 200 }, () => first.next())
    expect(rounds).toEqual(Array.from({ length: 200 }, () => second.next()))
    expect(rounds.every(round => round.synthetic)).toBe(true)
    expect(first.optimalBetFraction).toBeCloseTo(0.1, 15)
  })

  it('implants the announced hit rate with calibrated stated probabilities', () => {
    const canary = createHitRateCanary({ seed: 502, hitRate: 0.55 })
    const rounds = Array.from({ length: 20_000 }, () => canary.next())
    const hits = rounds.reduce((total, round) => total + round.hit, 0)
    expect(Math.abs(hits / rounds.length - 0.55)).toBeLessThan(0.015)
    for (const round of rounds) {
      expect(round.scoreDifference).toBe(round.hit - 0.5)
      expect(round.hit).toBe(round.call === round.outcome ? 1 : 0)
    }
    const { points, decomposition } = corpReliabilityDiagram({
      forecasts: rounds.map(round => round.probability),
      outcomes: rounds.map(round => round.outcome),
    })
    expect(points).toHaveLength(2)
    expect(points[0]?.forecast).toBeCloseTo(0.45, 15)
    expect(points[1]?.forecast).toBeCloseTo(0.55, 15)
    for (const point of points) {
      expect(Math.abs(point.calibrated - point.forecast)).toBeLessThan(0.02)
    }
    expect(decomposition.miscalibration).toBeLessThan(0.001)
  })

  it('builds its call against outcomes supplied by an oracle', () => {
    const canary = createHitRateCanary({ seed: 503 })
    const prng = createPrng(504)
    let hits = 0
    for (let index = 0; index < 4000; index += 1) {
      const outcome: BinaryOutcome = prng.uniform() < 0.8 ? 1 : 0
      const round = canary.next(outcome)
      expect(round.outcome).toBe(outcome)
      hits += round.hit
    }
    expect(Math.abs(hits / 4000 - 0.55)).toBeLessThan(0.03)
  })

  it('rejects hit rates without an edge', () => {
    expect(() => createHitRateCanary({ seed: 1, hitRate: 0.5 })).toThrow(RangeError)
    expect(() => createHitRateCanary({ seed: 1, hitRate: 1 })).toThrow(RangeError)
    expect(() => expectedDetectionRounds({ hitRate: 0.4 })).toThrow(RangeError)
  })
})

describe('implanted-skill detection (blueprint WC-09)', () => {
  it('states the theoretical delay ln(1/α)/KL(0.55‖0.5) ≈ 598 rounds', () => {
    expect(THEORY).toBeCloseTo(598.145_536_350_457_7, 9)
    expect(THEORY).toBe(expectedEProcessRounds({ p0: 0.5, p1: 0.55, alpha: ALPHA }))
  })

  it('detects the canary within ±30 % of theory for every seed', () => {
    // One detection time has a coefficient of variation ≈ 0.8, so each seed
    // averages 100 episodes (sd of the mean ≈ 8 % of the theory).
    for (const seed of [511, 512, 513, 514, 515]) {
      const { meanDelay, undetected } = runDetectionEpisodes({
        seed,
        episodes: 100,
        maxRounds: 50 * THEORY,
        resolve: faithfulOracle,
      })
      expect(undetected).toBe(0)
      expect(Math.abs(meanDelay / THEORY - 1)).toBeLessThan(0.3)
    }
  })

  it('stalls when the oracle resolves the wrong event, exposing the broken chain', () => {
    // A broken oracle (for example a long-term forecast resolved on a 1-day
    // horizon) returns a resolution unrelated to the outcome the canary called.
    const brokenPrng = createPrng(521)
    const brokenOracle = (): BinaryOutcome => (brokenPrng.uniform() < 0.5 ? 1 : 0)
    const healthy = runDetectionEpisodes({
      seed: 522,
      episodes: 100,
      maxRounds: 3 * THEORY,
      resolve: faithfulOracle,
    })
    const broken = runDetectionEpisodes({
      seed: 523,
      episodes: 100,
      maxRounds: 3 * THEORY,
      resolve: brokenOracle,
    })
    expect(healthy.detectedShare).toBeGreaterThan(0.85)
    // Without an edge the e-process is a supermartingale: P(ever ≥ 1/α) ≤ α.
    expect(broken.detectedShare).toBeLessThan(0.1)
  })

  it('costs the default mixture extra rounds for not knowing the edge', () => {
    // ≈ 1.42× the oracle delay over 4000 simulated episodes; sd of a
    // 200-episode mean ≈ 0.07.
    const { meanDelay, undetected } = runDetectionEpisodes({
      seed: 531,
      episodes: 200,
      maxRounds: 50 * THEORY,
      strategy: 'default-mixture',
      resolve: faithfulOracle,
    })
    expect(undetected).toBe(0)
    expect(meanDelay / THEORY).toBeGreaterThan(1.05)
    expect(meanDelay / THEORY).toBeLessThan(1.8)
  })
})
