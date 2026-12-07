import { createPrng } from '../../evaluation/prng'
import { distributionFromSamples } from '../../forecast/market/distribution'
import type { AggregatedForecast, ReturnDistribution } from '../../forecast/market/types'
import { DEFAULT_COST_MODEL } from '../../market/costs'
import { FRENCH_TAX_RULES_2026 } from '../../tax/rules'
import { runCoreDecision } from '../engine'
import type { DecisionHolding, DecisionInput } from '../types'
import { DEFAULT_META_ENGINE_CONFIG, type MetaDecisionInput, type ModelView } from './types'

/**
 * Fictional, deterministic households for the meta engine's tests and the
 * decision-robustness experiment (scripts/research/decision-invariance.ts).
 * Every amount, rate and forecast here is invented for the test; nothing is a
 * real holding or a real forecast.
 */

export const FIXTURE_WORLD = 'isin:FR0011550185'
export const FIXTURE_BONDS = 'isin:IE00B3F81R35'
export const FIXTURE_CTO_WORLD = 'isin:IE00B4L5Y983'

export const FIXTURE_HORIZONS = [
  { label: '63s', years: 0.25 },
  { label: '252s', years: 1 },
] as const

const rule = <T>(value: T) => ({ value, stale: false, source: 'fixture' })

export const fixtureCash = (accountId: string, valueEur: number): DecisionHolding => ({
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

export type FixtureHousehold = {
  readonly currentEur: number
  readonly livretAEur: number
  readonly peaWorldEur: number
  readonly peaWorldCostEur: number
  readonly ctoBondsEur: number
  readonly minActionGainEur: number
}

export const BASE_HOUSEHOLD: FixtureHousehold = {
  currentEur: 9_000,
  livretAEur: 9_000,
  peaWorldEur: 40_000,
  peaWorldCostEur: 30_000,
  ctoBondsEur: 10_000,
  minActionGainEur: 20,
}

export const fixtureCoreInput = (
  household: FixtureHousehold = BASE_HOUSEHOLD,
  overrides: Partial<DecisionInput> = {}
): DecisionInput => ({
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
    fixtureCash('current', household.currentEur),
    fixtureCash('livret-a', household.livretAEur),
    {
      accountId: 'pea',
      instrumentId: FIXTURE_WORLD,
      name: 'ETF monde PEA',
      isin: 'FR0011550185',
      assetClass: 'equity',
      isBroadIndex: true,
      peaEligible: true,
      quantity: 1_000,
      valueEur: household.peaWorldEur,
      costBasisEur: household.peaWorldCostEur,
      unitPriceEur: household.peaWorldEur / 1_000,
      priceAsOf: '2026-10-31',
    },
    {
      accountId: 'cto',
      instrumentId: FIXTURE_BONDS,
      name: 'ETF obligations euro',
      isin: 'IE00B3F81R35',
      assetClass: 'bond',
      isBroadIndex: true,
      peaEligible: false,
      quantity: 100,
      valueEur: household.ctoBondsEur,
      costBasisEur: household.ctoBondsEur,
      unitPriceEur: household.ctoBondsEur / 100,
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
    minActionGainEur: household.minActionGainEur,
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

/** Lognormal distribution of the simple return with an annual log excess return over a 2 % risk-free. */
export const fixtureDistribution = (
  excess: number,
  volatility: number,
  years: number,
  seed: number
): ReturnDistribution => {
  const prng = createPrng(seed)
  const riskFreeLog = Math.log(1.02) * years
  const samples = Float64Array.from(
    { length: 20_000 },
    () =>
      Math.exp(
        riskFreeLog +
          (excess - (volatility * volatility) / 2) * years +
          volatility * Math.sqrt(years) * prng.normal()
      ) - 1
  )
  return distributionFromSamples(samples, Math.exp(riskFreeLog) - 1)
}

export const fixtureForecast = (
  instrumentId: string,
  excess: number,
  volatility: number,
  seed: number
) => {
  const byHorizon = new Map<string, AggregatedForecast>()
  for (const horizon of FIXTURE_HORIZONS) {
    const distribution = fixtureDistribution(excess, volatility, horizon.years, seed)
    byHorizon.set(horizon.label, {
      instrumentId,
      horizon: { sessions: Math.round(horizon.years * 252), label: horizon.label },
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

/** A challenger's view of some instruments (one distribution per decision horizon). */
export const fixtureModelView = (
  modelId: string,
  evidenceLevel: ModelView['evidenceLevel'],
  views: ReadonlyArray<{ instrumentId: string; excess: number; volatility: number }>
): ModelView => ({
  modelId,
  evidenceLevel,
  distributions: new Map(
    views.map(view => [
      view.instrumentId,
      new Map(
        FIXTURE_HORIZONS.map(horizon => [
          horizon.label,
          fixtureDistribution(view.excess, view.volatility, horizon.years, 7),
        ])
      ),
    ])
  ),
})

export const fixtureMetaInput = (
  core: DecisionInput,
  overrides: Partial<MetaDecisionInput> = {}
): MetaDecisionInput => ({
  core: { input: core, output: runCoreDecision(core) },
  forecasts: new Map([
    [FIXTURE_WORLD, fixtureForecast(FIXTURE_WORLD, 0.035, 0.16, 1)],
    [FIXTURE_CTO_WORLD, fixtureForecast(FIXTURE_CTO_WORLD, 0.035, 0.16, 1)],
    [FIXTURE_BONDS, fixtureForecast(FIXTURE_BONDS, 0.008, 0.06, 2)],
  ]),
  horizons: FIXTURE_HORIZONS,
  correlation: {
    instrumentIds: [FIXTURE_WORLD, FIXTURE_CTO_WORLD, FIXTURE_BONDS],
    matrix: [
      [1, 0.99, 0.1],
      [0.99, 1, 0.1],
      [0.1, 0.1, 1],
    ],
  },
  proxies: new Map(),
  vehicles: [
    {
      instrumentId: FIXTURE_CTO_WORLD,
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

/**
 * Livret A and LDDS full, 12,5 k€ on the current account and a declared risk
 * aversion of 4: the best placement is worth a few tens of euros of certainty
 * equivalent, inside the uncertainty of the equity premium.
 */
export const thinMarginMetaInput = (): MetaDecisionInput => {
  const core = fixtureCoreInput({ ...BASE_HOUSEHOLD, currentEur: 12_500, livretAEur: 22_950 })
  const input: DecisionInput = {
    ...core,
    accounts: [
      ...core.accounts,
      {
        id: 'ldds',
        wrapper: 'LDDS',
        displayName: 'LDDS',
        venueId: null,
        openedAt: null,
        humanExecutionOnly: true,
      },
    ],
    holdings: [...core.holdings, fixtureCash('ldds', 12_000)],
  }
  const base = fixtureMetaInput(input)
  return { ...base, config: { ...base.config, riskAversionOverride: 4 } }
}

/** A pre-registered bearish challenger (can veto) and an unregistered bullish one (ignored). */
export const disagreeingModelViews = (): ModelView[] => [
  fixtureModelView('fixture.trend.bearish', 'SHADOW', [
    { instrumentId: FIXTURE_WORLD, excess: -0.01, volatility: 0.16 },
    { instrumentId: FIXTURE_CTO_WORLD, excess: -0.01, volatility: 0.16 },
  ]),
  fixtureModelView('fixture.llm.unregistered', 'NONE', [
    { instrumentId: FIXTURE_WORLD, excess: 0.15, volatility: 0.16 },
    { instrumentId: FIXTURE_CTO_WORLD, excess: 0.15, volatility: 0.16 },
  ]),
]
