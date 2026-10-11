import { describe, expect, it } from 'bun:test'
import type { Recommendation } from '@finance-os/finance-engine/decision'
import { matchRecommendations, sideOf, type LedgerTrade } from './reconciliation'

const recommendation = (overrides: Partial<Recommendation>): Recommendation => ({
  id: 'ep:BUY:cto:isin:X',
  book: 'core',
  action: 'BUY',
  priority: 40,
  accountId: 'cto',
  wrapper: 'CTO',
  instrument: { id: 'isin:X', name: 'X', isin: 'X' },
  amountEur: 1_000,
  sizing: null,
  timing: { mode: 'now', notAfter: '2026-10-15', condition: null },
  priceGuard: null,
  executionMode: 'human',
  summary: 'Acheter',
  why: [],
  attribution: [],
  expectedImpact: { deltaCeNetEur: 0, deltaCeSeEur: 0, taxEur: 0, feesEur: 0 },
  confidence: { kind: 'not_applicable' },
  risks: [],
  invalidation: [],
  alternativesRejected: [],
  abstentionCode: null,
  reviewAt: '2026-11-01',
  flash: null,
  ...overrides,
})

const trade = (overrides: Partial<LedgerTrade>): LedgerTrade => ({
  sourceKey: 'ibkr:t1',
  accountId: 'cto',
  instrumentId: 'isin:X',
  kind: 'BUY',
  quantity: '10',
  unitPrice: '98',
  grossAmount: '-980',
  currency: 'EUR',
  occurredAt: new Date('2026-10-05T10:00:00Z'),
  ...overrides,
})

const decidedAt = new Date('2026-10-01T07:00:00Z')

describe('reconciliation of recommendations with ledger trades', () => {
  it('maps actions to trade sides', () => {
    expect(sideOf('REDUCE')).toBe('SELL')
    expect(sideOf('CONTRIBUTE')).toBe('BUY')
    expect(sideOf('PARK')).toBeNull()
  })

  it('matches the trade of the same account, instrument and side within the window and amount', () => {
    const matches = matchRecommendations({
      recommendations: [{ recommendation: recommendation({}), decidedAt }],
      trades: [trade({})],
    })
    expect(matches).toEqual([
      {
        recommendationId: 'ep:BUY:cto:isin:X',
        trade: trade({}),
        quantity: 10,
        unitPrice: 98,
        amountEur: 980,
      },
    ])
  })

  it('ignores trades on the wrong side, instrument, account, amount or date', () => {
    const recommendations = [{ recommendation: recommendation({}), decidedAt }]
    for (const mismatch of [
      trade({ kind: 'SELL' }),
      trade({ instrumentId: 'isin:Y' }),
      trade({ accountId: 'pea' }),
      trade({ grossAmount: '-400' }),
      trade({ occurredAt: new Date('2026-09-20T10:00:00Z') }),
      trade({ occurredAt: new Date('2026-10-30T10:00:00Z') }),
      trade({ currency: 'USD' }),
    ]) {
      expect(matchRecommendations({ recommendations, trades: [mismatch] })).toEqual([])
    }
  })

  it('uses one trade for one recommendation only', () => {
    const matches = matchRecommendations({
      recommendations: [
        { recommendation: recommendation({ id: 'a' }), decidedAt },
        { recommendation: recommendation({ id: 'b' }), decidedAt },
      ],
      trades: [trade({})],
    })
    expect(matches.map(match => match.recommendationId)).toEqual(['a'])
  })

  it('never matches non-trading recommendations', () => {
    expect(
      matchRecommendations({
        recommendations: [
          { recommendation: recommendation({ action: 'MOVE' }), decidedAt },
          { recommendation: recommendation({ action: 'BUY', amountEur: null }), decidedAt },
        ],
        trades: [trade({})],
      })
    ).toEqual([])
  })
})
