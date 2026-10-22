import { describe, expect, it } from 'bun:test'
import { createPrng } from '../../evaluation/prng'
import { hashPreregistration, sealPreregistration } from '../../evaluation/promotion'
import {
  amendWithGroupSequential,
  buildMarketPreregistration,
  evaluateMarketGate,
  marketEvidencePlan,
  marketLookSchedule,
  roundsFromPairs,
  type ResolvedPair,
} from './governance'
import { createGarchForecaster } from './models/challengers'

const H21 = { sessions: 21, label: '21s' as const }
const registeredAt = '2026-10-21T22:00:00.000Z'
const prereg = buildMarketPreregistration({
  forecaster: createGarchForecaster(),
  horizon: H21,
  universe: ['B', 'A'],
  registeredAt,
  challengerCount: 4,
})

const day = (offset: number) =>
  new Date(Date.parse(registeredAt) + offset * 86_400_000).toISOString()

/** Daily pairs where the model improves the scaled CRPS by `edge` on average. */
const pairs = (count: number, edge: number, seed: number, start = 1): ResolvedPair[] => {
  const prng = createPrng(seed)
  return Array.from({ length: count }, (_, index) => {
    const noise = 0.2 * prng.normal()
    return {
      issuedAt: day(start + index),
      resolvedAt: day(start + index + 30),
      instrumentId: 'A',
      crpsModel: 0.05 - 0.05 * edge + 0.01 * noise,
      crpsReference: 0.05 + 0.01 * noise,
      referenceStdev: 0.05,
      probabilityModel: 0.55,
      probabilityReference: 0.55,
      positive: prng.uniform() < 0.55,
    }
  })
}

