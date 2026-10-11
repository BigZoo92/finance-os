import { describe, expect, it } from 'bun:test'
import { monthlyOutflows, nextMonth, observedMonthOutflows } from './household-flows-cycle'

type Row = Parameters<typeof monthlyOutflows>[0]['transactions'][number]

const debit = (
  accountId: string,
  date: string,
  amount: number,
  overrides: Partial<Row> = {}
): Row => ({
  id: 1,
  sourceKey: `${accountId}:${date}:${amount}`,
  version: 1,
  accountId,
  instrumentId: null,
  kind: 'BANK_EXPENSE',
  quantity: null,
  unitPrice: null,
  grossAmount: String(-amount),
  fees: null,
  taxes: null,
  currency: 'EUR',
  counterInstrumentId: null,
  counterQuantity: null,
  occurredAt: new Date(`${date}T12:00:00Z`),
  label: null,
  category: null,
  source: 'powens',
  recordedAt: new Date(`${date}T12:00:00Z`),
  ...overrides,
})

const current = new Set(['current'])

describe('monthly outflows', () => {
  it('rolls months over the year end', () => {
    expect(nextMonth('2025-12')).toBe('2026-01')
  })

  it('drops the partial first month and anything from the target month on', () => {
    const totals = monthlyOutflows({
      transactions: [
        debit('current', '2026-01-20', 100),
        debit('current', '2026-02-03', 200),
        debit('current', '2026-02-25', 50),
        debit('current', '2026-03-10', 300),
        debit('current', '2026-04-02', 999),
      ],
      currentAccountIds: current,
      untilMonth: '2026-04',
    })
    expect(totals).toEqual([
      { month: '2026-02', total: 250 },
      { month: '2026-03', total: 300 },
    ])
  })

  it('ignores income, other accounts and other currencies, and restarts after a gap', () => {
    const totals = monthlyOutflows({
      transactions: [
        debit('current', '2026-01-05', 10),
        debit('current', '2026-02-05', 100),
        // March missing: a sync gap, not a month without spending.
        debit('current', '2026-04-05', 400),
        debit('current', '2026-05-05', 500),
        debit('current', '2026-05-06', 70, { kind: 'BANK_INCOME', grossAmount: '70' }),
        debit('pea', '2026-05-07', 1_000),
        debit('current', '2026-05-08', 30, { currency: 'USD' }),
      ],
      currentAccountIds: current,
      untilMonth: '2026-06',
    })
    expect(totals).toEqual([
      { month: '2026-04', total: 400 },
      { month: '2026-05', total: 500 },
    ])
  })

  it('resolves a month only once data after its end proves the sync covered it', () => {
    const transactions = [debit('current', '2026-05-05', 500), debit('current', '2026-05-28', 20)]
    expect(
      observedMonthOutflows({ transactions, currentAccountIds: current, month: '2026-05' })
    ).toBeNull()
    expect(
      observedMonthOutflows({
        transactions: [...transactions, debit('current', '2026-06-01', 5, { kind: 'BANK_INCOME' })],
        currentAccountIds: current,
        month: '2026-05',
      })
    ).toBe(520)
  })
})
