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

  it('pairs a model with the reference and returns both distributions for the loss bound', async () => {
    const research = createResearchRepository(client.db)
    const instrumentId = `test:${run}:pair`
    const distribution = (spread: number) => ({
      kind: 'return_quantiles' as const,
      levels: [0.05, 0.5, 0.95],
      quantiles: [-spread, 0.01, spread],
      mean: 0.01,
      stdev: spread / 1.645,
      probPositive: 0.6,
      probExcessPositive: 0.55,
      expectedShortfall95: -spread,
      riskFree: 0.002,
      meanExcess: 0.008,
    })
    const issue = (id: string, modelId: string, spread: number) =>
      research.issueForecast({
        id,
        family: 'market_returns',
        target: { instrumentId, horizon: '7d', originSession: '2026-09-01' },
        horizonDays: 7,
        issuedAt: new Date('2026-09-01T20:00:00Z'),
        knowledgeWatermark: new Date('2026-09-01T20:00:00Z'),
        resolvesAt: new Date('2026-09-09T20:00:00Z'),
        distribution: distribution(spread),
        modelId,
        modelVersion: '1',
        resolutionRule: { source: 'market_bar_daily', method: 'total_return', resolvableAt: '7d' },
        status: 'issued',
      })
    const modelId = `market.pair.${run}`
    const referenceModelId = `market.reference.${run}`
    await issue(`${run}-pm`, modelId, 0.08)
    await issue(`${run}-pr`, referenceModelId, 0.05)
    for (const [forecastId, crps] of [
      [`${run}-pm`, 0.031],
      [`${run}-pr`, 0.034],
    ] as const) {
      await research.recordResolution({
        forecastId,
        resolvedAt: new Date('2026-09-10T06:00:00Z'),
        outcome: { value: 0.09 },
        scores: { crps, brierPositive: 0.16, brierExcess: 0.2, pit: 0.9, inside90: 1 },
        resolverVersion: 'test',
      })
    }
    const pairs = await alpha.resolvedMarketPairs({ modelId, referenceModelId, horizon: '7d' })
    expect(pairs).toEqual([
      {
        issuedAt: '2026-09-01T20:00:00.000Z',
        resolvedAt: '2026-09-10T06:00:00.000Z',
        instrumentId,
        crpsModel: 0.031,
        crpsReference: 0.034,
        referenceStdev: 0.05 / 1.645,
        probabilityModel: 0.6,
        probabilityReference: 0.6,
        positive: true,
        modelDistribution: { levels: [0.05, 0.5, 0.95], quantiles: [-0.08, 0.01, 0.08] },
        referenceDistribution: { levels: [0.05, 0.5, 0.95], quantiles: [-0.05, 0.01, 0.05] },
      },
    ])
  })

  // Reads back the registration verdicts recorded by the first test.
  it('reads market scores, forecast counts and research counts for the dashboard', async () => {
    const research = createResearchRepository(client.db)
    const modelId = `market.dash.${run}`
    const instrumentId = `test:${run}:dash`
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
    const issue = (id: string, status: 'issued' | 'abstained') =>
      research.issueForecast({
        id,
        family: 'market_returns',
        target: { instrumentId, horizon: '21s', measure: 'simple_total_return' },
        horizonDays: 21,
        issuedAt: new Date('2026-09-01T20:00:00Z'),
        knowledgeWatermark: new Date('2026-09-01T20:00:00Z'),
        resolvesAt: new Date('2026-10-01T20:00:00Z'),
        distribution,
        modelId,
        modelVersion: '1',
        resolutionRule: {
          source: 'market_bar_daily',
          method: 'total_return',
          resolvableAt: 'origin+21',
        },
        status,
      })
    await issue(`${run}-d1`, 'issued')
    await issue(`${run}-d2`, 'abstained')
    await research.recordResolution({
      forecastId: `${run}-d1`,
      resolvedAt: new Date('2026-10-02T06:00:00Z'),
      outcome: { value: 0.012 },
      scores: { crps: 0.02, brierPositive: 0.16, brierExcess: 0.2, pit: 0.61, inside90: 1 },
      resolverVersion: 'test',
    })
    const counts = (await alpha.marketForecastCounts()).filter(row => row.modelId === modelId)
    expect(counts.map(row => [row.horizon, row.status, row.count])).toEqual([
      ['21s', 'abstained', 1],
      ['21s', 'issued', 1],
    ])
    const scores = (
      await alpha.resolvedMarketScores({ since: new Date('2026-10-01T00:00:00Z') })
    ).filter(row => row.modelId === modelId)
    expect(scores).toEqual([
      {
        modelId,
        modelVersion: '1',
        horizon: '21s',
        issuedAt: new Date('2026-09-01T20:00:00Z'),
        resolvesAt: new Date('2026-10-01T20:00:00Z'),
        crps: 0.02,
        brierPositive: 0.16,
        pit: 0.61,
        inside90: 1,
        probPositive: 0.6,
        outcome: 0.012,
      },
    ])
    // Resolved before the window: not read.
    expect(
      (await alpha.resolvedMarketScores({ since: soon() })).some(row => row.modelId === modelId)
    ).toBe(false)

    await research.recordTrial({
      modelId,
      version: '1',
      kind: 'backtest',
      parameters: {},
      dataWindow: { from: '2020-01-01', to: '2026-01-01' },
      metrics: {},
      startedAt: new Date(),
      finishedAt: new Date(),
    })
    const ledger = await alpha.researchCounts()
    expect(ledger.trialsByKind.find(row => row.kind === 'backtest')?.count ?? 0).toBeGreaterThan(0)
    expect(ledger.verdicts.filter(row => row.registrationHash === `hash-${run}`)).toEqual([
      { registrationHash: `hash-${run}`, verdict: 'CONTINUE', count: 1 },
      { registrationHash: `hash-${run}`, verdict: 'REJECT', count: 1 },
    ])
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