describe('market governance', () => {
  it('seals a pre-registration with a reproducible hash and an alpha split over the challengers', () => {
    const { hash, ...content } = prereg
    expect(hashPreregistration(content)).toBe(hash)
    expect(prereg.promotionRule.alpha).toBeCloseTo(0.0125, 12)
    expect(prereg.universe).toEqual(['A', 'B'])
    expect(prereg.horizonPeriods).toBe(21)
  })

  it('sets evidence requirements that each horizon can reach before its stopping rule', () => {
    for (const horizon of [
      { sessions: 7, label: '7d' as const },
      { sessions: 21, label: '21s' as const },
      { sessions: 63, label: '63s' as const },
      { sessions: 365, label: '365d' as const },
    ]) {
      const plan = marketEvidencePlan(horizon)
      const days = horizon.label.endsWith('d') ? horizon.sessions : horizon.sessions * 1.45
      // Non-overlapping windows available before the stopping rule.
      expect(plan.maxDurationDays / days).toBeGreaterThanOrEqual(plan.minEffectiveResolutions)
    }
  })

  it('amends a registration sealed without looks, keeping everything else', () => {
    const { groupSequential: _looks, ...legacyRule } = prereg.promotionRule
    const { hash: _hash, ...content } = prereg
    const legacy = sealPreregistration({ ...content, promotionRule: legacyRule })
    const amended = amendWithGroupSequential(legacy, H21, '2026-10-22T18:00:00.000Z')
    expect(amended).not.toBeNull()
    expect(amended?.amends).toBe(legacy.hash)
    expect(amended?.registeredAt).toBe('2026-10-22T18:00:00.000Z')
    expect(amended?.promotionRule).toEqual({
      ...legacyRule,
      groupSequential: { looks: [24, 36, 48] },
    })
    expect(amended?.hypothesis).toBe(legacy.hypothesis)
    expect(amended?.universe).toEqual(legacy.universe)
    expect(amended?.metric).toEqual(legacy.metric)
    const { hash, ...rest } = amended as NonNullable<typeof amended>
    expect(hashPreregistration(rest)).toBe(hash)
    // Already has looks: nothing to amend.
    expect(
      amendWithGroupSequential(
        amended as NonNullable<typeof amended>,
        H21,
        '2026-10-23T00:00:00.000Z'
      )
    ).toBeNull()
  })

  it('plans group-sequential looks that the stopping rule can reach', () => {
    expect(marketLookSchedule({ sessions: 7, label: '7d' })).toEqual([24, 36, 48, 72, 96])
    expect(marketLookSchedule({ sessions: 30, label: '30d' })).toEqual([24, 36, 48])
    expect(marketLookSchedule({ sessions: 21, label: '21s' })).toEqual([24, 36, 48])
    expect(marketLookSchedule({ sessions: 63, label: '63s' })).toEqual([16, 24])
    expect(marketLookSchedule({ sessions: 365, label: '365d' })).toEqual([8, 12])
    expect(prereg.promotionRule.groupSequential?.looks).toEqual([24, 36, 48])
  })

  it('promotes a large, stable, prospective improvement and rejects a harmful one', () => {
    // Weekly forecasts (7-day windows), a strong edge over two years.
    const weekly = buildMarketPreregistration({
      forecaster: createGarchForecaster(),
      horizon: { sessions: 7, label: '7d' },
      universe: ['A'],
      registeredAt,
      challengerCount: 1,
    })
    const make = (edge: number, seed: number) => {
      const prng = createPrng(seed)
      return Array.from({ length: 730 }, (_, index) => {
        const noise = 0.1 * prng.normal()
        return {
          issuedAt: day(1 + index),
          resolvedAt: day(8 + index),
          instrumentId: 'A',
          crpsModel: 0.05 * (1 - edge) + 0.005 * noise,
          crpsReference: 0.05 + 0.005 * noise,
          referenceStdev: 0.05,
          probabilityModel: 0.55,
          probabilityReference: 0.55,
          positive: prng.uniform() < 0.55,
        }
      })
    }
    expect(
      evaluateMarketGate({
        preregistration: weekly,
        registeredHash: weekly.hash,
        pairs: make(0.6, 4),
        leakageDetected: false,
      }).evaluation.verdict
    ).toBe('PROMOTE')
    expect(
      evaluateMarketGate({
        preregistration: weekly,
        registeredHash: weekly.hash,
        pairs: make(-0.6, 5),
        leakageDetected: false,
      }).evaluation.verdict
    ).toBe('REJECT')
  })

  it('averages a date cross-section into one clipped round', () => {
    const [round] = roundsFromPairs([
      {
        issuedAt: day(1),
        resolvedAt: day(31),
        instrumentId: 'A',
        crpsModel: 0.04,
        crpsReference: 0.05,
        referenceStdev: 0.05,
        probabilityModel: 0.6,
        probabilityReference: 0.5,
        positive: true,
      },
      {
        issuedAt: day(1),
        resolvedAt: day(32),
        instrumentId: 'B',
        crpsModel: 0.5,
        crpsReference: 0.05,
        referenceStdev: 0.05,
        probabilityModel: 0.4,
        probabilityReference: 0.5,
        positive: false,
      },
    ])
    // (0.2 + clip(−9)) / 2 = (0.2 − 1) / 2.
    expect(round?.scoreDifference).toBeCloseTo(-0.4, 12)
    expect(round?.resolvedAt).toBe(day(32))
    expect(round?.modelProbability).toBe(0.6)
  })

  it('ignores evidence issued before the registration and continues while evidence is thin', () => {
    const early = pairs(400, 0.5, 1, -500)
    const result = evaluateMarketGate({
      preregistration: prereg,
      registeredHash: prereg.hash,
      pairs: early,
      leakageDetected: false,
    })
    expect(result.rounds).toBe(0)
    expect(result.evaluation.verdict).toBe('CONTINUE')
  })

  it('refuses a relaxed re-sealed pre-registration', () => {
    const relaxed = buildMarketPreregistration({
      forecaster: createGarchForecaster(),
      horizon: H21,
      universe: ['A', 'B'],
      registeredAt,
      challengerCount: 1,
    })
    const result = evaluateMarketGate({
      preregistration: relaxed,
      registeredHash: prereg.hash,
      pairs: pairs(50, 0.5, 2),
      leakageDetected: false,
    })
    expect(result.evaluation.verdict).toBe('REJECT')
    expect(
      result.evaluation.checks.find(check => check.id === 'preregistration_integrity')?.passed
    ).toBe(false)
  })

  it('rejects any evidence once a leakage canary fired', () => {
    const result = evaluateMarketGate({
      preregistration: prereg,
      registeredHash: prereg.hash,
      pairs: pairs(50, 0.5, 3),
      leakageDetected: true,
    })
    expect(result.evaluation.verdict).toBe('REJECT')
  })
})
