import { describe, expect, it } from 'bun:test'
import {
  alphaEvidence,
  calibrationSummary,
  counterfactualPortfolio,
  gatesCollecting,
  leadingScoreboard,
  MIN_EFFECTIVE_PER_BUCKET,
  marketForecastScores,
  researchView,
  shadowDecisionSummary,
  type CounterfactualRunRow,
  type MarketCountRow,
  type MarketScoreRow,
  type RegistrationRow,
  type VerdictRow,
} from './performance-alpha'

const DAY = 86_400_000
const start = Date.parse('2026-01-05T20:00:00.000Z')

/** Weekly 21-session forecasts (a 29-day window): four overlap, about one in five counts. */
const scoreRows = (input: {
  modelId: string
  weeks: number
  inside: (week: number) => number
  probability?: number
}): MarketScoreRow[] =>
  Array.from({ length: input.weeks }, (_, week) => ({
    modelId: input.modelId,
    modelVersion: '1',
    horizon: '21s',
    issuedAt: new Date(start + week * 7 * DAY),
    resolvesAt: new Date(start + week * 7 * DAY + 29 * DAY),
    crps: 0.05 + week * 0.001,
    brierPositive: 0.25,
    pit: ((week * 7) % 10) / 10 + 0.05,
    inside90: input.inside(week),
    probPositive: input.probability ?? 0.52,
    outcome: week % 2 === 0 ? 0.01 : -0.01,
  }))

const counts = (modelId: string, issued: number, abstained = 0): MarketCountRow[] => [
  {
    modelId,
    modelVersion: '1',
    horizon: '21s',
    status: 'issued',
    count: issued,
    firstIssuedAt: new Date(start),
  },
  ...(abstained > 0
    ? [
        {
          modelId,
          modelVersion: '1',
          horizon: '21s',
          status: 'abstained' as const,
          count: abstained,
          firstIssuedAt: new Date(start),
        },
      ]
    : []),
]

describe('market forecast scores', () => {
  const rows = marketForecastScores({
    counts: [...counts('market.m0.fhs_shrunk', 30), ...counts('market.xsmom.12_1', 0, 30)],
    scores: scoreRows({
      modelId: 'market.m0.fhs_shrunk',
      weeks: 30,
      inside: week => (week % 5 === 0 ? 0 : 1),
    }),
    models: [
      {
        modelId: 'market.m0.fhs_shrunk',
        version: '1',
        family: 'market_returns',
        kind: 'reference',
        hypothesis: 'h',
        status: 'champion',
        history: [],
      },
    ],
    standings: new Map([['market.xsmom.12_1@21s', 'SHADOW' as const]]),
  })
  const reference = rows.find(row => row.modelId === 'market.m0.fhs_shrunk')
  const abstaining = rows.find(row => row.modelId === 'market.xsmom.12_1')

  it('counts every issued and abstained forecast and reads overlapping windows as fewer resolutions', () => {
    expect(reference).toMatchObject({ kind: 'reference', issued: 30, resolved: 30 })
    // 29-day windows issued weekly: only every fifth week is a new, non-overlapping window.
    expect(reference?.effectiveResolutions).toBe(6)
    expect(abstaining).toMatchObject({
      issued: 0,
      abstained: 30,
      resolved: 0,
      evidenceLevel: 'SHADOW',
      meanCrps: null,
      coverage90: null,
      pitUniformity: null,
      calibration: [],
    })
  })

  it('gives the 90 % coverage a Wilson interval at the effective count, not the raw count', () => {
    const coverage = reference?.coverage90
    expect(coverage?.estimate).toBeCloseTo(0.8, 6)
    expect(coverage?.lower ?? 1).toBeLessThan(0.5)
    expect(coverage?.upper ?? 0).toBeGreaterThan(0.95)
  })

  it('reports the PIT histogram, its uniformity test and only the probability buckets used', () => {
    expect(reference?.pitHistogram.reduce((sum, value) => sum + value, 0)).toBe(30)
    expect(reference?.pitUniformity?.pValue).toBeGreaterThan(0)
    expect(reference?.calibration).toHaveLength(1)
    const bucket = reference?.calibration[0]
    expect(bucket).toMatchObject({ lower: 0.45, upper: 0.55, count: 30, effectiveCount: 6 })
    expect(bucket?.measurable).toBe(6 >= MIN_EFFECTIVE_PER_BUCKET)
    expect(bucket?.interval?.lower ?? 1).toBeLessThan(bucket?.realizedFrequency ?? 0)
  })

  it('summarises the reference calibration for the monthly report', () => {
    expect(calibrationSummary(rows)).toMatchObject({
      status: 'ready',
      modelId: 'market.m0.fhs_shrunk',
      horizon: '21s',
      resolved: 30,
      effectiveResolutions: 6,
    })
    expect(calibrationSummary([])).toMatchObject({ status: 'no_resolutions', coverage90: null })
  })
})

