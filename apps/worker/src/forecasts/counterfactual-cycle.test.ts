import { describe, expect, it } from 'bun:test'
import { createSyntheticMarket, weekdaySessions } from '@finance-os/finance-engine/market'
import { BASE_ARMS, runCounterfactualCycle } from './counterfactual-cycle'

const sessions = weekdaySessions('2025-01-01', 260)
const store = createSyntheticMarket({
  seed: 2,
  start: '2025-01-01',
  sessions: 260,
  instruments: [{ id: 'WORLD', annualDrift: 0.05 }],
})
const decidedAt = new Date(`${sessions[5]}T08:00:00.000Z`)
const meta = {
  candidates: [
    {
      id: 'do',
      resource: 'portfolio',
      kind: 'DO_NOTHING',
      origin: 'baseline',
      label: 'Ne rien faire',
      primitives: [],
      violations: [],
      mandatory: false,
      coreRecommendationIds: [],
      immediateCostEur: 0,
      feesEur: 0,
      taxesEur: 0,
      metrics: [],
      status: 'selected',
      rejectionReason: null,
    },
    {
      id: 'core',
      resource: 'surplus',
      kind: 'CORE_PLAN',
      origin: 'wealth_core',
      label: 'Plan du cœur',
      violations: [],
      mandatory: false,
      coreRecommendationIds: [],
      immediateCostEur: 0,
      feesEur: 0,
      taxesEur: 0,
      metrics: [],
      status: 'selected',
      rejectionReason: null,
      primitives: [
        {
          action: 'BUY',
          book: 'core',
          instrumentId: 'WORLD',
          instrumentName: 'World',
          accountId: 'cto',
          wrapper: 'CTO',
          fundingAccountId: 'current',
          amountEur: 3000,
          timing: 'now',
          opensAccount: false,
        },
      ],
    },
  ],
}
const inputs = {
  accounts: [
    {
      id: 'current',
      wrapper: 'CURRENT',
      displayName: 'Courant',
      venueId: null,
      openedAt: null,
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
    {
      accountId: 'current',
      instrumentId: 'cash:EUR',
      name: 'Euros',
      isin: null,
      assetClass: 'cash',
      isBroadIndex: false,
      peaEligible: null,
      quantity: 8000,
      valueEur: 8000,
      costBasisEur: 8000,
      unitPriceEur: 1,
      priceAsOf: sessions[5],
    },
  ],
  rules: { livretARate: null, lddsRate: null, lepRate: null },
}

describe('counterfactual cycle', () => {
  it('does nothing until an episode carries a CandidateSet', async () => {
    const result = await runCounterfactualCycle(
      {
        decision: { listEpisodes: async () => [], getEpisode: async () => null },
        market: { loadMarketStore: async () => store },
        alpha: { recordCounterfactualRun: async () => undefined },
      } as never,
      { now: new Date(`${sessions.at(-1)}T22:00:00.000Z`) }
    )
    expect(result.status).toBe('no_episodes')
  })

  it('records one run per arm from the stored episodes', async () => {
    const runs: Array<Record<string, any>> = []
    const result = await runCounterfactualCycle(
      {
        decision: {
          listEpisodes: async () => [
            { id: 'ep-1', kind: 'cycle', decidedAt, decision: { meta }, hash: 'h', trigger: {} },
          ],
          getEpisode: async () => ({ episode: { decidedAt, inputs, decision: { meta } } }),
        },
        market: { loadMarketStore: async () => store },
        alpha: { recordCounterfactualRun: async (row: Record<string, any>) => void runs.push(row) },
      } as never,
      { now: new Date(`${sessions.at(-1)}T22:00:00.000Z`) }
    )
    expect(result.status).toBe('ran')
    expect(runs.map(row => row.arm)).toEqual(expect.arrayContaining([...BASE_ARMS]))
    const doNothing = runs.find(row => row.arm === 'DO_NOTHING')
    const advisor = runs.find(row => row.arm === 'ADVISOR_ALL')
    expect(doNothing?.valuations.at(-1).liquidationNetEur).toBeCloseTo(8000, 6)
    expect(advisor?.metrics.feesPaidEur).toBeGreaterThan(0)
  })
})
