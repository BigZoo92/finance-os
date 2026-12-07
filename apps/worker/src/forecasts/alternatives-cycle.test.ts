import { describe, expect, it } from 'bun:test'
import { createSyntheticMarket, weekdaySessions } from '@finance-os/finance-engine/market'
import { runShadowOutcomeCycle } from './alternatives-cycle'

const sessions = weekdaySessions('2025-01-01', 400)
const store = createSyntheticMarket({
  seed: 3,
  start: '2025-01-01',
  sessions: 400,
  instruments: [{ id: 'WORLD', annualDrift: 0.3, annualVolatility: 0.1 }],
})
const decidedAt = new Date(`${sessions[5]}T08:00:00.000Z`)
const buy = {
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
}
const candidate = (overrides: Record<string, unknown>) => ({
  label: 'candidat',
  violations: [],
  mandatory: false,
  coreRecommendationIds: [],
  immediateCostEur: 0,
  feesEur: 0,
  taxesEur: 0,
  metrics: [],
  rejectionReason: null,
  primitives: [],
  ...overrides,
})
// The engine kept the money; buying the fund was the rejected alternative.
const meta = {
  candidates: [
    candidate({
      id: 'do',
      resource: 'surplus',
      kind: 'DO_NOTHING',
      origin: 'baseline',
      status: 'selected',
    }),
    candidate({
      id: 'core',
      resource: 'surplus',
      kind: 'CORE_PLAN',
      origin: 'wealth_core',
      status: 'rejected',
      primitives: [buy],
    }),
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

describe('shadow decision scoring cycle', () => {
  it('scores each due shadow decision once per horizon against the selection', async () => {
    const recorded: Array<Record<string, any>> = []
    const asked: string[] = []
    const result = await runShadowOutcomeCycle(
      {
        decision: {
          getEpisode: async () => ({
            episode: {
              decidedAt,
              kind: 'cycle',
              inputs,
              decision: { meta },
              dataQuality: { score: 0.9 },
            },
          }),
        },
        market: { loadMarketStore: async () => store },
        alpha: {
          shadowDecisionsDue: async ({ horizon }: { horizon: string }) => {
            asked.push(horizon)
            return [
              {
                id: 'ep-1:core',
                episode_id: 'ep-1',
                resource: 'surplus',
                primitives: [buy],
                metrics: [{ horizon, deltaCeEur: -40 }],
                decided_at: decidedAt.toISOString(),
              },
            ]
          },
          recordShadowOutcome: async (row: Record<string, any>) => void recorded.push(row),
        },
      } as never,
      { now: new Date(`${sessions.at(-1)}T22:00:00.000Z`) }
    )
    expect(asked).toEqual(['3m', '1y'])
    expect(result.scored).toBe(2)
    expect(recorded.map(row => row.horizon)).toEqual(['3m', '1y'])
    const year = recorded[1]?.outcome
    // The fund rose 30 % a year: the rejected purchase did better, net of fees.
    expect(year.verdict).toBe('shadow_better')
    expect(year.feesEur.shadow).toBeGreaterThan(0)
    // Ex ante the engine preferred doing nothing by 40 €: luck, not process.
    expect(year.exAnteMarginEur).toBe(40)
    expect(year.postmortem.primaryCause).toBe('bad_luck')
    expect(year.costModel).toBeString()
  })
})
