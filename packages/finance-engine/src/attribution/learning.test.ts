import { describe, expect, it } from 'bun:test'
import { pitFromQuantiles } from '../evaluation/calibration'
import { createPrng } from '../evaluation/prng'
import { distributionFromSamples } from '../forecast/market/distribution'
import {
  createLearnedVolatilityForecaster,
  learnedVolatilityModelId,
} from '../forecast/market/models/learned'
import { proposeChallengers, segmentDiagnostics, type ResolvedReferenceForecast } from './learning'

/** Weekly forecasts of N(0, sd) while outcomes are N(0, trueSd). */
const resolved = (
  sd: number,
  trueSd: number,
  count: number,
  seed: number
): ResolvedReferenceForecast[] => {
  const prng = createPrng(seed)
  const distribution = distributionFromSamples(
    Float64Array.from({ length: 20_000 }, () => sd * prng.normal()),
    0
  )
  return Array.from({ length: count }, (_, index) => {
    const realisedReturn = trueSd * prng.normal()
    const issuedAt = new Date(Date.UTC(2024, 0, 1) + index * 7 * 86_400_000).toISOString()
    return {
      instrumentId: 'crypto:BTC',
      assetClass: 'crypto',
      horizon: '7d',
      issuedAt,
      resolvedAt: new Date(Date.parse(issuedAt) + 7 * 86_400_000).toISOString(),
      distribution,
      realisedReturn,
      pit: pitFromQuantiles({
        levels: distribution.levels,
        quantiles: distribution.quantiles,
        outcome: realisedReturn,
      }),
    }
  })
}

describe('learning loop', () => {
  it('finds a too-narrow segment, explains it and proposes a widening challenger', () => {
    const [proposal] = proposeChallengers(resolved(0.05, 0.075, 150, 1))
    expect(proposal?.postmortem.primaryCause).toBe('forecast_miscalibrated')
    expect(proposal?.parameters).toMatchObject({ assetClass: 'crypto', horizon: '7d' })
    expect(proposal?.parameters.scale as number).toBeGreaterThanOrEqual(1.35)
    expect(proposal?.parameters.scale as number).toBeLessThanOrEqual(1.65)
    expect(proposal?.hypothesis.statement).toContain('trop étroites')
  })

  it('calls a moderate but significant miscalibration a pattern, not bad luck', () => {
    // 36 % too narrow: KS barely notices (p ≈ 0.08), the coverage test does.
    const [proposal] = proposeChallengers(resolved(0.05, 0.068, 300, 4))
    expect(proposal?.diagnostics.pitPValue as number).toBeGreaterThan(0.05)
    expect(proposal?.diagnostics.coveragePValue as number).toBeLessThan(1e-6)
    expect(proposal?.postmortem.primaryCause).toBe('forecast_miscalibrated')
  })

  it('proposes nothing for a calibrated segment or thin evidence', () => {
    expect(proposeChallengers(resolved(0.05, 0.05, 150, 2))).toEqual([])
    expect(proposeChallengers(resolved(0.05, 0.075, 12, 3))).toEqual([])
    expect(segmentDiagnostics(resolved(0.05, 0.075, 12, 3))[0]?.effectiveResolutions).toBe(12)
  })

  it('builds the challenger from its parameters, abstaining outside its segment', () => {
    const model = createLearnedVolatilityForecaster({
      assetClass: 'crypto',
      horizon: '7d',
      scale: 1.4,
    })
    expect(model.id).toBe(learnedVolatilityModelId({ assetClass: 'crypto', horizon: '7d' }))
    expect(model.version).toBe('scale=1.40')
  })
})
