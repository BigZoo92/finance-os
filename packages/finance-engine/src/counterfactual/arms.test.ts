import { describe, expect, it } from 'bun:test'
import type { CandidateEvaluation, PrimitiveAction } from '../decision/meta-engine/types'
import type { DecisionAccount, DecisionHolding } from '../decision/types'
import { DEFAULT_COST_MODEL } from '../market/costs'
import { createMarketIndex } from '../market/panel'
import { createSyntheticMarket, weekdaySessions } from '../market/synthetic'
import { FRENCH_TAX_RULES_2026 } from '../tax/rules'
import { scoreShadowDecision, shadowScoreboard } from './alternatives'
import { primitivesForArm, runCounterfactuals, type EpisodeForCounterfactual } from './arms'

const sessions = weekdaySessions('2025-01-01', 300)
const store = createSyntheticMarket({
  seed: 4,
  start: '2025-01-01',
  sessions: 300,
  instruments: [{ id: 'WORLD', annualDrift: 0.4, annualVolatility: 0.1 }],
})
const accounts: DecisionAccount[] = [
  {
    id: 'current',
    wrapper: 'CURRENT',
    displayName: 'Courant',
    venueId: null,
    openedAt: null,
    humanExecutionOnly: true,
  },
  {
    id: 'pea',
    wrapper: 'PEA',
    displayName: 'PEA',
    venueId: 'trade_republic',
    openedAt: '2015-01-01',
    humanExecutionOnly: true,
  },
]
const holdings: DecisionHolding[] = [
  {
    accountId: 'current',
    instrumentId: 'cash:EUR',
    name: 'Euros',
    isin: null,
    assetClass: 'cash',
    isBroadIndex: false,
    peaEligible: null,
    quantity: 10_000,
    valueEur: 10_000,
    costBasisEur: 10_000,
    unitPriceEur: 1,
    priceAsOf: '2025-01-01',
  },
]
const buy = (amount: number, book: 'core' | 'satellite' = 'core'): PrimitiveAction => ({
  action: 'BUY',
  book,
  instrumentId: 'WORLD',
  instrumentName: 'World',
  accountId: 'pea',
  wrapper: 'PEA',
  fundingAccountId: 'current',
  amountEur: amount,
  timing: 'now',
  opensAccount: false,
})
const park: PrimitiveAction = {
  action: 'PARK',
  book: 'core',
  instrumentId: null,
  instrumentName: null,
  accountId: 'virtual:LIVRET_A',
  wrapper: 'LIVRET_A',
  fundingAccountId: 'current',
  amountEur: 4_000,
  timing: 'now',
  opensAccount: true,
}
const candidate = (overrides: Partial<CandidateEvaluation>): CandidateEvaluation => ({
  id: 'c',
  resource: 'surplus',
  kind: 'CORE_PLAN',
  origin: 'wealth_core',
  label: 'Plan du cœur',
  primitives: [],
  violations: [],
  mandatory: false,
  coreRecommendationIds: [],
  immediateCostEur: 0,
  feesEur: 0,
  taxesEur: 0,
  metrics: [],
  status: 'rejected',
  rejectionReason: null,
  ...overrides,
})
const episode: EpisodeForCounterfactual = {
  id: 'ep-1',
  decidedAt: `${sessions[10]}T08:00:00.000Z`,
  flash: false,
  holdings,
  accounts,
  rules: {
    livretARate: { value: 0.03, stale: false, source: 'test' },
    lddsRate: null,
    lepRate: null,
  },
  candidates: [
    candidate({
      id: 'do',
      resource: 'portfolio',
      kind: 'DO_NOTHING',
      origin: 'baseline',
      status: 'selected',
    }),
    candidate({ id: 'core', kind: 'CORE_PLAN', primitives: [buy(6_000)], status: 'rejected' }),
    candidate({
      id: 'park',
      kind: 'PARK_DEFENSIVE',
      origin: 'meta',
      primitives: [park],
      status: 'selected',
    }),
    candidate({
      id: 'sat',
      resource: 'satellite:market.trend.tsmom_12m:WORLD',
      kind: 'SATELLITE',
      origin: 'satellite_shadow',
      label: 'market.trend.tsmom_12m → World',
      primitives: [buy(500, 'satellite')],
      violations: ['stratégie non promue'],
      status: 'infeasible',
    }),
  ],
}

const run = (arms: Parameters<typeof runCounterfactuals>[0]['arms']) =>
  runCounterfactuals({
    index: createMarketIndex(store),
    mode: 'research',
    priceCutoff: `${sessions.at(-1)}T23:00:00.000Z`,
    episodes: [episode],
    arms,
    valuationDates: [sessions[0] as string, sessions[120] as string, sessions.at(-1) as string],
    costModel: DEFAULT_COST_MODEL,
    feeScheduleOfVenue: { trade_republic: 'trade_republic' },
    taxRuleSet: FRENCH_TAX_RULES_2026,
  })