const registration = (
  hash: string,
  modelId: string,
  horizon = '21s',
  kind: RegistrationRow['kind'] = 'forecast'
): RegistrationRow => ({
  hash,
  modelId,
  modelVersion: '1',
  kind,
  preregistration: {
    hypothesis: 'La volatilité conditionnelle améliore la distribution.',
    benchmark: 'market.m0.fhs_shrunk',
    metric: { name: `crps_scaled_by_reference_sd@${horizon}` },
    minimumEffect: 0.01,
    stoppingRule: { maxDurationDays: 1460 },
    ...(kind === 'strategy' ? { strategyRule: { minDeflatedSharpe: 0.95 } } : {}),
  },
  registeredAt: new Date('2026-01-01T00:00:00.000Z'),
})

/** Checks of a strategy-gate verdict: value net of fees, of taxes and under stressed costs. */
const netOfCost = (passed = true) =>
  ['net_of_fees', 'net_of_taxes', 'cost_stress'].map(id => ({
    id,
    passed: id === 'net_of_taxes' ? passed : true,
    value: 1,
    threshold: 0,
    detail: '',
  }))

const verdict = (
  hash: string,
  value: VerdictRow['verdict'],
  evidenceKind: VerdictRow['evidenceKind'] = 'prospective',
  extraChecks: unknown[] = []
): VerdictRow => ({
  registrationHash: hash,
  evaluatedAt: new Date('2026-06-01T00:00:00.000Z'),
  verdict: value,
  evidenceKind,
  checks: [
    { id: 'effective_resolutions', passed: false, value: 6, threshold: 24, detail: '6 sur 24' },
    { check: 'legacy', passed: true, value: { nested: true }, threshold: null, detail: 'ok' },
    'not a check',
    ...extraChecks,
  ],
})

