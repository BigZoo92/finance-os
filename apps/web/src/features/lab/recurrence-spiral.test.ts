import { describe, expect, it } from 'vitest'
import { buildDemoFlowTransactions } from './demo-flows'
import {
  cycleConcentration,
  cyclePosition,
  polar,
  spiralLayout,
  toDailyFlows,
} from './recurrence-spiral'

describe('toDailyFlows', () => {
  it('sums per day in cents, splits in and out, and fills missing days', () => {
    const flows = toDailyFlows([
      { bookingDate: '2026-01-01', amount: 0.1 },
      { bookingDate: '2026-01-01', amount: 0.2 },
      { bookingDate: '2026-01-01', amount: -5.55 },
      { bookingDate: '2026-01-03', amount: -1 },
      { bookingDate: 'not-a-date', amount: 10 },
      { bookingDate: '2026-01-02', amount: Number.NaN },
    ])
    expect(flows).toEqual([
      { date: '2026-01-01', inflow: 0.3, outflow: 5.55 },
      { date: '2026-01-02', inflow: 0, outflow: 0 },
      { date: '2026-01-03', inflow: 0, outflow: 1 },
    ])
  })

  it('returns nothing for no transactions', () => {
    expect(toDailyFlows([])).toEqual([])
  })
})

describe('cycle geometry', () => {
  it('places the first of the month at 12 o’clock and weeks from Monday', () => {
    expect(cyclePosition('2026-02-01', 'month')).toEqual({ slot: 1, fraction: 0 })
    expect(cyclePosition('2026-02-28', 'month').fraction).toBeCloseTo(27 / 31)
    expect(cyclePosition('2026-12-07', 'week')).toEqual({ slot: 0, fraction: 0 })
    expect(cyclePosition('2026-12-13', 'week').slot).toBe(6)
    expect(polar(0, 10)).toEqual({ x: 0, y: -10 })
  })

  it('adds one turn per calendar month and grows the radius monotonically', () => {
    const flows = toDailyFlows([
      { bookingDate: '2025-12-30', amount: 1 },
      { bookingDate: '2026-02-02', amount: 1 },
    ])
    const marks = spiralLayout(flows, 'month', { inner: 50, gap: 100 })
    expect(marks[0]?.turn).toBe(0)
    expect(marks.at(-1)?.turn).toBe(2)
    expect(marks.every((mark, i) => i === 0 || mark.radius > (marks[i - 1]?.radius ?? 0))).toBe(
      true
    )
  })
})

describe('cycleConcentration on the demo flows', () => {
  const flows = toDailyFlows(buildDemoFlowTransactions())

  it('is deterministic and spans three monthly cycles', () => {
    expect(toDailyFlows(buildDemoFlowTransactions())).toEqual(flows)
    // 2025-12-01 has no demo transaction, so the continuous series starts on the 2nd.
    expect(flows[0]?.date).toBe('2025-12-02')
    expect(flows.at(-1)?.date).toBe('2026-02-28')
    expect(flows).toHaveLength(89)
    expect(cycleConcentration(flows, 'month').cycles).toBe(3)
  })

  it('finds the salary and rent days and beats an even spread', () => {
    const month = cycleConcentration(flows, 'month')
    expect(month.topSlots.slice(0, 2).sort((a, b) => a - b)).toEqual([5, 28])
    expect(month.share).toBeGreaterThan(month.evenShare * 3)
    const week = cycleConcentration(flows, 'week')
    expect(week.evenShare).toBeCloseTo(3 / 7)
    expect(week.share).toBeLessThan(month.share)
  })
})

describe('recurrence, not one-offs', () => {
  it('ignores a large single payment that never comes back', () => {
    const flows = toDailyFlows([
      { bookingDate: '2026-01-05', amount: -100 },
      { bookingDate: '2026-02-05', amount: -100 },
      { bookingDate: '2026-01-09', amount: -5_000 },
    ])
    const month = cycleConcentration(flows, 'month')
    expect(month.topSlots).toEqual([5])
    expect(month.share).toBeCloseTo(200 / 5_200)
    // The even spread is measured over the days actually reported (one), not over three.
    expect(month.evenShare).toBeCloseTo(1 / 31)
  })

  it('places the same day number at the same angle in months of different length', () => {
    const marks = spiralLayout(
      toDailyFlows([
        { bookingDate: '2026-01-28', amount: 1 },
        { bookingDate: '2026-02-28', amount: 1 },
      ]),
      'month',
      { inner: 0, gap: 1 }
    )
    const jan = marks.find(m => m.date === '2026-01-28')
    const feb = marks.find(m => m.date === '2026-02-28')
    expect(jan?.angle).toBe(feb?.angle)
  })
})

describe('a one-off on a day with small repeated spending', () => {
  it('only counts the repeated part', () => {
    const flows = toDailyFlows([
      { bookingDate: '2026-01-05', amount: -500 },
      { bookingDate: '2026-02-05', amount: -500 },
      { bookingDate: '2026-01-09', amount: -3 },
      { bookingDate: '2026-01-09', amount: -420 },
      { bookingDate: '2026-02-09', amount: -3 },
    ])
    const month = cycleConcentration(flows, 'month', 1)
    expect(month.topSlots).toEqual([5])
    const nine = month.slots.find(s => s.slot === 9)
    expect(nine?.recurring).toBe(6)
  })
})

describe('bounded series', () => {
  it('keeps at most 400 days before the latest booking', () => {
    const flows = toDailyFlows([
      { bookingDate: '0001-01-01', amount: -1 },
      { bookingDate: '2026-02-28', amount: -1 },
    ])
    expect(flows.length).toBe(401)
    expect(flows.at(-1)?.date).toBe('2026-02-28')
  })
})
