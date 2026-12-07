import { describe, expect, it } from 'bun:test'
import { DEFAULT_COST_MODEL, tradeCost, type CostModel } from '../market/costs'
import { createMarketIndex } from '../market/panel'
import { weekdaySessions } from '../market/synthetic'
import type { DailyBar, MarketInstrument, MarketStore } from '../market/types'
import { FRENCH_TAX_RULES_2026 } from '../tax/rules'
import { performanceMetrics, timeWeightedReturns } from './metrics'
import { simulatePortfolio, type SimAccount, type SimulationInput } from './portfolio-simulator'

const sessions = weekdaySessions('2025-01-01', 400)
const instrument = (id: string, extra: Partial<MarketInstrument> = {}): MarketInstrument => ({
  id,
  name: id,
  kind: 'etf',
  assetClass: 'equity',
  currency: 'EUR',
  calendar: 'XPAR',
  distribution: 'accumulating',
  isBroadIndex: true,
  peaEligible: true,
  listedFrom: '2025-01-01',
  tradable: true,
  ...extra,
})
const path = (id: string, closeAt: (index: number) => number): DailyBar[] =>
  sessions.map((session, index) => ({
    instrumentId: id,
    session,
    open: null,
    high: null,
    low: null,
    close: closeAt(index),
    volume: null,
    currency: 'EUR',
    priceBasis: 'raw',
    availableAt: `${session}T17:00:00.000Z`,
    recordedAt: `${session}T17:00:00.000Z`,
    source: 'test',
    version: 1,
  }))

const store: MarketStore = {
  instruments: [
    instrument('EQ'),
    instrument('DOWN'),
    instrument('BTC', { kind: 'crypto', assetClass: 'crypto', calendar: 'CRYPTO' }),
  ],
  bars: [
    ...path('EQ', index => 100 * 1.001 ** index),
    ...path('DOWN', index => 100 * 0.999 ** index),
    ...path('BTC', index => 100 + index),
  ],
  events: [],
  fx: [],
  series: [],
  compositions: [],
}

const free: CostModel = {
  ...DEFAULT_COST_MODEL,
  halfSpreadBps: () => 0,
  slippageBps: () => 0,
  fxBps: () => 0,
  venues: { none: DEFAULT_COST_MODEL.venues.none as NonNullable<CostModel['venues'][string]> },
}
const pea: SimAccount = {
  id: 'pea',
  wrapper: 'PEA',
  regime: 'pea',
  venueId: 'none',
  openedAt: '2015-01-01',
}
const cto: SimAccount = {
  id: 'cto',
  wrapper: 'CTO',
  regime: 'cto',
  venueId: 'none',
  openedAt: null,
}
const crypto: SimAccount = {
  id: 'crypto',
  wrapper: 'CRYPTO',
  regime: 'crypto',
  venueId: 'none',
  openedAt: null,
}
const end = sessions.at(-1) as string

const base = (overrides: Partial<SimulationInput>): SimulationInput => ({
  index: createMarketIndex(store),
  mode: 'research',
  priceCutoff: `${end}T23:00:00.000Z`,
  accounts: [pea, cto, crypto],
  initialPositions: [],
  initialCash: {},
  orders: [],
  cashFlows: [],
  start: sessions[0] as string,
  valuationDates: [sessions[0] as string, end],
  costModel: free,
  taxRuleSet: FRENCH_TAX_RULES_2026,
  ...overrides,
})

