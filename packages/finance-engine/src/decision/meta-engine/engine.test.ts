import { describe, expect, it } from 'bun:test'
import { createPrng } from '../../evaluation/prng'
import { distributionFromSamples } from '../../forecast/market/distribution'
import type { AggregatedForecast } from '../../forecast/market/types'
import { DEFAULT_COST_MODEL } from '../../market/costs'
import { FRENCH_TAX_RULES_2026 } from '../../tax/rules'
import { runCoreDecision } from '../engine'
import type { DecisionHolding, DecisionInput } from '../types'
import { applyMetaDecision } from './apply'
import { buildCandidateSet } from './candidates'
import { impliedRiskAversion, runMetaDecision } from './engine'
import { DEFAULT_META_ENGINE_CONFIG, type MetaDecisionInput } from './types'

const rule = <T>(value: T) => ({ value, stale: false, source: 'test' })
const cash = (accountId: string, valueEur: number): DecisionHolding => ({
  accountId,
  instrumentId: 'cash:EUR',
  name: 'Euros',
  isin: null,
  assetClass: 'cash',
  isBroadIndex: false,
  peaEligible: null,
  quantity: valueEur,
  valueEur,
  costBasisEur: valueEur,
  unitPriceEur: 1,
  priceAsOf: '2026-10-31',
})
const WORLD = 'isin:FR0011550185'
const BONDS = 'isin:IE00B3F81R35'
const CTO_WORLD = 'isin:IE00B4L5Y983'

const coreInput = (overrides: Partial<DecisionInput> = {}): DecisionInput => ({
  asOf: '2026-11-02',
  decidedAt: '2026-11-02T07:30:00.000Z',
  knowledgeWatermark: '2026-11-02T07:00:00.000Z',
  accounts: [
    {
      id: 'current',
      wrapper: 'CURRENT',
      displayName: 'Compte courant',
      venueId: null,
      openedAt: null,
      humanExecutionOnly: true,
    },
    {
      id: 'livret-a',
      wrapper: 'LIVRET_A',
      displayName: 'Livret A',
      venueId: null,
      openedAt: null,
      humanExecutionOnly: true,
    },
    {
      id: 'pea',
      wrapper: 'PEA',
      displayName: 'PEA',
      venueId: 'trade_republic',
      openedAt: '2019-03-01',
      humanExecutionOnly: true,
    },
    {
      id: 'cto',
      wrapper: 'CTO',
      displayName: 'IBKR',
      venueId: 'ibkr_ie',
      openedAt: null,
      humanExecutionOnly: true,
    },
  ],
  holdings: [
    cash('current', 9_000),
    cash('livret-a', 9_000),
    {
      accountId: 'pea',
      instrumentId: WORLD,
      name: 'ETF monde PEA',
      isin: 'FR0011550185',
      assetClass: 'equity',
      isBroadIndex: true,
      peaEligible: true,
      quantity: 1_000,
      valueEur: 40_000,
      costBasisEur: 30_000,
      unitPriceEur: 40,
      priceAsOf: '2026-10-31',
    },
    {
      accountId: 'cto',
      instrumentId: BONDS,
      name: 'ETF obligations euro',
      isin: 'IE00B3F81R35',
      assetClass: 'bond',
      isBroadIndex: true,
      peaEligible: false,
      quantity: 100,
      valueEur: 10_000,
      costBasisEur: 10_000,
      unitPriceEur: 100,
      priceAsOf: '2026-10-31',
    },
  ],
  household: {
    essentialMonthlySpendEur: 2_000,
    monthlyNetIncomeEur: 3_500,
    incomeStability: 'stable',
    bufferMonthsOverride: null,
    maxDrawdownTolerance: 0.25,
    marginalTaxRate: 0.3,
    lepEligible: false,
  },
  goals: [],
  policy: {
    id: 1,
    coreTargets: { equity: 0.8, bond: 0.2 },
    bands: { equity: 0.05, bond: 0.05 },
    singleLineCap: 0.07,
    singleLineBand: 0.01,
    cryptoCap: 0.05,
    satelliteCap: 0.05,
    minActionGainEur: 20,
    approvedBy: 'owner',
  },
  rules: {
    livretARate: rule(0.017),
    lddsRate: rule(0.017),
    lepRate: rule(0.025),
    livretACap: rule(22_950),
    lddsCap: rule(12_000),
    lepCap: rule(10_000),
    peaCap: rule(150_000),
    pfuRate: rule(0.314),
    cryptoFlatRate: rule(0.314),
    deadlines: [],
    regulatedRatesNextRevision: '2027-02-01',
  },
  venues: [
    { id: 'trade_republic', name: 'Trade Republic', authorization: 'authorized', evidence: 'AMF' },
    { id: 'ibkr_ie', name: 'IBKR Ireland', authorization: 'authorized', evidence: 'AMF' },
    {
      id: 'binance_fr',
      name: 'Binance France',
      authorization: 'struck_off',
      evidence: 'AMF, radiée le 2026-07-02',
    },
  ],
  tokens: [],
  dataQuality: { holdingsObservedAt: {}, priceMaxAgeDays: 5, issues: [] },
  monthlyContributionEur: 800,
  ...overrides,
})

