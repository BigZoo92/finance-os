/**
 * AlphaFabric surfaces through the HTTP routes: the deterministic demo, and
 * the admin reading the real use cases over in-memory fakes of the
 * repositories (no database). A fake answers only what the read paths need;
 * any other call fails the test.
 */
import { describe, expect, it } from 'bun:test'
import {
  investmentsDecisionViewSchema,
  monthlyReportSchema,
  performanceViewSchema,
} from '@finance-os/api-contract/intelligence'
import { Elysia } from 'elysia'
import { DemoModeForbiddenError } from '../../../auth/guard'
import {
  createIntelligenceUseCases,
  type IntelligenceUseCasesDeps,
} from '../domain/intelligence/create-intelligence-use-cases'
import {
  getDemoInvestmentsView,
  getDemoMonthlyReport,
  getDemoPerformance,
  getDemoStoredDecisions,
} from '../domain/intelligence/demo-decision'
import type { LabUseCases } from '../domain/intelligence/lab'
import { createIntelligenceRoute } from './intelligence'

/** An object whose unexpected members throw: a read path may not reach anything else. */
const strict = <T extends object>(name: string, members: Record<string, unknown>) =>
  new Proxy(members, {
    get: (target, property) => {
      if (typeof property === 'symbol' || property === 'then') return undefined
      if (property in target) return target[property]
      return () => {
        throw new Error(`unexpected call: ${name}.${property}`)
      }
    },
  }) as unknown as T

const NOW = new Date('2026-10-21T08:00:00.000Z')

const episodeRows = () =>
  getDemoStoredDecisions().map(stored => ({
    row: {
      id: stored.episode.id,
      hash: stored.episode.hash,
      kind: stored.episode.kind,
      decidedAt: stored.episode.decidedAt,
      knowledgeWatermark: stored.episode.knowledgeWatermark,
      policyVersionId: stored.episode.policyVersionId,
      rules: stored.episode.rules,
      inputs: stored.episode.inputs,
      decision: stored.episode.decision,
      candidates: stored.episode.candidates,
      riskGate: stored.episode.riskGate,
      dataQuality: stored.episode.dataQuality,
      trigger: { cadence: 'monthly' },
    },
    recommendations: stored.recommendations.map(recommendation => ({
      id: recommendation.id,
      priority: recommendation.priority,
      payload: recommendation,
    })),
    responses: stored.responses.map(response => ({ ...response, source: 'owner' })),
  }))

const decisionFake = (episodes = episodeRows()) =>
  strict<IntelligenceUseCasesDeps['decision']>('decision', {
    listEpisodes: async ({ limit }: { limit: number }) =>
      [...episodes]
        .reverse()
        .slice(0, limit)
        .map(item => item.row),
    getEpisode: async (id: string) => {
      const item = episodes.find(episode => episode.row.id === id)
      return item
        ? {
            episode: item.row,
            recommendations: item.recommendations,
            responses: item.responses,
            narratives: [],
          }
        : null
    },
    listFlashSince: async () => [],
    adherenceSummary: async () => ({
      episodes: episodes.length,
      actionableRecommendations: 7,
      responses: { executed: 2, not_followed: 1 },
    }),
  })

const researchFake = () =>
  strict<IntelligenceUseCasesDeps['research']>('research', {
    listForecasts: async () => [],
    resolvedForecasts: async () => [],
    listModels: async () => [
      {
        modelId: 'market.m0.fhs_shrunk',
        version: '1',
        family: 'market_returns',
        kind: 'reference',
        hypothesis: 'Référence M0.',
        status: 'champion',
        history: [
          {
            fromStatus: null,
            toStatus: 'champion',
            reason: 'registered',
            decidedAt: new Date('2026-10-01T00:00:00.000Z'),
          },
        ],
      },
      {
        modelId: 'market.trend.tsmom_12m',
        version: '1',
        family: 'market_returns',
        kind: 'challenger',
        hypothesis: 'Le momentum prolonge les tendances.',
        status: 'rolled_back',
        history: [
          {
            fromStatus: null,
            toStatus: 'shadow',
            reason: 'registered',
            decidedAt: new Date('2026-10-01T00:00:00.000Z'),
          },
          {
            fromStatus: 'shadow',
            toStatus: 'champion',
            reason: 'gate PROMOTE (21s)',
            decidedAt: new Date('2026-10-10T00:00:00.000Z'),
          },
          {
            fromStatus: 'champion',
            toStatus: 'rolled_back',
            reason: 'gate REJECT (21s)',
            decidedAt: new Date('2026-10-20T00:00:00.000Z'),
          },
        ],
      },
    ],
  })

