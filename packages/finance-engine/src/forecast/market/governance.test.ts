import { describe, expect, it } from 'bun:test'
import { crpsOfDistribution } from '../../backtest/forecast-walk-forward'
import { ledgerAlpha } from '../../evaluation/alpha-ledger'
import { normalQuantile } from '../../evaluation/normal'
import { createPrng } from '../../evaluation/prng'
import { hashPreregistration, sealPreregistration } from '../../evaluation/promotion'
import {
  amendToCurrentRule,
  buildMarketPreregistration,
  evaluateMarketGate,
  legacyMarketPromotionRule,
  marketEvidencePlan,
  marketLedger,
  marketLookSchedule,
  marketPlannedRounds,
  MARKET_REFERENCES,
  pairLossBound,
  referenceModelFor,
  roundsFromPairs,
  type ResolvedPair,
} from './governance'
import { createGarchForecaster } from './models/challengers'
import { RETURN_QUANTILE_LEVELS } from './types'

const H7 = { sessions: 7, label: '7d' as const }
const H21 = { sessions: 21, label: '21s' as const }
const registeredAt = '2026-10-21T22:00:00.000Z'
const prereg = buildMarketPreregistration({
  forecaster: createGarchForecaster(),
  horizon: H21,
  universe: ['B', 'A'],
  registeredAt,
  ledgerSlot: 4,
})

const day = (offset: number) =>
  new Date(Date.parse(registeredAt) + offset * 86_400_000).toISOString()

const gaussian = (sd: number) => ({
  levels: [...RETURN_QUANTILE_LEVELS],
  quantiles: RETURN_QUANTILE_LEVELS.map(level => sd * normalQuantile(level)),
})

/** Daily pairs where the model improves the scaled CRPS by `edge` on average (no distributions). */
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

/**
 * Daily 7-day pairs scored on real distributions: outcomes drawn with sd `truth`, the
 * reference forecasting sd `referenceSd`, the model `modelSd`.
 */
const scoredPairs = (
  count: number,
  seed: number,
  sds: { truth: number; referenceSd: number; modelSd: number }
): ResolvedPair[] => {
  const prng = createPrng(seed)
  const reference = gaussian(sds.referenceSd)
  const model = gaussian(sds.modelSd)
  return Array.from({ length: count }, (_, index) => {
    const outcome = sds.truth * prng.normal()
    return {
      issuedAt: day(1 + index),
      resolvedAt: day(9 + index),
      instrumentId: 'A',
      crpsModel: crpsOfDistribution(model, outcome),
      crpsReference: crpsOfDistribution(reference, outcome),
      referenceStdev: sds.referenceSd,
      probabilityModel: 0.5,
      probabilityReference: 0.5,
      positive: outcome > 0,
      modelDistribution: model,
      referenceDistribution: reference,
    }
  })
}