describe('counterfactual arms', () => {
  it('derive each arm from the candidates recorded at decision time', () => {
    expect(primitivesForArm('DO_NOTHING', episode)).toEqual([])
    expect(primitivesForArm('ADVISOR_ALL', episode)).toEqual([park])
    expect(primitivesForArm('CORE_ONLY', episode)).toEqual([buy(6_000)])
    expect(primitivesForArm('PASSIVE_REFERENCE', episode)).toEqual([buy(6_000)])
    expect(primitivesForArm('CHALLENGER:market.trend.tsmom_12m', episode)).toEqual([
      park,
      buy(500, 'satellite'),
    ])
    expect(primitivesForArm('CHALLENGER:market.vol.garch11', episode)).toEqual([park])
    expect(primitivesForArm('NO_FLASH', episode)).toEqual([park])
    expect(primitivesForArm('FLASH_ONLY', episode)).toEqual([])
  })

  it('simulates every arm on the same prices, costs and taxes', () => {
    const results = run(['DO_NOTHING', 'ADVISOR_ALL', 'CORE_ONLY'])
    const final = (arm: string) =>
      results.find(result => result.arm === arm)?.simulation.valuations.at(-1)
        ?.liquidationNetEur as number
    // Doing nothing keeps 10 000 € idle on the current account.
    expect(final('DO_NOTHING')).toBeCloseTo(10_000, 6)
    // Parking 4 000 € at 3 % earns interest, tax-free.
    expect(final('ADVISOR_ALL')).toBeGreaterThan(10_000)
    expect(final('ADVISOR_ALL')).toBeLessThan(10_000 + 4_000 * 0.03 * 1.3)
    // The core's plan bought a fund that rose 40 % a year: more, but after a fee.
    const core = results.find(result => result.arm === 'CORE_ONLY')
    expect(core?.simulation.fills).toHaveLength(1)
    expect(core?.simulation.feesPaidEur as number).toBeGreaterThan(0)
    expect(final('CORE_ONLY')).toBeGreaterThan(final('ADVISOR_ALL'))
    // Internal transfers are not counted as contributions.
    for (const result of results)
      expect(result.simulation.valuations.at(-1)?.cumulativeExternalFlowsEur).toBeCloseTo(0, 10)
  })
})

describe('shadow decisions', () => {
  const base = {
    index: createMarketIndex(store),
    mode: 'research' as const,
    priceCutoff: `${sessions.at(-1)}T23:00:00.000Z`,
    costModel: DEFAULT_COST_MODEL,
    feeScheduleOfVenue: { trade_republic: 'trade_republic' },
    taxRuleSet: FRENCH_TAX_RULES_2026,
  }
  // The engine parked the surplus; the core's purchase of a fund rising 40 % a year was rejected.
  const shadow = {
    id: 'ep-1:core',
    resource: 'surplus',
    primitives: [buy(6_000)],
    metrics: [{ horizon: '1y', deltaCeEur: 20 }],
  }
  const withSelectedMetrics: EpisodeForCounterfactual = {
    ...episode,
    candidates: episode.candidates.map(item =>
      item.id === 'park'
        ? {
            ...item,
            metrics: [
              {
                horizon: '1y',
                meanWealthEur: 10_120,
                certaintyEquivalentEur: 10_110,
                deltaCeEur: 50,
                deltaCeStdErrEur: 5,
                cvar95Eur: 9_900,
                probLoss: 0,
                probBelowGoal: null,
              },
            ],
          }
        : item
    ),
  }

  it('replays the rejected plan against the selection and explains the miss', () => {
    const outcome = scoreShadowDecision({
      base,
      episode: withSelectedMetrics,
      shadow,
      horizon: { label: '1y', endDate: sessions[270] as string },
    })
    expect(outcome.verdict).toBe('shadow_better')
    expect(outcome.realisedDifferenceEur).toBeGreaterThan(1_000)
    expect(outcome.feesEur.shadow).toBeGreaterThan(outcome.feesEur.selected)
    // The process ranked the selection higher ex ante: the miss is luck, not process.
    expect(outcome.exAnteMarginEur).toBe(30)
    expect(outcome.postmortem?.primaryCause).toBe('bad_luck')
  })

  it('confirms the selection when the rejected plan would have done worse', () => {
    const outcome = scoreShadowDecision({
      base,
      episode: withSelectedMetrics,
      shadow: { ...shadow, id: 'ep-1:nothing', primitives: [] },
      horizon: { label: '1y', endDate: sessions[270] as string },
    })
    // Parking at 3 % beats leaving the money idle.
    expect(outcome.verdict).toBe('selection_confirmed')
    expect(outcome.postmortem).toBeNull()
  })

  it('scores the ranking with a sign test', () => {
    const board = shadowScoreboard([
      ...Array.from({ length: 9 }, () => ({
        verdict: 'selection_confirmed' as const,
        realisedDifferenceEur: -10,
      })),
      { verdict: 'shadow_better' as const, realisedDifferenceEur: 5 },
      { verdict: 'tie' as const, realisedDifferenceEur: 0 },
    ])
    expect(board).toMatchObject({ scored: 11, selectionConfirmed: 9, shadowBetter: 1, ties: 1 })
    // P(X ≥ 9 | n = 10, p = 1/2) = 11/1024.
    expect(board.signTestPValue as number).toBeCloseTo(11 / 1024, 10)
    expect(shadowScoreboard([]).signTestPValue).toBeNull()
  })
})