const ledgerFake = () =>
  strict<IntelligenceUseCasesDeps['ledger']>('ledger', {
    // The September decision's 30-day horizon has passed: no price is known, so it is inconclusive.
    pricesAsOf: async () => new Map(),
  })

const DAY = 86_400_000
const scores = Array.from({ length: 25 }, (_, index) => ({
  modelId: 'market.m0.fhs_shrunk',
  modelVersion: '1',
  horizon: '21s',
  issuedAt: new Date(Date.parse('2025-11-03T20:00:00.000Z') + index * 7 * DAY),
  resolvesAt: new Date(Date.parse('2025-11-03T20:00:00.000Z') + index * 7 * DAY + 29 * DAY),
  crps: 0.05,
  brierPositive: 0.25,
  pit: (index % 10) / 10 + 0.05,
  inside90: index % 4 === 0 ? 0 : 1,
  probPositive: 0.53,
  outcome: index % 3 === 0 ? -0.02 : 0.01,
}))

const registration = {
  id: 1,
  hash: 'hash-tsmom-21s',
  modelId: 'market.trend.tsmom_12m',
  modelVersion: '1',
  kind: 'forecast',
  preregistration: {
    hypothesis: 'Le momentum prolonge les tendances.',
    benchmark: 'market.m0.fhs_shrunk',
    metric: { name: 'crps_scaled_by_reference_sd@21s' },
    minimumEffect: 0.01,
    stoppingRule: { maxDurationDays: 1460 },
  },
  registeredAt: new Date('2026-10-01T00:00:00.000Z'),
  recordedAt: new Date('2026-10-01T00:00:00.000Z'),
}

const counterfactualRow = (arm: string, monthly: number) => {
  const returns = [monthly, -monthly / 2, monthly]
  let value = 70_000
  const valuations = [{ date: '2026-07-01', liquidationNetEur: value }]
  for (const [index, change] of returns.entries()) {
    value *= 1 + change
    valuations.push({ date: `2026-0${index + 7}-31`, liquidationNetEur: value })
  }
  return {
    id: `${arm}:run`,
    arm,
    // postgres.js returns `date` columns as Date objects.
    from_date: new Date('2026-07-01T00:00:00.000Z'),
    to_date: new Date('2026-09-30T00:00:00.000Z'),
    knowledge_cutoff: NOW,
    parameters: { episodes: ['e1', 'e2', 'e3'] },
    valuations,
    metrics: {
      periods: 3,
      years: 0.25,
      totalReturn: value / 70_000 - 1,
      cagr: null,
      volatility: 0.05,
      sharpe: null,
      sortino: null,
      maxDrawdown: -monthly / 2,
      calmar: null,
      expectedShortfall95: -monthly / 2,
      periodReturns: returns,
      feesPaidEur: 10,
      taxesPaidByYear: {},
      tradedNotionalEur: 2_000,
    },
    flags: [],
    code_version: 'counterfactual-1',
    computed_at: NOW.toISOString(),
  }
}