const HORIZONS = [
  { label: '63s', years: 0.25 },
  { label: '252s', years: 1 },
]

/** Lognormal forecast with an annual log excess return and volatility over a 2 % risk-free. */
const forecast = (instrumentId: string, excess: number, volatility: number, seed: number) => {
  const byHorizon = new Map<string, AggregatedForecast>()
  for (const horizon of HORIZONS) {
    const prng = createPrng(seed)
    const riskFreeLog = Math.log(1.02) * horizon.years
    const samples = Float64Array.from(
      { length: 20_000 },
      () =>
        Math.exp(
          riskFreeLog +
            (excess - (volatility * volatility) / 2) * horizon.years +
            volatility * Math.sqrt(horizon.years) * prng.normal()
        ) - 1
    )
    const distribution = distributionFromSamples(samples, Math.exp(riskFreeLog) - 1)
    byHorizon.set(horizon.label, {
      instrumentId,
      horizon: {
        sessions: Math.round(horizon.years * 252),
        label: horizon.label as '63s' | '252s',
      },
      knowledgeCutoff: '2026-11-01T22:00:00.000Z',
      reference: distribution,
      aggregate: distribution,
      members: [{ modelId: 'market.m0.fhs_shrunk', version: '1', weight: 1 }],
      modelDisagreement: 0,
      modelUncertainty: 1,
      evidenceLevel: 'SHADOW',
      alphaTiltWeight: 0,
      dataQuality: 1,
    })
  }
  return byHorizon
}

const metaInput = (
  core: DecisionInput,
  overrides: Partial<MetaDecisionInput> = {}
): MetaDecisionInput => ({
  core: { input: core, output: runCoreDecision(core) },
  forecasts: new Map([
    [WORLD, forecast(WORLD, 0.035, 0.16, 1)],
    [CTO_WORLD, forecast(CTO_WORLD, 0.035, 0.16, 1)],
    [BONDS, forecast(BONDS, 0.008, 0.06, 2)],
  ]),
  horizons: HORIZONS,
  correlation: {
    instrumentIds: [WORLD, CTO_WORLD, BONDS],
    matrix: [
      [1, 0.99, 0.1],
      [0.99, 1, 0.1],
      [0.1, 0.1, 1],
    ],
  },
  proxies: new Map(),
  vehicles: [
    {
      instrumentId: CTO_WORLD,
      name: 'ETF monde (CTO)',
      assetClass: 'equity',
      peaEligible: false,
      wrappers: ['CTO'],
    },
  ],
  regime: null,
  costModel: DEFAULT_COST_MODEL,
  feeScheduleOfVenue: {
    trade_republic: 'trade_republic',
    ibkr_ie: 'ibkr',
    binance_fr: 'crypto_exchange',
  },
  taxRuleSet: FRENCH_TAX_RULES_2026,
  satellite: { promoted: [], shadow: [] },
  config: { ...DEFAULT_META_ENGINE_CONFIG, scenarioCount: 4_000 },
  ...overrides,
})