describe('alpha evidence', () => {
  it('never reports net alpha for a forecast-gate promotion, only better forecasts', () => {
    const base = {
      counts: counts('market.m0.fhs_shrunk', 10),
      scores: [],
      registrations: [
        registration('h1', 'market.vol.garch11'),
        registration('s1', 'strategy.vol_satellite', '21s', 'strategy'),
      ],
      trials: 3,
    }
    const forecastOnly = alphaEvidence({
      ...base,
      verdicts: [verdict('h1', 'PROMOTE'), verdict('s1', 'CONTINUE')],
    })
    expect(forecastOnly).toMatchObject({
      status: 'NO_ALPHA_DEMONSTRATED',
      forecastStatus: 'FORECAST_BETTER_THAN_REFERENCE',
      level: 'PROMOTED',
    })
    // A strategy promoted on backtest evidence demonstrates nothing either.
    expect(
      alphaEvidence({
        ...base,
        verdicts: [verdict('h1', 'PROMOTE'), verdict('s1', 'PROMOTE', 'backtest', netOfCost())],
      }).status
    ).toBe('NO_ALPHA_DEMONSTRATED')
    // A PROMOTE without the strategy gate's net-of-cost checks is not a strategy-gate verdict.
    expect(
      alphaEvidence({
        ...base,
        verdicts: [verdict('h1', 'CONTINUE'), verdict('s1', 'PROMOTE')],
      })
    ).toMatchObject({
      status: 'NO_ALPHA_DEMONSTRATED',
      strategyGate: { status: 'COLLECTING', registered: 1 },
    })
    // Nor is one whose value after taxes failed.
    expect(
      alphaEvidence({
        ...base,
        verdicts: [
          verdict('h1', 'CONTINUE'),
          verdict('s1', 'PROMOTE', 'prospective', netOfCost(false)),
        ],
      }).status
    ).toBe('NO_ALPHA_DEMONSTRATED')
    // Only a prospective strategy-gate promotion, net of every cost, is net alpha.
    expect(
      alphaEvidence({
        ...base,
        verdicts: [verdict('h1', 'CONTINUE'), verdict('s1', 'PROMOTE', 'prospective', netOfCost())],
      })
    ).toMatchObject({
      status: 'ALPHA_DEMONSTRATED',
      strategyGate: { status: 'PROMOTED', registered: 1 },
      forecastStatus: 'NO_FORECAST_IMPROVEMENT',
    })
  })

  it('states that no strategy is registered, and reads the strategies in force only', () => {
    const base = { counts: counts('market.m0.fhs_shrunk', 10), scores: [], trials: 3 }
    expect(
      alphaEvidence({
        ...base,
        registrations: [registration('h1', 'market.vol.garch11')],
        verdicts: [verdict('h1', 'PROMOTE')],
      }).strategyGate
    ).toEqual({ status: 'NO_STRATEGY_REGISTERED', registered: 0 })
    // A strategy row without a sealed strategy rule is not a strategy registration.
    const unsealed = { ...registration('s0', 'strategy.x', '21s', 'strategy'), preregistration: {} }
    expect(
      alphaEvidence({ ...base, registrations: [unsealed], verdicts: [] }).strategyGate.status
    ).toBe('NO_STRATEGY_REGISTERED')
    // An amended registration is replaced by its amendment.
    const original = registration('s1', 'strategy.vol_satellite', '21s', 'strategy')
    const amendment = registration('s2', 'strategy.vol_satellite', '21s', 'strategy')
    amendment.preregistration.amends = 's1'
    expect(
      alphaEvidence({
        ...base,
        registrations: [original, amendment],
        verdicts: [verdict('s1', 'PROMOTE', 'prospective', netOfCost()), verdict('s2', 'REJECT')],
      })
    ).toMatchObject({
      status: 'NO_ALPHA_DEMONSTRATED',
      strategyGate: { status: 'REJECTED', registered: 1 },
    })
  })

  it('stays "no alpha demonstrated" while the forecast gates collect evidence', () => {
    const base = {
      counts: counts('market.m0.fhs_shrunk', 10),
      scores: [],
      registrations: [registration('h1', 'market.vol.garch11')],
      trials: 3,
    }
    expect(alphaEvidence({ ...base, verdicts: [verdict('h1', 'CONTINUE')] })).toMatchObject({
      status: 'NO_ALPHA_DEMONSTRATED',
      level: 'SHADOW',
      engineOperational: true,
      collectingEvidence: true,
      since: new Date(start).toISOString(),
    })
    // A backtest never demonstrates anything, even when its gate says PROMOTE.
    expect(
      alphaEvidence({ ...base, verdicts: [verdict('h1', 'PROMOTE', 'backtest')] }).status
    ).toBe('NO_ALPHA_DEMONSTRATED')
    expect(alphaEvidence({ ...base, verdicts: [verdict('h1', 'PROMOTE')] })).toMatchObject({
      status: 'NO_ALPHA_DEMONSTRATED',
      forecastStatus: 'FORECAST_BETTER_THAN_REFERENCE',
      level: 'PROMOTED',
      collectingEvidence: false,
    })
  })

  it('says the engine is idle and only backtests exist before any forecast', () => {
    expect(
      alphaEvidence({ counts: [], scores: [], registrations: [], verdicts: [], trials: 4 })
    ).toEqual({
      status: 'NO_ALPHA_DEMONSTRATED',
      strategyGate: { status: 'NO_STRATEGY_REGISTERED', registered: 0 },
      forecastStatus: 'NO_FORECAST_IMPROVEMENT',
      level: 'BACKTEST_ONLY',
      engineOperational: false,
      collectingEvidence: false,
      since: null,
    })
    expect(
      alphaEvidence({ counts: [], scores: [], registrations: [], verdicts: [], trials: 0 }).level
    ).toBe('NONE')
  })
})