const alphaFake = (input: { empty?: boolean } = {}) =>
  strict<NonNullable<IntelligenceUseCasesDeps['alpha']>>('alpha', {
    marketForecastCounts: async () =>
      input.empty
        ? []
        : [
            {
              modelId: 'market.m0.fhs_shrunk',
              modelVersion: '1',
              horizon: '21s',
              status: 'issued',
              count: 30,
              firstIssuedAt: new Date('2025-11-03T20:00:00.000Z'),
            },
          ],
    resolvedMarketScores: async () => (input.empty ? [] : scores),
    listRegistrations: async () => (input.empty ? [] : [registration]),
    latestVerdicts: async () =>
      input.empty
        ? []
        : [
            {
              registrationHash: 'hash-tsmom-21s',
              evaluatedAt: new Date('2026-10-20T00:00:00.000Z'),
              verdict: 'REJECT',
              evidenceKind: 'prospective',
              checks: [
                {
                  id: 'not_significantly_worse',
                  passed: false,
                  value: 0.002,
                  threshold: 0.05,
                  detail: 'worse',
                },
              ],
            },
          ],
    researchCounts: async () =>
      input.empty
        ? { trialsByKind: [], verdicts: [] }
        : {
            trialsByKind: [{ kind: 'backtest', count: 24 }],
            verdicts: [
              { registrationHash: 'hash-tsmom-21s', verdict: 'PROMOTE', count: 1 },
              { registrationHash: 'hash-tsmom-21s', verdict: 'REJECT', count: 1 },
            ],
          },
    latestRegimeState: async () => null,
    shadowSummary: async () =>
      input.empty ? [] : [{ kind: 'CORE_PLAN_HALF', origin: 'meta', decisions: 3, scored: 2 }],
    shadowOutcomes: async ({ horizon }: { horizon: string }) =>
      input.empty || horizon !== '3m'
        ? []
        : [
            {
              shadowDecisionId: 'demo-2026-09:surplus:CORE_PLAN_HALF',
              evaluatedAt: NOW,
              kind: 'CORE_PLAN_HALF',
              origin: 'meta',
              verdict: 'selection_confirmed',
              realisedDifferenceEur: -8,
              exAnteMarginEur: 15,
            },
            {
              shadowDecisionId: 'demo-2026-10:surplus:STAGED_PLAN',
              evaluatedAt: NOW,
              kind: 'STAGED_PLAN',
              origin: 'meta',
              verdict: 'shadow_better',
              realisedDifferenceEur: 3,
              exAnteMarginEur: 20,
            },
          ],
    latestCounterfactualRuns: async () =>
      input.empty
        ? []
        : [
            counterfactualRow('ADVISOR_ALL', 0.012),
            counterfactualRow('PASSIVE_REFERENCE', 0.011),
            counterfactualRow('DO_NOTHING', 0.008),
          ],
  })

const adminUseCases = (alpha?: NonNullable<IntelligenceUseCasesDeps['alpha']>) =>
  createIntelligenceUseCases({
    ledger: ledgerFake(),
    decision: decisionFake(),
    graph: strict<IntelligenceUseCasesDeps['graph']>('graph', {}),
    research: researchFake(),
    listGoals: async () => [],
    evaluateRegulatoryStatus: (() => {
      throw new Error('unexpected regulatory evaluation')
    }) as unknown as IntelligenceUseCasesDeps['evaluateRegulatoryStatus'],
    now: () => NOW,
    newId: () => 'id',
    codeCommit: null,
    ...(alpha ? { alpha } : {}),
  })

const app = (mode: 'demo' | 'admin', alpha?: NonNullable<IntelligenceUseCasesDeps['alpha']>) =>
  new Elysia({ prefix: '/dashboard' })
    .derive(() => ({
      auth: { mode },
      internalAuth: { hasValidToken: false, tokenSource: null },
      requestMeta: { requestId: 'req-alpha', startedAtMs: 0 },
    }))
    .onError(({ error, set }) => {
      if (error instanceof DemoModeForbiddenError) {
        set.status = 403
        return { code: error.code }
      }
      return undefined
    })
    .use(
      createIntelligenceRoute({
        useCases: adminUseCases(alpha),
        lab: strict<LabUseCases>('lab', {}),
      })
    )

const read = async (target: ReturnType<typeof app>, path: string) => {
  const response = await target.handle(new Request(`http://api.internal${path}`))
  expect(response.status).toBe(200)
  return (await response.json()) as unknown
}

