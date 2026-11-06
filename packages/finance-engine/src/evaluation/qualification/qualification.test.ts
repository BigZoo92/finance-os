import { describe, expect, it } from 'bun:test'
import { createPrng } from '../prng'
import {
  evaluateForecastPromotion,
  sealPreregistration,
  type ForecastRound,
  type Preregistration,
} from '../promotion'
import {
  DEFAULT_MARKET,
  HORIZON_SPECS,
  simulateMarket,
  structuralRounds,
  stylizedRounds,
  type SimRound,
} from './dgp'
import { replayRegistration } from './replay'
import { SCENARIOS, simulatedRegistration } from './scenarios'

const ORIGIN_MS = Date.parse('2027-01-04T20:00:00.000Z')

/** A short-lived registration (200 days) so that brute force stays cheap. */
const shortRegistration = (kind: 'legacy' | 'anytime', alpha: number): Preregistration => {
  const base = simulatedRegistration({
    rule: 'ledger',
    horizon: HORIZON_SPECS['7d'],
    slot: 1,
    challengerCount: 1,
    modelId: 'sim.short',
    session: 0,
  })
  const { hash: _hash, ...content } = base
  const { familyWise: _slot, anytimeValid, ...rule } = content.promotionRule
  return sealPreregistration({
    ...content,
    stoppingRule: { maxDurationDays: 200, maxResolutions: 20_000 },
    promotionRule: {
      ...rule,
      alpha,
      minEffectiveResolutions: 10,
      ...(kind === 'legacy'
        ? { groupSequential: { looks: [10, 15, 20] } }
        : {
            anytimeValid: {
              ...(anytimeValid as NonNullable<typeof anytimeValid>),
              plannedRounds: 22,
            },
          }),
    },
  })
}

const asForecastRounds = (rounds: readonly SimRound[]): ForecastRound[] =>
  rounds.map((round, index) => ({
    issuedAt: new Date(round.issuedMs).toISOString(),
    resolvedAt: new Date(round.resolvedMs).toISOString(),
    scoreDifference: round.scoreDifference,
    modelProbability: 0.5,
    benchmarkProbability: 0.5,
    outcome: index % 2 === 0 ? 1 : 0,
    economicValue: 0,
    lossBound: round.lossBound,
  }))

describe('promotion-gate qualification harness', () => {
  it('replays a gate exactly as daily evaluations by the real gate would', () => {
    let promotions = 0
    for (const kind of ['legacy', 'anytime'] as const) {
      const preregistration = shortRegistration(kind, 0.3)
      const registered = Date.parse(preregistration.registeredAt)
      for (let seed = 1; seed <= 12; seed += 1) {
        // An edge in half of the runs, so that both outcomes occur.
        const rounds = stylizedRounds({
          prng: createPrng(seed),
          kind: 'gaussian',
          horizon: HORIZON_SPECS['7d'],
          sessions: 200,
          instruments: 3,
          correlation: 0.6,
          spread: 0.05,
          originMs: ORIGIN_MS,
          minimumEffect: seed % 2 === 0 ? 0.04 : 0.01,
        }).filter(
          round => round.issuedMs > registered && round.resolvedMs <= registered + 200 * 86_400_000
        )
        const all = asForecastRounds(rounds)
        let brute = false
        for (let day = 1; day <= all.length && !brute; day += 1) {
          brute =
            evaluateForecastPromotion(preregistration, {
              registeredHash: preregistration.hash,
              rounds: all.slice(0, day),
              leakageDetected: false,
              survivorshipBiasDetected: false,
            }).verdict === 'PROMOTE'
        }
        expect(replayRegistration(preregistration, rounds).promoted).toBe(brute)
        if (brute) promotions += 1
      }
    }
    expect(promotions).toBeGreaterThan(0)
  })

  it('draws structural rounds at the exact null boundary, within their loss bounds', () => {
    const market = simulateMarket(createPrng(5), DEFAULT_MARKET, 6000)
    for (const scale of [0.85, 1.2]) {
      const rounds = structuralRounds({
        market,
        horizon: HORIZON_SPECS['7d'],
        model: { kind: 'scale', scale },
        fromSession: 0,
        toSession: 6000,
        originMs: ORIGIN_MS,
        mode: 'null',
        minimumEffect: 0.01,
      })
      // Non-overlapping rounds: independent given the volatility path, mean δ.
      const sample = rounds.filter((_, index) => index % 8 === 0)
      const mean = sample.reduce((sum, round) => sum + round.scoreDifference, 0) / sample.length
      const sd = Math.sqrt(
        sample.reduce((sum, round) => sum + (round.scoreDifference - mean) ** 2, 0) /
          (sample.length - 1)
      )
      expect(Math.abs(mean - 0.01)).toBeLessThan((4 * sd) / Math.sqrt(sample.length))
      expect(rounds.every(round => round.scoreDifference >= -round.lossBound)).toBe(true)
    }
  })

  it('keeps stylized rounds within their bounds for every shock family', () => {
    for (const kind of ['gaussian', 't3', 'garch', 'left_skew', 'rare_loss'] as const) {
      const rounds = stylizedRounds({
        prng: createPrng(9),
        kind,
        horizon: HORIZON_SPECS['30d'],
        sessions: 3000,
        instruments: 3,
        correlation: 0.6,
        spread: 0.05,
        originMs: ORIGIN_MS,
        minimumEffect: 0.01,
      })
      expect(
        rounds.every(
          round => round.scoreDifference >= -round.lossBound && Math.abs(round.scoreDifference) <= 1
        )
      ).toBe(true)
    }
  })

  it('does not promote a challenger selected as the best of many on history', () => {
    const scenario = SCENARIOS.find(row => row.id === 'selection_best_of_20')
    let promoted = 0
    for (let seed = 1; seed <= 40; seed += 1) {
      if (scenario?.run(seed, 'ledger').registrations[0]?.promoted) promoted += 1
    }
    // α of ledger slot 1 is 0.05/33: 40 runs should see no promotion (P(≥ 1) ≈ 6 %).
    expect(promoted).toBe(0)
  })
})
