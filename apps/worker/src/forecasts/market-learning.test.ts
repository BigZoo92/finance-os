import { describe, expect, it } from 'bun:test'
import type { ResolvedReferenceForecast } from '@finance-os/finance-engine/attribution'
import { pitFromQuantiles } from '@finance-os/finance-engine/evaluation'
import { distributionFromSamples } from '@finance-os/finance-engine/forecast-market'
import { runLearningLoop } from './market-learning'

/** Weekly crypto 7d forecasts of N(0, 5 %) while outcomes are N(0, trueSd): too narrow. */
const tooNarrow = (count: number, trueSd = 0.075): ResolvedReferenceForecast[] => {
  let state = 7
  const uniform = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return (state + 0.5) / 2_147_483_648
  }
  const normal = () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform())
  const distribution = distributionFromSamples(
    Float64Array.from({ length: 20_000 }, () => 0.05 * normal()),
    0
  )
  return Array.from({ length: count }, (_, index) => {
    const realisedReturn = trueSd * normal()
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

const fakeDeps = (verdict: 'CONTINUE' | 'REJECT' | null) => {
  const registrations: Array<{
    modelId: string
    modelVersion: string
    hash: string
    preregistration: unknown
  }> = []
  const hypotheses: Array<{
    hypothesisId: string
    origin: string
    evidence: Record<string, unknown>
  }> = []
  return {
    registrations,
    hypotheses,
    deps: {
      alpha: {
        resolvedForecastsOfModel: async () => [],
        listRegistrations: async () => registrations as never,
        latestVerdicts: async () =>
          verdict
            ? registrations.map(row => ({
                registrationHash: row.hash,
                evaluatedAt: new Date(),
                verdict,
                evidenceKind: 'prospective' as const,
                checks: [],
              }))
            : [],
        registerExperiment: async (input: {
          modelId: string
          modelVersion: string
          hash: string
          preregistration: unknown
        }) => {
          registrations.push(input)
          return { created: true }
        },
      },
      research: {
        recordHypothesis: async (input: {
          hypothesisId: string
          origin: string
          evidence: Record<string, unknown>
        }) => {
          hypotheses.push(input)
          return 1
        },
      },
    },
  }
}

const input = (resolved: ResolvedReferenceForecast[]) => ({
  now: new Date('2026-10-21T18:00:00Z'),
  universeByAssetClass: new Map([['crypto', ['crypto:BTC', 'crypto:ETH']]]),
  resolved,
})

describe('runLearningLoop', () => {
  it('turns a miscalibrated segment into a hypothesis and a sealed pre-registration with its grid', async () => {
    const { deps, registrations, hypotheses } = fakeDeps(null)
    const result = await runLearningLoop(deps as never, input(tooNarrow(150)))
    expect(result.created).toHaveLength(1)
    expect(registrations[0]?.modelId).toBe('market.learned.vol_scale.crypto.7d')
    const sealed = registrations[0]?.preregistration as {
      hyperparameterSearchSpace: { scale: number[] }
      universe: string[]
      hash: string
    }
    expect(sealed.hyperparameterSearchSpace.scale).toHaveLength(19)
    expect(sealed.universe).toEqual(['crypto:BTC', 'crypto:ETH'])
    expect(hypotheses[0]?.origin).toBe('rule')
    expect(hypotheses[0]?.evidence.registrationHash).toBe(sealed.hash)
  })

  it('keeps one open challenger per segment and re-proposes only after a rejection', async () => {
    const open = fakeDeps('CONTINUE')
    await runLearningLoop(open.deps as never, input(tooNarrow(150)))
    // More evidence shifts the implied scale; the open challenger still blocks a new one.
    const second = await runLearningLoop(open.deps as never, input(tooNarrow(200)))
    expect(second.created).toEqual([])
    expect(open.registrations).toHaveLength(1)

    const rejected = fakeDeps('REJECT')
    await runLearningLoop(rejected.deps as never, input(tooNarrow(150)))
    // The rejected version is never re-registered…
    expect((await runLearningLoop(rejected.deps as never, input(tooNarrow(150)))).created).toEqual(
      []
    )
    // …but a different scale on the same segment is a new, separately registered trial.
    const retry = await runLearningLoop(rejected.deps as never, input(tooNarrow(150, 0.1)))
    expect(retry.created).toHaveLength(1)
    expect(rejected.registrations.map(row => row.modelVersion)).toHaveLength(2)
    expect(new Set(rejected.registrations.map(row => row.modelVersion)).size).toBe(2)
    // Each re-proposal takes the next slot of the family-wise ledger: a smaller level each time.
    const rules = rejected.registrations.map(
      row =>
        (
          row.preregistration as {
            promotionRule: { alpha: number; familyWise: { slot: number } }
          }
        ).promotionRule
    )
    expect(rules.map(rule => rule.familyWise.slot)).toEqual([1, 2])
    expect(rules[1]?.alpha).toBeLessThan(rules[0]?.alpha as number)
  })

  it('does nothing for a calibrated reference', async () => {
    const { deps, registrations } = fakeDeps(null)
    const calibrated = tooNarrow(150).map(row => ({
      ...row,
      realisedReturn: row.realisedReturn / 1.5,
    }))
    const result = await runLearningLoop(
      deps as never,
      input(
        calibrated.map(row => ({
          ...row,
          pit: pitFromQuantiles({
            levels: row.distribution.levels,
            quantiles: row.distribution.quantiles,
            outcome: row.realisedReturn,
          }),
        }))
      )
    )
    expect(result).toEqual({ proposals: 0, created: [] })
    expect(registrations).toEqual([])
  })
})