describe('AlphaFabric surfaces in demo mode', () => {
  it('serves the October comparison and the September core-only decision', async () => {
    const demo = app('demo')
    const body = await read(demo, '/dashboard/intelligence/investments')
    const view = investmentsDecisionViewSchema.parse(body)
    expect(view).toEqual(body as typeof view)
    expect(view.meta?.resources.length).toBe(3)
    expect(view.meta?.evidence.alphaTiltApplied).toBe(false)
    // What the decision stood on is frozen with it: regime, models, standings, strategies.
    expect(view.meta?.context).toMatchObject({
      regime: { mostLikely: 'normal', outOfDistribution: false },
      models: [
        { modelId: 'market.m0.fhs_shrunk', version: '1' },
        { modelId: 'market.m0s.short_history', version: '1' },
      ],
      promotedStrategies: [],
    })
    // The fictional one-year line says which reference it stands on.
    expect(
      view.meta?.forecasts.sources.find(source => source.instrumentId === 'demo:etf-bonds-eur')
    ).toMatchObject({ source: 'forecast_short_history' })
    expect(view.meta?.issues.some(issue => issue.startsWith('historique court (1 an) pour'))).toBe(
      true
    )
    expect(view.meta?.context?.standings).toContainEqual({
      modelId: 'market.vol.garch11',
      horizon: '21s',
      level: 'SHADOW',
    })
    const september = investmentsDecisionViewSchema.parse(
      await read(demo, '/dashboard/intelligence/episodes/demo-2026-09')
    )
    expect(september.meta).toBeNull()
    // Recommendations carry the comparison with doing nothing and its plausible range.
    const recommendations = view.accounts.flatMap(account => account.recommendations)
    const staged = recommendations.find(recommendation =>
      recommendation.id.includes(':meta:STAGED_PLAN:surplus:')
    )
    expect(staged?.why.some(line => line.includes('Gain attendu à 1 an'))).toBe(true)
    expect(staged?.expectedImpact.range?.level).toBe(0.1)
    expect(staged?.alternativesRejected.map(item => item.action)).toContain('Plan du cœur')
    // The concentration sale is held back: its gain does not survive the parameters.
    const held = recommendations.find(
      recommendation =>
        recommendation.action === 'ABSTAIN' && recommendation.instrument?.name === 'Action A'
    )
    expect(held?.abstentionCode).toBe('INSUFFICIENT_EVIDENCE')
    expect(held?.why.some(line => line.includes('prix moyen pondéré'))).toBe(true)
  })

  it('serves a deterministic analytical dashboard with intervals and no alpha claimed', async () => {
    const demo = app('demo')
    const body = await read(demo, '/dashboard/intelligence/performance')
    const view = performanceViewSchema.parse(body)
    expect(view).toEqual(body as typeof view)
    expect(view).toEqual(getDemoPerformance())
    expect(view.evidence).toMatchObject({
      status: 'NO_ALPHA_DEMONSTRATED',
      strategyGate: { status: 'NO_STRATEGY_REGISTERED', registered: 0 },
      engineOperational: true,
      collectingEvidence: true,
    })
    expect(view.portfolio).toMatchObject({ status: 'ready', months: 12, sufficiency: 'indicative' })
    expect(view.portfolio.arms.map(arm => arm.arm)).toEqual(
      expect.arrayContaining(['ADVISOR_ALL', 'PASSIVE_REFERENCE', 'DO_NOTHING'])
    )
    for (const row of view.marketForecasts.rows) {
      if (row.resolved > 0) expect(row.coverage90).not.toBeNull()
      else expect(row.abstained).toBeGreaterThan(0)
    }
    // Every registration has its verdict computed by the real gate on the fictional year.
    expect(view.research.registrations.every(row => row.latest !== null)).toBe(true)
    expect(view.research.evaluations.promote).toBe(0)
    expect(view.shadow.scored).toBeGreaterThan(0)
    expect(view.shadow.horizons.map(board => board.horizon)).toEqual(['3m', '1y'])
    expect(view.shadow.horizons[0]?.signTestPValue).not.toBeNull()
    expect(view.forecasting[0]?.family).toBe('household_flows')
  })

  it('adds the alpha, calibration, signal and next-month lines to the report', async () => {
    const body = await read(app('demo'), '/dashboard/intelligence/report')
    const report = monthlyReportSchema.parse(body)
    expect(report).toEqual(getDemoMonthlyReport('2026-10'))
    expect(report.alpha).toMatchObject({ status: 'NO_ALPHA_DEMONSTRATED', level: 'SHADOW' })
    expect(report.calibration).toMatchObject({ status: 'ready', modelId: 'market.m0.fhs_shrunk' })
    expect(report.signals.compared).toBeGreaterThan(0)
    expect(report.nextMonth.carryOver.map(item => item.action)).toEqual(['MOVE'])
    expect(report.dataQuality.marketIssues[0]).toContain('Stablecoin USDX')
  })

  it('is the same fixture on every read', () => {
    expect(getDemoInvestmentsView()).toEqual(getDemoInvestmentsView())
    expect(getDemoPerformance()).toEqual(getDemoPerformance())
  })
})

