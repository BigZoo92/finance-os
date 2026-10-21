/**
 * Alpha laboratory persistence against a real PostgreSQL. Runs only when
 * TEST_DATABASE_URL points at a disposable database. Append-only tables, so
 * every run uses unique identifiers.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { createDecisionRepository } from '../decision/repository'
import { runMigrations } from '../migrate'
import { createResearchRepository } from '../research/repository'
import { createAlphaRepository, type AlphaRepository } from './repository'

const databaseUrl = process.env.TEST_DATABASE_URL
const run = `a${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
// The database clock may lead the host's by a fraction of a second.
const soon = () => new Date(Date.now() + 5_000)

describe.skipIf(!databaseUrl)('alpha repository against PostgreSQL', () => {
  let client: ReturnType<typeof createDbClient>
  let alpha: AlphaRepository

  beforeAll(async () => {
    if (!databaseUrl) return
    await runMigrations({ databaseUrl })
    client = createDbClient(databaseUrl)
    alpha = createAlphaRepository(client.db)
  })

  afterAll(async () => {
    await client?.close()
  })

  it('registers an experiment once and counts every verdict as a trial', async () => {
    const before = await alpha.trialCount()
    const registration = {
      modelId: `market.test.${run}`,
      modelVersion: '1',
      kind: 'forecast' as const,
      preregistration: { hypothesis: 'h', minimumEffect: 0.01 },
      hash: `hash-${run}`,
      registeredAt: new Date('2026-10-21T00:00:00Z'),
    }
    expect((await alpha.registerExperiment(registration)).created).toBe(true)
    expect((await alpha.registerExperiment(registration)).created).toBe(false)
    await alpha.recordVerdict({
      registrationHash: `hash-${run}`,
      evaluatedAt: new Date('2026-10-22T00:00:00Z'),
      verdict: 'CONTINUE',
      checks: [],
      evidence: { rounds: 0 },
      evidenceKind: 'prospective',
    })
    await alpha.recordVerdict({
      registrationHash: `hash-${run}`,
      evaluatedAt: new Date('2026-10-23T00:00:00Z'),
      verdict: 'REJECT',
      checks: [],
      evidence: { rounds: 30 },
      evidenceKind: 'prospective',
    })
    const latest = (await alpha.latestVerdicts()).find(
      row => row.registrationHash === `hash-${run}`
    )
    expect(latest?.verdict).toBe('REJECT')
    expect((await alpha.trialCount()).verdicts).toBe(before.verdicts + 2)
  })

  it('stores shadow decisions of an episode and finds those due for scoring', async () => {
    const decision = createDecisionRepository(client.db)
    const episodeId = `${run}-ep`
    await decision.appendEpisode({
      id: episodeId,
      kind: 'cycle',
      trigger: { cadence: 'manual', run },
      decidedAt: new Date('2026-09-01T07:00:00Z'),
      knowledgeWatermark: new Date('2026-09-01T06:00:00Z'),
      engineVersion: 'test',
      rules: [],
      inputs: {},
      candidates: [],
      decision: {},
      riskGate: {},
      dataQuality: {},
      recommendations: [],
    })
    await alpha.recordShadowDecisions([
      {
        id: `${episodeId}:surplus:CORE_PLAN`,
        episodeId,
        candidateId: 'surplus:CORE_PLAN',
        resource: 'surplus',
        kind: 'CORE_PLAN',
        origin: 'wealth_core',
        reason: 'gain sous le seuil',
        deltaCeEur: '12.5',
        primitives: [],
        metrics: [],
        decidedAt: new Date('2026-09-01T07:00:00Z'),
        knowledgeCutoff: new Date('2026-09-01T06:00:00Z'),
      },
    ])
    const due = await alpha.shadowDecisionsDue({
      horizon: '21s',
      decidedBefore: new Date('2026-10-21T00:00:00Z'),
      limit: 100,
    })
    expect(due.some(row => row.id === `${episodeId}:surplus:CORE_PLAN`)).toBe(true)
    await alpha.recordShadowOutcome({
      shadowDecisionId: `${episodeId}:surplus:CORE_PLAN`,
      horizon: '21s',
      evaluatedAt: new Date(),
      outcome: { verdict: 'selection_confirmed', realisedDifferenceEur: -3, exAnteMarginEur: 12.5 },
    })
    const scored = await alpha.shadowOutcomes({ horizon: '21s' })
    expect(
      scored.find(row => row.shadowDecisionId === `${episodeId}:surplus:CORE_PLAN`)
    ).toMatchObject({
      verdict: 'selection_confirmed',
      realisedDifferenceEur: -3,
      exAnteMarginEur: 12.5,
      origin: 'wealth_core',
    })
    const after = await alpha.shadowDecisionsDue({
      horizon: '21s',
      decidedBefore: new Date('2026-10-21T00:00:00Z'),
      limit: 100,
    })
    expect(after.some(row => row.id === `${episodeId}:surplus:CORE_PLAN`)).toBe(false)
  })

  it('reads the latest market forecast of each model as known at an instant', async () => {
    const research = createResearchRepository(client.db)
    const instrumentId = `test:${run}:etf`
    const distribution = {
      kind: 'return_quantiles' as const,
      levels: [0.05, 0.5, 0.95],
      quantiles: [-0.05, 0.01, 0.07],
      mean: 0.01,
      stdev: 0.035,
      probPositive: 0.6,
      probExcessPositive: 0.55,
      expectedShortfall95: -0.07,
      riskFree: 0.002,
      meanExcess: 0.008,
    }
    const issue = (id: string, issuedAt: string) =>
      research.issueForecast({
        id,
        family: 'market_returns',
        target: { instrumentId, horizon: '21s', measure: 'simple_total_return' },
        horizonDays: 21,
        issuedAt: new Date(issuedAt),
        knowledgeWatermark: new Date(issuedAt),
        resolvesAt: new Date(Date.parse(issuedAt) + 40 * 86_400_000),
        distribution,
        modelId: 'market.m0.fhs_shrunk',
        modelVersion: '1',
        resolutionRule: {
          source: 'market_bar_daily',
          method: 'total_return_21_sessions',
          resolvableAt: 'origin+21 sessions',
        },
        status: 'issued',
      })
    await issue(`${run}-f1`, '2026-10-01T20:00:00Z')
    await issue(`${run}-f2`, '2026-10-02T20:00:00Z')
    const asOfFirst = await alpha.latestMarketForecasts({
      instrumentIds: [instrumentId],
      knownAt: new Date('2026-10-01T21:00:00Z'),
    })
    // Recorded now: invisible at a past knowledge instant.
    expect(asOfFirst).toHaveLength(0)
    const now = await alpha.latestMarketForecasts({
      instrumentIds: [instrumentId],
      knownAt: soon(),
    })
    expect(now.map(row => row.id)).toEqual([`${run}-f2`])
  })

  it('keeps the latest regime state known at an instant', async () => {
    await alpha.recordRegimeState({
      asOf: '2026-10-20',
      knowledgeCutoff: new Date('2026-10-20T22:00:00Z'),
      modelVersion: `regime-${run}`,
      mostLikely: 'normal',
      outOfDistribution: false,
      state: { probabilities: { calm: 0.2, normal: 0.7, stressed: 0.1 } },
    })
    const latest = await alpha.latestRegimeState(soon())
    expect(latest?.knowledgeCutoff.getTime()).toBeGreaterThanOrEqual(
      new Date('2026-10-20T22:00:00Z').getTime()
    )
  })
})