describe('portfolio simulator', () => {
  it('fills on the first session after the decision day, never on the signal bar', () => {
    const result = simulatePortfolio(
      base({
        initialCash: { pea: 1000 },
        orders: [
          {
            id: 'o1',
            decidedAt: `${sessions[10]}T18:00:00.000Z`,
            accountId: 'pea',
            instrumentId: 'EQ',
            side: 'BUY',
            amountEur: 1000,
            label: 'buy',
          },
        ],
      })
    )
    expect(result.fills[0]?.session).toBe(sessions[11] as string)
    // Bought at 100·1.001^11, worth 100·1.001^399 at the end.
    expect(result.valuations.at(-1)?.grossEur as number).toBeCloseTo(1000 * 1.001 ** (399 - 11), 6)
    // PEA held 10 years: liquidation pays social levies only on the gain.
    const gain = 1000 * 1.001 ** (399 - 11) - 1000
    expect(result.valuations.at(-1)?.liquidationNetEur as number).toBeCloseTo(
      1000 + gain * (1 - 0.186),
      4
    )
  })

  it('taxes CTO realised gains on 31 December at the dated PFU, with loss carry-forward', () => {
    const lossYear = simulatePortfolio(
      base({
        initialPositions: [
          { accountId: 'cto', instrumentId: 'EQ', valueEur: 1000, costBasisEur: 1000 },
          { accountId: 'cto', instrumentId: 'DOWN', valueEur: 1000, costBasisEur: 1000 },
        ],
        orders: [
          {
            id: 'sell-down',
            decidedAt: `${sessions[100]}T18:00:00.000Z`,
            accountId: 'cto',
            instrumentId: 'DOWN',
            side: 'SELL',
            sellFraction: 1,
            label: 'loss 2025',
          },
          {
            id: 'sell-eq',
            decidedAt: `${sessions[300]}T18:00:00.000Z`,
            accountId: 'cto',
            instrumentId: 'EQ',
            side: 'SELL',
            sellFraction: 1,
            label: 'gain 2026',
          },
        ],
      })
    )
    const loss = lossYear.fills.find(fill => fill.orderId === 'sell-down')
      ?.realisedGainEur as number
    const gain = lossYear.fills.find(fill => fill.orderId === 'sell-eq')?.realisedGainEur as number
    expect(loss).toBeLessThan(0)
    expect(sessions[101]?.startsWith('2025')).toBe(true)
    expect(sessions[301]?.startsWith('2026')).toBe(true)
    expect(lossYear.taxesPaidByYear['2025']).toBeUndefined()
    // 2026 not settled yet at the last valuation (31 Dec not reached): pending tax in the net value.
    const final = lossYear.valuations.at(-1)
    expect((final?.grossEur as number) - (final?.liquidationNetEur as number)).toBeCloseTo(
      gain * 0.314,
      6
    )
  })

  it('settles a full year and exempts small crypto disposals under the threshold', () => {
    const result = simulatePortfolio(
      base({
        initialPositions: [
          { accountId: 'cto', instrumentId: 'EQ', valueEur: 1000, costBasisEur: 500 },
          { accountId: 'crypto', instrumentId: 'BTC', valueEur: 200, costBasisEur: 100 },
        ],
        orders: [
          {
            id: 'eq',
            decidedAt: `${sessions[20]}T18:00:00.000Z`,
            accountId: 'cto',
            instrumentId: 'EQ',
            side: 'SELL',
            sellFraction: 1,
            label: 'gain',
          },
          {
            id: 'btc',
            decidedAt: `${sessions[20]}T18:00:00.000Z`,
            accountId: 'crypto',
            instrumentId: 'BTC',
            side: 'SELL',
            sellFraction: 1,
            label: 'small',
          },
        ],
        valuationDates: [sessions[0] as string, '2026-01-05'],
      })
    )
    const gain = result.fills.find(fill => fill.orderId === 'eq')?.realisedGainEur as number
    // 2025 rates: PFU 12.8 % + social levies 18.6 %.
    expect(result.taxesPaidByYear['2025']).toBeCloseTo(gain * 0.314, 6)
    expect(result.fills.find(fill => fill.orderId === 'btc')?.notionalEur as number).toBeLessThan(
      305
    )
  })

  it('charges explicit costs and never buys with cash it does not have', () => {
    const result = simulatePortfolio(
      base({
        accounts: [{ ...cto, venueId: 'ibkr' }],
        costModel: DEFAULT_COST_MODEL,
        initialCash: { cto: 500 },
        orders: [
          {
            id: 'big',
            decidedAt: `${sessions[5]}T18:00:00.000Z`,
            accountId: 'cto',
            instrumentId: 'EQ',
            side: 'BUY',
            amountEur: 2000,
            label: 'too big',
          },
        ],
      })
    )
    const fill = result.fills[0]
    expect(fill?.notionalEur).toBe(500)
    expect(fill?.shortfallEur).toBe(1500)
    const expected = tradeCost(DEFAULT_COST_MODEL, {
      venueId: 'ibkr',
      instrument: store.instruments[0] as MarketInstrument,
      notionalEur: 500,
    })
    expect(fill?.cost.totalEur as number).toBeCloseTo(expected.totalEur, 10)
    expect(expected.commissionEur).toBe(3)
    expect(result.feesPaidEur).toBeCloseTo(expected.totalEur, 10)
  })

  it('turns a known delisting into cash and refuses later orders', () => {
    const delisted: MarketStore = {
      ...store,
      bars: store.bars.filter(
        bar => bar.instrumentId !== 'EQ' || bar.session <= (sessions[50] as string)
      ),
      events: [
        {
          kind: 'DELISTING',
          instrumentId: 'EQ',
          exDate: sessions[51] as string,
          amount: 90,
          availableAt: `${sessions[51]}T08:00:00.000Z`,
          recordedAt: `${sessions[51]}T08:00:00.000Z`,
          source: 'test',
        },
      ],
    }
    const result = simulatePortfolio(
      base({
        index: createMarketIndex(delisted),
        initialPositions: [
          { accountId: 'pea', instrumentId: 'EQ', valueEur: 1000, costBasisEur: 1000 },
        ],
        orders: [
          {
            id: 'late',
            decidedAt: `${sessions[60]}T18:00:00.000Z`,
            accountId: 'pea',
            instrumentId: 'EQ',
            side: 'BUY',
            amountEur: 10,
            label: 'late',
          },
        ],
      })
    )
    expect(result.flags).toContain('delisted:EQ')
    expect(result.unfilledOrders.map(order => order.reason)).toContain(
      'no session after the decision'
    )
    // Final value: units bought at 100 × the delisting payout of 90.
    expect(result.valuations.at(-1)?.grossEur as number).toBeCloseTo(1000 * (90 / 100), 6)
  })

  it('accrues tax-free interest on regulated savings', () => {
    const result = simulatePortfolio(
      base({
        accounts: [
          {
            id: 'livret',
            wrapper: 'LIVRET_A',
            regime: 'regulated_savings',
            venueId: 'none',
            openedAt: null,
            cashRate: () => 0.03,
          },
        ],
        initialCash: { livret: 10_000 },
        valuationDates: ['2025-01-01', '2026-01-01'],
      })
    )
    expect(result.valuations.at(-1)?.liquidationNetEur as number).toBeCloseTo(
      10_000 * (1 + 0.03 * (365 / 365)),
      0
    )
  })
})

describe('performance metrics', () => {
  it('does not count contributions as performance', () => {
    const points = [
      { date: '2025-01-31', valueEur: 1000, cumulativeExternalFlowsEur: 0 },
      { date: '2025-02-28', valueEur: 2100, cumulativeExternalFlowsEur: 1000 },
    ]
    expect(timeWeightedReturns(points)[0] as number).toBeCloseTo(0.05, 12)
  })

  it('computes drawdown, CAGR and Calmar consistently', () => {
    const values = [100, 110, 99, 120]
    const metrics = performanceMetrics(
      values.map((value, index) => ({
        date: `2025-0${index + 1}-28`,
        valueEur: value,
        cumulativeExternalFlowsEur: 0,
      })),
      12
    )
    expect(metrics.maxDrawdown).toBeCloseTo(99 / 110 - 1, 12)
    expect(metrics.totalReturn).toBeCloseTo(0.2, 12)
    expect(metrics.cagr as number).toBeCloseTo(1.2 ** 4 - 1, 10)
  })
})