describe('AlphaFabric surfaces for the admin, over the real use cases', () => {
  it('reads the stored meta comparison of the latest decision', async () => {
    const admin = app('admin', alphaFake())
    const view = investmentsDecisionViewSchema.parse(
      await read(admin, '/dashboard/intelligence/investments')
    )
    expect(view.mode).toBe('admin')
    expect(view.episode?.id).toBe('demo-2026-10')
    expect(view.meta?.decisionHorizon).toBe('1y')
    expect(view.meta?.resources.map(resource => resource.kind)).toEqual(['surplus', 'line', 'line'])
    const september = investmentsDecisionViewSchema.parse(
      await read(admin, '/dashboard/intelligence/episodes/demo-2026-09')
    )
    expect(september.meta).toBeNull()
  })

  it('builds the dashboard from the registries, rollbacks and rejections included', async () => {
    const view = performanceViewSchema.parse(
      await read(app('admin', alphaFake()), '/dashboard/intelligence/performance')
    )
    expect(view.mode).toBe('admin')
    expect(view.evidence).toMatchObject({
      status: 'NO_ALPHA_DEMONSTRATED',
      level: 'SHADOW',
      engineOperational: true,
      collectingEvidence: false,
      since: '2025-11-03T20:00:00.000Z',
    })
    const reference = view.marketForecasts.rows[0]
    expect(reference).toMatchObject({
      modelId: 'market.m0.fhs_shrunk',
      kind: 'reference',
      issued: 30,
      resolved: 25,
    })
    expect(reference?.pitUniformity).not.toBeNull()
    expect(view.portfolio).toMatchObject({
      status: 'ready',
      fromDate: '2026-07-01',
      toDate: '2026-09-30',
      months: 3,
      sufficiency: 'too_short',
      episodes: 3,
    })
    expect(
      view.portfolio.arms.find(arm => arm.arm === 'ADVISOR_ALL')?.alphaVsPassive
    ).not.toBeNull()
    expect(view.research.evaluations).toEqual({ total: 2, promote: 1, continue: 0, reject: 1 })
    expect(view.research.registrations[0]?.latest?.checks[0]).toMatchObject({
      id: 'not_significantly_worse',
      passed: false,
    })
    expect(
      view.research.models.find(model => model.modelId === 'market.trend.tsmom_12m')?.history.at(-1)
    ).toMatchObject({ from: 'champion', to: 'rolled_back' })
    expect(view.shadow).toMatchObject({ decisions: 3, scored: 2 })
    expect(view.shadow.horizons[0]).toMatchObject({
      horizon: '3m',
      scored: 2,
      selectionConfirmed: 1,
      shadowBetter: 1,
      signTestPValue: 0.75,
    })
    // Nothing is scored at one year before the first year has passed.
    expect(view.shadow.horizons[1]).toMatchObject({
      horizon: '1y',
      scored: 0,
      confirmedShare: null,
    })
    expect(view.decisions).toMatchObject({ episodes: 2, executed: 2, notFollowed: 1 })
    // The September decision's horizon passed without a price: inconclusive, never invented.
    expect(view.counterfactuals[0]).toMatchObject({ episodeId: 'demo-2026-09', deltaEur: null })
  })

  it('shows empty sections, never the demo, when nothing has run yet', async () => {
    for (const alpha of [alphaFake({ empty: true }), undefined]) {
      const view = performanceViewSchema.parse(
        await read(app('admin', alpha), '/dashboard/intelligence/performance')
      )
      expect(view.mode).toBe('admin')
      expect(view.evidence).toEqual({
        status: 'NO_ALPHA_DEMONSTRATED',
        strategyGate: { status: 'NO_STRATEGY_REGISTERED', registered: 0 },
        forecastStatus: 'NO_FORECAST_IMPROVEMENT',
        level: 'NONE',
        engineOperational: false,
        collectingEvidence: false,
        since: null,
      })
      expect(view.portfolio.status).toBe('no_runs')
      expect(view.marketForecasts.rows).toEqual([])
      expect(view.research.registrations).toEqual([])
      expect(view.shadow.horizons.every(board => board.scored === 0)).toBe(true)
      expect(view.shadow.horizons.every(board => board.signTestPValue === null)).toBe(true)
      expect(view).not.toEqual(getDemoPerformance())
    }
  })

  it('reports the month with the registries’ calibration and the meta comparison', async () => {
    const report = monthlyReportSchema.parse(
      await read(app('admin', alphaFake()), '/dashboard/intelligence/report?month=2026-10')
    )
    expect(report.mode).toBe('admin')
    expect(report.alpha).toMatchObject({ status: 'NO_ALPHA_DEMONSTRATED', level: 'SHADOW' })
    expect(report.calibration).toMatchObject({ status: 'ready', resolved: 25 })
    expect(report.signals.scoreboard).toMatchObject({ horizon: '3m', scored: 2 })
    expect(report.signals.shadowDecisions).toBeGreaterThan(0)
    expect(report.nextMonth).toMatchObject({ month: '2026-11', gatesCollecting: 0 })
    expect(report.previousMonth?.month).toBe('2026-09')
  })
})