const kinds = (decision: ReturnType<typeof runMetaDecision>, resource: string) =>
  decision.candidates
    .filter(candidate => candidate.resource === resource)
    .map(candidate => candidate.kind)
    .sort()

describe('meta decision engine', () => {
  it('builds the complete candidate set before selecting anything', () => {
    const decision = runMetaDecision(metaInput(coreInput()))
    expect(decision.candidates[0]?.kind).toBe('DO_NOTHING')
    expect(kinds(decision, 'surplus')).toEqual(
      expect.arrayContaining([
        'KEEP_CASH',
        'PARK_DEFENSIVE',
        'CORE_PLAN',
        'CORE_PLAN_HALF',
        'STAGED_PLAN',
        'ALT_WRAPPER',
      ])
    )
    // Every candidate carries its after-tax, after-fee metrics at both horizons.
    for (const candidate of decision.candidates)
      expect(candidate.metrics.map(row => row.horizon)).toEqual(['63s', '252s'])
  })

  it('implies a risk aversion consistent with the owner policy', () => {
    const risk = impliedRiskAversion(metaInput(coreInput()))
    expect(risk.source).toBe('implied_by_policy')
    expect(risk.value).toBeGreaterThan(1.5)
    expect(risk.value).toBeLessThan(4)
  })

  it('invests the surplus when it beats doing nothing, and prefers the old PEA to the CTO', () => {
    const decision = runMetaDecision(metaInput(coreInput()))
    const surplus = decision.candidates.filter(candidate => candidate.resource === 'surplus')
    const chosen = surplus.find(candidate => candidate.status === 'selected')
    expect(chosen?.kind).not.toBe('KEEP_CASH')
    const gain = (kind: string) =>
      surplus.find(candidate => candidate.kind === kind)?.metrics[1]?.deltaCeEur as number
    expect(gain('CORE_PLAN')).toBeGreaterThan(gain('KEEP_CASH'))
    // Same exposure, CTO taxed at 31.4 % on gains vs 18.6 % in a PEA older than 5 years.
    expect(gain('ALT_WRAPPER')).toBeLessThan(gain('CORE_PLAN'))
    expect(decision.plan.metrics[1]?.deltaCeEur as number).toBeGreaterThan(0)
  })

  it('chooses to do nothing, and says why, when no gain clears the threshold', () => {
    const core = coreInput()
    const decision = runMetaDecision(
      metaInput({ ...core, policy: { ...core.policy, minActionGainEur: 1_000_000 } })
    )
    const chosen = decision.candidates.find(
      candidate => candidate.resource === 'surplus' && candidate.status === 'selected'
    )
    expect(chosen?.kind).toBe('KEEP_CASH')
    const plan = decision.candidates.find(candidate => candidate.kind === 'CORE_PLAN')
    expect(plan?.rejectionReason).toContain('sous le seuil')
    // A rejected plan with a positive expected gain is kept as a shadow decision.
    expect(decision.shadow.some(item => item.kind === 'CORE_PLAN')).toBe(true)
  })

  it('treats a regulatory exit as mandatory: holding is infeasible', () => {
    const core = coreInput()
    const crypto: DecisionInput = {
      ...core,
      accounts: [
        ...core.accounts,
        {
          id: 'binance',
          wrapper: 'CRYPTO',
          displayName: 'Binance',
          venueId: 'binance_fr',
          openedAt: null,
          humanExecutionOnly: true,
        },
      ],
      holdings: [
        ...core.holdings,
        {
          accountId: 'binance',
          instrumentId: 'crypto:BTC',
          name: 'Bitcoin',
          isin: null,
          assetClass: 'crypto',
          isBroadIndex: false,
          peaEligible: false,
          quantity: 0.02,
          valueEur: 1_500,
          costBasisEur: 1_000,
          unitPriceEur: 75_000,
          priceAsOf: '2026-11-01',
        },
      ],
    }
    const decision = runMetaDecision(metaInput(crypto))
    const line = decision.candidates.filter(candidate =>
      candidate.resource.startsWith('line:binance')
    )
    expect(line.find(candidate => candidate.kind === 'HOLD')?.status).toBe('infeasible')
    expect(line.find(candidate => candidate.status === 'selected')?.mandatory).toBe(true)
    // No forecast for bitcoin here: the class prior is used, and said.
    expect(decision.forecastSources['crypto:BTC']).toBe('class_prior')
    expect(decision.issues.some(issue => issue.includes('crypto:BTC'))).toBe(true)
  })

  it('never tilts the core without promoted evidence and keeps satellite ideas in shadow', () => {
    const decision = runMetaDecision(
      metaInput(coreInput(), {
        satellite: {
          promoted: [],
          shadow: [
            {
              strategyId: 'market.trend.tsmom_12m',
              instrumentId: CTO_WORLD,
              expectedExcess: 0.02,
              evidenceLevel: 'SHADOW',
              weight: 0,
            },
          ],
        },
      })
    )
    expect(decision.evidence.alphaTiltApplied).toBe(false)
    expect(decision.evidence.statement).toContain('Aucun avantage prédictif démontré')
    const satellite = decision.candidates.find(candidate => candidate.kind === 'SATELLITE')
    expect(satellite?.status).toBe('infeasible')
    expect(satellite?.violations).toContain('stratégie non promue')
    expect(decision.shadow.some(item => item.kind === 'SATELLITE')).toBe(true)
  })

  it('is deterministic', () => {
    const input = metaInput(coreInput())
    expect(runMetaDecision(input)).toEqual(runMetaDecision(input))
  })

  it('values the baseline at the household wealth, cash included', () => {
    const set = buildCandidateSet(metaInput(coreInput()))
    expect(set.baseline.cash.get('current')).toBe(9_000)
    expect(set.baseline.positions.map(position => position.instrumentId).sort()).toEqual(
      [WORLD, BONDS].sort()
    )
    expect(runMetaDecision(metaInput(coreInput())).initialWealthEur).toBe(68_000)
  })
})