describe('market governance', () => {
  it('seals each registration at its ledger level, with one anytime-valid promotion path', () => {
    const { hash, ...content } = prereg
    expect(hashPreregistration(content)).toBe(hash)
    expect(prereg.promotionRule.alpha).toBe(ledgerAlpha({ familyAlpha: 0.05, slot: 4, scale: 32 }))
    expect(prereg.promotionRule.familyWise).toEqual({
      ledger: 'market_forecast',
      familyAlpha: 0.05,
      slot: 4,
      scale: 32,
    })
    expect(prereg.promotionRule.anytimeValid).toEqual({
      plannedRounds: 47,
      maxBetFraction: 0.9,
      priorStandardDeviation: 0.05,
    })
    expect(prereg.promotionRule.groupSequential).toBeUndefined()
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
      expect(marketPlannedRounds(horizon)).toBeGreaterThanOrEqual(plan.minEffectiveResolutions)
    }
    expect(marketPlannedRounds(H7)).toBe(182)
    expect(marketPlannedRounds({ sessions: 365, label: '365d' })).toBe(11)
  })

  it('amends a registration of the superseded rule before data, to a lower level only', () => {
    const { hash: _hash, ...content } = prereg
    const legacy = sealPreregistration({
      ...content,
      promotionRule: legacyMarketPromotionRule(5, H21),
    })
    const amended = amendToCurrentRule(legacy, H21, '2026-10-23T18:00:00.000Z', 9)
    expect(amended).not.toBeNull()
    const sealed = amended as NonNullable<typeof amended>
    expect(sealed.amends).toBe(legacy.hash)
    expect(sealed.registeredAt).toBe('2026-10-23T18:00:00.000Z')
    expect(sealed.promotionRule.familyWise?.slot).toBe(9)
    expect(sealed.promotionRule.groupSequential).toBeUndefined()
    expect(sealed.promotionRule.alpha).toBeLessThan(legacy.promotionRule.alpha)
    expect(sealed.hypothesis).toBe(legacy.hypothesis)
    expect(sealed.universe).toEqual(legacy.universe)
    expect(sealed.metric).toEqual(legacy.metric)
    expect(sealed.minimumEffect).toBe(legacy.minimumEffect)
    expect(sealed.stoppingRule).toEqual(legacy.stoppingRule)
    const { hash, ...rest } = sealed
    expect(hashPreregistration(rest)).toBe(hash)
    // Already current: nothing to amend; a later amendment would inherit slot 9.
    expect(amendToCurrentRule(sealed, H21, '2026-10-24T00:00:00.000Z', 30)).toBeNull()
    const stale = sealPreregistration({
      ...rest,
      promotionRule: {
        ...rest.promotionRule,
        anytimeValid: { plannedRounds: 10, maxBetFraction: 0.9, priorStandardDeviation: 0.05 },
      },
    })
    expect(
      amendToCurrentRule(stale, H21, '2026-10-24T00:00:00.000Z', 30)?.promotionRule.familyWise?.slot
    ).toBe(9)
  })

  it('reads the ledger from the registry: amendment chains share a slot, the next one is free', () => {
    const { hash: _hash, ...content } = prereg
    const legacy = sealPreregistration({
      ...content,
      promotionRule: legacyMarketPromotionRule(5, H21),
    })
    const first = amendToCurrentRule(legacy, H21, '2026-10-23T18:00:00.000Z', 1)
    const other = buildMarketPreregistration({
      forecaster: createGarchForecaster(),
      horizon: H7,
      universe: ['A'],
      registeredAt,
      ledgerSlot: 2,
    })
    const rows = [legacy, first, other].map(row => ({
      hash: (row as NonNullable<typeof row>).hash,
      preregistration: row,
    }))
    const ledger = marketLedger(rows)
    expect(ledger.slots).toBe(2)
    expect(ledger.conflicts).toEqual([])
    expect(ledger.nextSlot).toBe(3)
    expect(ledger.allotted).toBeLessThan(1)
  })

  it('keeps the group-sequential looks of the superseded rule reachable', () => {
    expect(marketLookSchedule({ sessions: 7, label: '7d' })).toEqual([24, 36, 48, 72, 96])
    expect(marketLookSchedule({ sessions: 30, label: '30d' })).toEqual([24, 36, 48])
    expect(marketLookSchedule({ sessions: 21, label: '21s' })).toEqual([24, 36, 48])
    expect(marketLookSchedule({ sessions: 63, label: '63s' })).toEqual([16, 24])
    expect(marketLookSchedule({ sessions: 365, label: '365d' })).toEqual([8, 12])
    expect(legacyMarketPromotionRule(4, H21)).toMatchObject({
      alpha: 0.0125,
      groupSequential: { looks: [24, 36, 48] },
    })
  })

  it('bounds every round by the largest loss the two forecasts allowed', () => {
    const scored = scoredPairs(300, 7, { truth: 0.08, referenceSd: 0.05, modelSd: 0.08 })
    for (const [index, round] of roundsFromPairs(scored).entries()) {
      expect(round.lossBound).toBeDefined()
      expect(round.scoreDifference).toBeGreaterThanOrEqual(-(round.lossBound as number))
      expect(round.lossBound).toBeCloseTo(
        pairLossBound(scored[index] as ResolvedPair) as number,
        12
      )
    }
    // Without both distributions a pair has no bound, and its round falls back to the registered one.
    expect(roundsFromPairs(pairs(3, 0.1, 1))[0]?.lossBound).toBeUndefined()
  })

  it('promotes a large, stable improvement through the loss bounds and rejects a harmful model', () => {
    const weekly = buildMarketPreregistration({
      forecaster: createGarchForecaster(),
      horizon: H7,
      universe: ['A'],
      registeredAt,
      ledgerSlot: 1,
    })
    // The reference's spread is far too narrow; the model's is right.
    const better = evaluateMarketGate({
      preregistration: weekly,
      registeredHash: weekly.hash,
      pairs: scoredPairs(730, 4, { truth: 0.08, referenceSd: 0.03, modelSd: 0.08 }),
      leakageDetected: false,
    }).evaluation
    expect(better.checks.find(check => check.id === 'e_process')?.passed).toBe(true)
    expect(better.verdict).toBe('PROMOTE')
    const harmful = evaluateMarketGate({
      preregistration: weekly,
      registeredHash: weekly.hash,
      pairs: pairs(730, -0.6, 5),
      leakageDetected: false,
    }).evaluation
    expect(harmful.verdict).toBe('REJECT')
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

  it('refuses a re-sealed pre-registration with another level', () => {
    const relaxed = buildMarketPreregistration({
      forecaster: createGarchForecaster(),
      horizon: H21,
      universe: ['A', 'B'],
      registeredAt,
      ledgerSlot: 1,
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

  it('rejects any evidence once a leakage probe fired', () => {
    const result = evaluateMarketGate({
      preregistration: prereg,
      registeredHash: prereg.hash,
      pairs: pairs(50, 0.5, 3),
      leakageDetected: true,
    })
    expect(result.evaluation.verdict).toBe('REJECT')
  })
})

describe('references by history length', () => {
  it('M0 from 504 returns, the short-history reference from 120 to 503, none below', () => {
    expect(referenceModelFor(2000)?.id).toBe('market.m0.fhs_shrunk')
    expect(referenceModelFor(504)?.id).toBe('market.m0.fhs_shrunk')
    expect(referenceModelFor(503)?.id).toBe('market.m0s.short_history')
    expect(referenceModelFor(120)?.id).toBe('market.m0s.short_history')
    expect(referenceModelFor(119)).toBeNull()
    expect(MARKET_REFERENCES.map(model => model.family)).toEqual(['reference', 'reference'])
  })
})