describe('research ledger', () => {
  const view = researchView({
    trialsByKind: [
      { kind: 'backtest', count: 18 },
      { kind: 'shadow', count: 2 },
    ],
    verdictCounts: [
      { registrationHash: 'h1', verdict: 'CONTINUE', count: 40 },
      { registrationHash: 'h2', verdict: 'CONTINUE', count: 12 },
      { registrationHash: 'h2', verdict: 'REJECT', count: 1 },
    ],
    registrations: [
      registration('h1', 'market.vol.garch11'),
      registration('h2', 'market.vol.har', '63s'),
    ],
    verdicts: [verdict('h1', 'CONTINUE'), verdict('h2', 'REJECT')],
    models: [
      {
        modelId: 'market.trend.tsmom_12m',
        version: '1',
        family: 'market_returns',
        kind: 'challenger',
        hypothesis: 'h',
        status: 'rolled_back',
        history: [
          {
            fromStatus: null,
            toStatus: 'shadow',
            reason: 'registered',
            decidedAt: new Date('2026-01-01'),
          },
          {
            fromStatus: 'shadow',
            toStatus: 'champion',
            reason: 'gate PROMOTE (21s)',
            decidedAt: new Date('2026-05-01'),
          },
          {
            fromStatus: 'champion',
            toStatus: 'rolled_back',
            reason: 'gate REJECT (21s)',
            decidedAt: new Date('2026-07-01'),
          },
        ],
      },
    ],
    regime: {
      asOf: '2026-09-30',
      modelVersion: 'regime-1',
      mostLikely: 'stressed',
      outOfDistribution: 1,
      state: {
        probabilities: { calm: 0.1, normal: 0.3, stressed: 0.6 },
        changepoint: { detected: true, since: '2026-09-01' },
        missingDimensions: ['credit'],
      },
    },
  })

  it('counts every trial and every gate evaluation, failures included', () => {
    expect(view.trials).toEqual({
      total: 20,
      byKind: [
        { kind: 'backtest', count: 18 },
        { kind: 'shadow', count: 2 },
      ],
    })
    expect(view.evaluations).toEqual({ total: 53, promote: 0, continue: 52, reject: 1 })
    expect(gatesCollecting(view)).toBe(1)
  })

  it('reads each sealed registration with its latest verdict and only well-formed checks', () => {
    const har = view.registrations.find(row => row.hash === 'h2')
    expect(har).toMatchObject({
      modelId: 'market.vol.har',
      horizon: '63s',
      minimumEffect: 0.01,
      maxDurationDays: 1460,
      evaluations: 13,
      latest: { verdict: 'REJECT', evidenceKind: 'prospective' },
    })
    expect(har?.latest?.checks).toEqual([
      { id: 'effective_resolutions', passed: false, value: 6, threshold: 24, detail: '6 sur 24' },
      { id: 'legacy', passed: true, value: null, threshold: null, detail: 'ok' },
    ])
  })

  it('keeps the whole status history, rollbacks included, and the regime state', () => {
    expect(view.models[0]?.history.map(event => event.to)).toEqual([
      'shadow',
      'champion',
      'rolled_back',
    ])
    expect(view.regime).toEqual({
      asOf: '2026-09-30',
      modelVersion: 'regime-1',
      mostLikely: 'stressed',
      probabilities: [
        { state: 'calm', probability: 0.1 },
        { state: 'normal', probability: 0.3 },
        { state: 'stressed', probability: 0.6 },
      ],
      outOfDistribution: true,
      changepoint: true,
      missingDimensions: 1,
    })
  })
})

