import { describe, expect, it } from 'bun:test'
import type { IntentState } from '@finance-os/finance-engine/automation'
import { clientOrderIdFor } from './intent'
import type { JournalFill, JournalRecord } from './journal'
import { reconcile } from './reconciliation'
import { makeIntent, NOW } from './test-support'
import type { BrokerFill, BrokerOrder } from './types'

const record = (
  id: string,
  state: IntentState,
  extra: {
    brokerOrderId?: string | null
    fills?: JournalFill[]
    updatedAt?: string
    limitPrice?: number
  } = {}
): JournalRecord => {
  const intent = makeIntent({ id, limitPrice: extra.limitPrice ?? 100.5 })
  return {
    intent,
    state,
    approval: null,
    clientOrderId: clientOrderIdFor(intent),
    brokerOrderId: extra.brokerOrderId ?? null,
    fills: extra.fills ?? [],
    events: [],
    updatedAt: extra.updatedAt ?? NOW.toISOString(),
  }
}

const order = (
  overrides: Partial<BrokerOrder> & Pick<BrokerOrder, 'brokerOrderId'>
): BrokerOrder => ({
  clientOrderId: null,
  accountId: 'DU0000001',
  conid: '756733',
  side: 'BUY',
  totalQuantity: 2,
  filledQuantity: 0,
  averagePrice: null,
  state: 'working',
  rawStatus: 'Submitted',
  ...overrides,
})

const fill = (overrides: Partial<BrokerFill> & Pick<BrokerFill, 'executionId'>): BrokerFill => ({
  brokerOrderId: null,
  clientOrderId: null,
  accountId: 'DU0000001',
  conid: '756733',
  side: 'BUY',
  quantity: 1,
  price: 100.2,
  executedAt: NOW.toISOString(),
  ...overrides,
})

const run = (input: Partial<Parameters<typeof reconcile>[0]>) =>
  reconcile({ now: NOW, records: [], orders: { orders: [], complete: true }, fills: [], ...input })

const classes = (report: ReturnType<typeof reconcile>) =>
  report.entries.map(entry => [
    entry.intentId ?? entry.brokerOrderId ?? entry.clientOrderId,
    entry.classification,
  ])