describe('Advisor narrative when the language model is down', () => {
  const failingNarrator: NonNullable<IntelligenceUseCasesDeps['narrator']> = async () => {
    throw new Error('upstream model 529 overloaded')
  }

  it('fails soft with an explicit code and records nothing', async () => {
    // The decision fake is strict: recordNarrative would throw if it were called.
    const useCases = createIntelligenceUseCases({
      ledger: ledgerFake(),
      decision: decisionFake(),
      graph: strict<IntelligenceUseCasesDeps['graph']>('graph', {}),
      research: researchFake(),
      listGoals: async () => [],
      evaluateRegulatoryStatus: (() => {
        throw new Error('unexpected regulatory evaluation')
      }) as unknown as IntelligenceUseCasesDeps['evaluateRegulatoryStatus'],
      now: () => NOW,
      newId: () => 'id',
      codeCommit: null,
      narrator: failingNarrator,
    })

    // Only the error class reaches the caller (for a log line), never the model message.
    expect(await useCases.writeNarrative('demo-2026-10')).toEqual({
      ok: false,
      code: 'NARRATOR_UNAVAILABLE',
      errorName: 'Error',
    })
  })

  it('answers 503 with the code and the request id, without the model error text', async () => {
    const admin = new Elysia({ prefix: '/dashboard' })
      .derive(() => ({
        auth: { mode: 'admin' as const },
        internalAuth: { hasValidToken: false, tokenSource: null },
        requestMeta: { requestId: 'req-narrative', startedAtMs: 0 },
      }))
      .use(
        createIntelligenceRoute({
          useCases: {
            ...adminUseCases(),
            writeNarrative: async () => ({
              ok: false as const,
              code: 'NARRATOR_UNAVAILABLE' as const,
              errorName: 'TimeoutError',
            }),
          },
          lab: strict<LabUseCases>('lab', {}),
        })
      )

    const response = await admin.handle(
      new Request('http://api.internal/dashboard/intelligence/episodes/demo-2026-10/narrative', {
        method: 'POST',
      })
    )

    expect(response.status).toBe(503)
    const body = (await response.json()) as Record<string, unknown>
    expect(body).toEqual({ ok: false, code: 'NARRATOR_UNAVAILABLE', requestId: 'req-narrative' })
  })
})