const run = (input: {
  arm: string
  returns: number[]
  computedAt?: string
  traded?: number
}): CounterfactualRunRow => {
  let value = 10_000
  const valuations = [{ date: '2026-01-01', liquidationNetEur: value }]
  for (const [index, monthly] of input.returns.entries()) {
    value *= 1 + monthly
    valuations.push({
      date: `2026-${String(index + 2).padStart(2, '0')}-01`,
      liquidationNetEur: value,
    })
  }
  return {
    arm: input.arm,
    fromDate: '2026-01-01',
    toDate: valuations.at(-1)?.date ?? '2026-01-01',
    computedAt: new Date(input.computedAt ?? '2026-10-01T06:00:00.000Z'),
    parameters: { episodes: ['e1', 'e2'] },
    valuations,
    metrics: {
      periods: input.returns.length,
      years: input.returns.length / 12,
      totalReturn: value / 10_000 - 1,
      cagr: null,
      volatility: 0.1,
      sharpe: 0.5,
      sortino: 0.7,
      maxDrawdown: -0.02,
      calmar: null,
      expectedShortfall95: -0.03,
      periodReturns: input.returns,
      feesPaidEur: 12.5,
      taxesPaidByYear: { '2026': 30, '2027': 5 },
      tradedNotionalEur: input.traded ?? 0,
    },
    flags: [],
  }
}

describe('counterfactual portfolio', () => {
  it('says so when no run exists', () => {
    expect(counterfactualPortfolio([])).toMatchObject({
      status: 'no_runs',
      months: 0,
      sufficiency: 'too_short',
      arms: [],
      growth: [],
    })
  })

  it('reads the latest run only and flags a short history as too short', () => {
    const portfolio = counterfactualPortfolio([
      run({ arm: 'DO_NOTHING', returns: [0.01, 0.01], computedAt: '2026-09-01T06:00:00.000Z' }),
      run({ arm: 'DO_NOTHING', returns: [0.01, -0.01, 0.02, 0.0] }),
      run({ arm: 'PASSIVE_REFERENCE', returns: [0.012, -0.008, 0.018, 0.001] }),
      run({ arm: 'ADVISOR_ALL', returns: [0.013, -0.009, 0.021, 0.002], traded: 4_000 }),
    ])
    expect(portfolio).toMatchObject({
      status: 'ready',
      months: 4,
      sufficiency: 'too_short',
      episodes: 2,
      computedAt: '2026-10-01T06:00:00.000Z',
    })
    expect(portfolio.arms.map(arm => arm.arm)).toEqual([
      'ADVISOR_ALL',
      'PASSIVE_REFERENCE',
      'DO_NOTHING',
    ])
    const advisor = portfolio.arms[0]
    expect(advisor?.months).toBe(4)
    expect(advisor?.taxesEur).toBe(35)
    expect(advisor?.turnover ?? 0).toBeGreaterThan(0)
    // Annualised active return over each benchmark, with its bootstrap interval.
    const alpha = advisor?.alphaVsPassive
    expect(alpha?.estimate).toBeCloseTo(12 * ((0.001 - 0.001 + 0.003 + 0.001) / 4), 6)
    expect(alpha?.lower ?? 1).toBeLessThanOrEqual(alpha?.estimate ?? 0)
    expect(alpha?.upper ?? 0).toBeGreaterThanOrEqual(alpha?.estimate ?? 1)
    expect(portfolio.arms.find(arm => arm.arm === 'PASSIVE_REFERENCE')?.alphaVsPassive).toBeNull()
    // The charted arms grow from 100 on the time-weighted returns.
    const growth = portfolio.growth.find(series => series.arm === 'ADVISOR_ALL')
    expect(growth?.points[0]).toEqual({ date: '2026-01-01', value: 100 })
    expect(growth?.points).toHaveLength(5)
    expect(growth?.points.at(-1)?.value).toBeCloseTo(100 * 1.013 * 0.991 * 1.021 * 1.002, 3)
  })

  it('calls twelve months indicative and three years sufficient, and needs three months for alpha', () => {
    const months = (count: number) => Array.from({ length: count }, (_, index) => (index % 3) / 100)
    expect(
      counterfactualPortfolio([run({ arm: 'DO_NOTHING', returns: months(12) })]).sufficiency
    ).toBe('indicative')
    expect(
      counterfactualPortfolio([run({ arm: 'DO_NOTHING', returns: months(36) })]).sufficiency
    ).toBe('sufficient')
    const short = counterfactualPortfolio([
      run({ arm: 'DO_NOTHING', returns: [0.01, 0.02] }),
      run({ arm: 'ADVISOR_ALL', returns: [0.02, 0.01] }),
    ])
    expect(short.arms.find(arm => arm.arm === 'ADVISOR_ALL')?.alphaVsDoNothing).toBeNull()
  })
})