describe('reconciliation', () => {
  it('matches by broker order id and by client order id', () => {
    const known = record('a', 'SUBMITTED', { brokerOrderId: '1001' })
    const ambiguous = record('b', 'UNKNOWN', { limitPrice: 100.6 })
    const report = run({
      records: [known, ambiguous],
      orders: {
        orders: [
          order({ brokerOrderId: '1001' }),
          order({ brokerOrderId: '1002', clientOrderId: ambiguous.clientOrderId }),
        ],
        complete: true,
      },
    })
    expect(classes(report)).toEqual([
      ['a', 'matched'],
      ['b', 'matched'],
    ])
    expect(report.entries[1]?.brokerOrder?.brokerOrderId).toBe('1002')
    expect(report.requiresAttention).toBe(false)
  })

  it('classifies partial fills and dedupes duplicated execution deliveries', () => {
    const partial = record('a', 'SUBMITTED', { brokerOrderId: '1001' })
    const execution = fill({ executionId: 'x1', brokerOrderId: '1001' })
    const report = run({
      records: [partial],
      orders: {
        orders: [order({ brokerOrderId: '1001', filledQuantity: 1, state: 'partially_filled' })],
        complete: true,
      },
      fills: [execution, execution],
    })
    expect(classes(report)).toEqual([['a', 'partial_fill']])
    expect(report.entries[0]?.brokerFills).toHaveLength(1)
  })

  it('reports orders the journal expects but the broker does not show', () => {
    const report = run({
      records: [
        record('a', 'SUBMITTED', { brokerOrderId: '1001' }),
        record('b', 'UNKNOWN', { limitPrice: 100.6 }),
        // Old, settled and out of the broker's history window: not compared.
        record('c', 'FILLED', { limitPrice: 100.7, updatedAt: '2026-09-01T00:00:00.000Z' }),
        // Never sent: nothing to find.
        record('d', 'RISK_REJECTED', { limitPrice: 100.8 }),
      ],
    })
    expect(classes(report)).toEqual([
      ['a', 'missing_at_broker'],
      ['b', 'missing_at_broker'],
    ])
    expect(report.requiresAttention).toBe(true)
  })

  it('reports broker orders and executions the journal does not know (orphans)', () => {
    const report = run({
      records: [record('d', 'APPROVED')],
      orders: {
        orders: [
          order({ brokerOrderId: '2001', clientOrderId: 'manual-1' }),
          order({
            brokerOrderId: '2002',
            clientOrderId: clientOrderIdFor(makeIntent({ id: 'd' })),
          }),
        ],
        complete: true,
      },
      fills: [fill({ executionId: 'y1', clientOrderId: 'manual-2' })],
    })
    expect(classes(report)).toEqual([
      ['d', 'unknown_at_broker'],
      ['2001', 'unknown_at_broker'],
      ['manual-2', 'unknown_at_broker'],
    ])
    expect(report.counts.unknown_at_broker).toBe(3)
  })

  it('reports quantity mismatches: size, overfill, journal ahead, duplicate submission', () => {
    const report = run({
      records: [
        record('size', 'SUBMITTED', { brokerOrderId: '1' }),
        record('over', 'SUBMITTED', { brokerOrderId: '2', limitPrice: 100.6 }),
        record('ahead', 'FILLED', {
          brokerOrderId: '3',
          limitPrice: 100.7,
          fills: [{ executionId: 'j1', quantity: 2, price: 100, executedAt: null }],
        }),
        record('dup', 'SUBMITTED', { limitPrice: 100.8 }),
      ],
      orders: {
        orders: [
          order({ brokerOrderId: '1', totalQuantity: 5 }),
          order({ brokerOrderId: '2', filledQuantity: 3, totalQuantity: null, state: 'filled' }),
          order({ brokerOrderId: '3', filledQuantity: 1, state: 'partially_filled' }),
          order({
            brokerOrderId: '4',
            clientOrderId: clientOrderIdFor(makeIntent({ id: 'dup', limitPrice: 100.8 })),
          }),
          order({
            brokerOrderId: '5',
            clientOrderId: clientOrderIdFor(makeIntent({ id: 'dup', limitPrice: 100.8 })),
          }),
        ],
        complete: true,
      },
    })
    expect(classes(report)).toEqual([
      ['size', 'quantity_mismatch'],
      ['over', 'quantity_mismatch'],
      ['ahead', 'quantity_mismatch'],
      ['dup', 'quantity_mismatch'],
    ])
  })

  it('compares positions with the baseline plus journal fills', () => {
    const filled = record('a', 'FILLED', {
      brokerOrderId: '1001',
      fills: [{ executionId: 'x1', quantity: 2, price: 100.2, executedAt: null }],
    })
    const execution = fill({ executionId: 'x1', brokerOrderId: '1001', quantity: 2 })
    const base = {
      records: [filled],
      orders: {
        orders: [order({ brokerOrderId: '1001', filledQuantity: 2, state: 'filled' as const })],
        complete: true,
      },
      fills: [execution],
      positionBaseline: { '756733': 10 },
    }
    const position = (quantity: number) => [
      { accountId: 'DU0000001', conid: '756733', quantity, averageCost: null, currency: 'EUR' },
    ]
    const agreed = run({ ...base, positions: position(12) })
    expect(classes(agreed)).toEqual([['a', 'matched']])
    expect(agreed.positionsChecked).toBe(true)
    const drifted = run({ ...base, positions: position(13) })
    expect(drifted.entries.at(-1)).toMatchObject({
      classification: 'quantity_mismatch',
      scope: 'position',
      conid: '756733',
      brokerFilledQuantity: 13,
      intendedQuantity: 12,
    })
    const withoutBaseline = run({
      records: base.records,
      orders: base.orders,
      fills: base.fills,
      positions: position(13),
    })
    expect(withoutBaseline.positionsChecked).toBe(false)
  })
})