describe('applying the meta decision to the recommendations', () => {
  it('keeps the core plan when it wins and adds the comparison', () => {
    const input = metaInput(coreInput())
    const decision = runMetaDecision(input)
    const applied = applyMetaDecision(input.core.output, decision, '2026-11-02')
    const buys = applied.recommendations.filter(
      rec => rec.action === 'BUY' || rec.action === 'CONTRIBUTE'
    )
    expect(buys.length).toBeGreaterThan(0)
    for (const rec of buys) {
      expect(rec.why.some(line => line.includes('Équivalent certain'))).toBe(true)
      expect(
        rec.alternativesRejected.some(alternative => alternative.action.includes('liquidités'))
      ).toBe(true)
    }
  })

  it('turns a "do nothing" win into a WAIT recommendation and a HOLD headline', () => {
    const core = coreInput()
    const input = metaInput({ ...core, policy: { ...core.policy, minActionGainEur: 1_000_000 } })
    const applied = applyMetaDecision(input.core.output, runMetaDecision(input), '2026-11-02')
    const wait = applied.recommendations.find(rec => rec.action === 'WAIT')
    expect(wait?.summary).toContain('Garder l’excédent en liquidités')
    expect(wait?.why[0]).toContain('Ne rien faire est une décision')
    expect(
      applied.recommendations.some(rec => rec.action === 'BUY' || rec.action === 'CONTRIBUTE')
    ).toBe(false)
    expect(applied.headline.verdict).toBe('HOLD')
  })
})