describe('shadow decision summary', () => {
  const outcome = (realisedDifferenceEur: number, exAnteMarginEur: number | null = 10) => ({
    verdict:
      Math.abs(realisedDifferenceEur) <= 1
        ? ('tie' as const)
        : realisedDifferenceEur > 0
          ? ('shadow_better' as const)
          : ('selection_confirmed' as const),
    realisedDifferenceEur,
    exAnteMarginEur,
  })

  it('tells per horizon whether the choice beat what it rejected, with intervals and the sign test', () => {
    const summary = shadowDecisionSummary({
      byKind: [
        { kind: 'CORE_PLAN_HALF', origin: 'meta', decisions: 4, scored: 6 },
        { kind: 'SATELLITE', origin: 'satellite_shadow', decisions: 2, scored: 1 },
      ],
      outcomesByHorizon: [
        {
          horizon: '3m',
          outcomes: [
            outcome(-20),
            outcome(-12),
            outcome(10, null),
            outcome(-5),
            outcome(0.5),
            outcome(-30),
          ],
        },
        { horizon: '1y', outcomes: [] },
      ],
    })
    expect(summary).toMatchObject({ decisions: 6, scored: 7 })
    const [threeMonths, oneYear] = summary.horizons
    expect(threeMonths).toMatchObject({
      horizon: '3m',
      scored: 6,
      selectionConfirmed: 4,
      shadowBetter: 1,
      ties: 1,
      meanExAnteMarginEur: 10,
    })
    // Four of five decided outcomes confirmed the selection: P(X ≥ 4 | n = 5, 1/2) = 6/32.
    expect(threeMonths?.signTestPValue).toBeCloseTo(6 / 32, 4)
    expect(threeMonths?.confirmedShare?.estimate).toBeCloseTo(0.8, 4)
    expect(threeMonths?.confirmedShare?.lower ?? 1).toBeLessThan(0.8)
    expect(threeMonths?.meanRealisedDifferenceEur?.estimate).toBeCloseTo(
      (-20 - 12 + 10 - 5 + 0.5 - 30) / 6,
      2
    )
    // Nothing to score before the first horizon passes: no figure, no claim.
    expect(oneYear).toEqual({
      horizon: '1y',
      scored: 0,
      selectionConfirmed: 0,
      shadowBetter: 0,
      ties: 0,
      confirmedShare: null,
      meanRealisedDifferenceEur: null,
      meanExAnteMarginEur: null,
      signTestPValue: null,
    })
    expect(leadingScoreboard(summary)?.horizon).toBe('3m')
    expect(
      leadingScoreboard(shadowDecisionSummary({ byKind: [], outcomesByHorizon: [] }))
    ).toBeNull()
  })
})
