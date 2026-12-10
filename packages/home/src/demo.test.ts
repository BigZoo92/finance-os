import { describe, expect, it } from 'bun:test'
import { homeEnergyOverviewSchema, homeTariffListSchema } from './contracts'
import {
  buildDemoHomeDataset,
  buildDemoHomeOverview,
  buildDemoTariffList,
  DEMO_CORRECTED_DAY,
  DEMO_FIRST_DAY,
  DEMO_LAST_DAY,
  DEMO_MISSING_DAY,
  DEMO_TARIFF_CHANGE_DAY,
} from './demo'
import { buildHomeEnergyOverview } from './overview'
import { daysBetween, hoursInParisDay } from './time'

describe('demo dataset', () => {
  const dataset = buildDemoHomeDataset()

  it('covers more than two years of integer daily values with one missing day', () => {
    const span = daysBetween(DEMO_FIRST_DAY, DEMO_LAST_DAY) + 1
    expect(span).toBeGreaterThanOrEqual(730)
    expect(dataset.daily).toHaveLength(span - 1)
    expect(dataset.daily.some(row => row.day === DEMO_MISSING_DAY)).toBe(false)
    expect(dataset.daily.every(row => Number.isSafeInteger(row.energyWh) && row.energyWh > 0)).toBe(
      true
    )
  })

  it('is deterministic down to the total', () => {
    const total = dataset.daily.reduce((acc, row) => acc + row.energyWh, 0)
    expect(total).toBe(buildDemoHomeDataset().daily.reduce((acc, row) => acc + row.energyWh, 0))
    expect(total).toBe(10_076_157)
  })

  it('has seasonality: January uses far more than August', () => {
    const monthTotal = (prefix: string) =>
      dataset.daily
        .filter(row => row.day.startsWith(prefix))
        .reduce((acc, row) => acc + row.energyWh, 0)
    expect(monthTotal('2026-01')).toBeGreaterThan(monthTotal('2025-08') * 3)
  })

  it('contains a corrected day, DST load curves and a tariff change', () => {
    expect(dataset.daily.find(row => row.day === DEMO_CORRECTED_DAY)?.revision).toBe(2)
    const count = (day: string) => dataset.intervals.filter(i => i.day === day).length
    expect(hoursInParisDay('2026-03-29')).toBe(23)
    expect(count('2026-03-29')).toBe(46)
    expect(count('2026-10-25')).toBe(50)
    expect(count(DEMO_LAST_DAY)).toBe(48)
    expect(dataset.tariffs.map(t => t.effectiveFrom)).toEqual([
      DEMO_FIRST_DAY,
      DEMO_TARIFF_CHANGE_DAY,
    ])
    expect(dataset.tariffs.every(t => t.fictional)).toBe(true)
  })
})

describe('demo overview', () => {
  const overview = buildDemoHomeOverview()

  it('matches the transport contract and is labelled as demo and estimate', () => {
    expect(homeEnergyOverviewSchema.safeParse(overview).success).toBe(true)
    expect(homeTariffListSchema.safeParse(buildDemoTariffList()).success).toBe(true)
    expect(overview.provenance).toBe('demo')
    expect(overview.integration.state).toBe('demo')
    expect(overview.cost.label).toBe('Estimation')
    expect(overview.cost.state).toBe('ok')
  })

  it('is fresh, reports the missing and corrected days', () => {
    expect(overview.freshness.state).toBe('fresh')
    expect(overview.freshness.latestDay).toBe(DEMO_LAST_DAY)
    expect(overview.freshness.missingDaysLast90).toEqual([DEMO_MISSING_DAY])
    expect(overview.freshness.correctedDaysLast90).toBe(1)
    expect(overview.days.find(d => d.day === DEMO_MISSING_DAY)?.status).toBe('missing')
    expect(overview.days.find(d => d.day === DEMO_CORRECTED_DAY)?.status).toBe('corrected')
  })

  it('aggregates monthly totals that equal the sum of days', () => {
    const november = overview.months.find(m => m.month === '2026-11')
    const sum = buildDemoHomeDataset()
      .daily.filter(row => row.day.startsWith('2026-11'))
      .reduce((acc, row) => acc + row.energyWh, 0)
    expect(november?.energyWh).toBe(sum)
    expect(november?.daysMeasured).toBe(29)
    expect(november?.complete).toBe(false)
    expect(november?.momChangeBp).not.toBeNull()
    const december = overview.months.at(-1)
    expect(december?.month).toBe('2026-12')
    expect(december?.daysMeasured).toBe(6)
  })

  it('splits the intraday curve into peak and off-peak periods', () => {
    expect(overview.intraday?.day).toBe(DEMO_LAST_DAY)
    expect(overview.intraday?.complete).toBe(true)
    expect(overview.intraday?.points).toHaveLength(48)
    expect(overview.intraday?.points.some(p => p.period === 'off_peak')).toBe(true)
    expect(overview.intraday?.points.some(p => p.period === 'peak')).toBe(true)
    expect(overview.cost.splitAssumed).toBe(true)
  })

  it('prices days on both sides of the tariff change', () => {
    const before = overview.months.find(m => m.month === '2026-01')
    const after = overview.months.find(m => m.month === '2026-02')
    expect(before?.costMicroEur).toBeGreaterThan(0)
    expect(after?.costMicroEur).toBeGreaterThan(0)
  })
})

describe('overview states', () => {
  const integration = buildDemoHomeOverview().integration

  it('reports an explicit missing tariff and empty history', () => {
    const overview = buildHomeEnergyOverview({
      nowMs: Date.parse('2026-12-07T12:00:00Z'),
      provenance: 'private',
      integration,
      daily: [],
      intervals: [],
      tariffs: [],
    })
    expect(overview.cost.state).toBe('missing_tariff')
    expect(overview.cost.yesterdayMicroEur).toBeNull()
    expect(overview.freshness.state).toBe('empty')
    expect(overview.latest.energyWh).toBeNull()
    expect(overview.stats.dailyAverage30Wh).toBeNull()
    expect(overview.days.every(day => day.status === 'pending')).toBe(true)
  })

  it('distinguishes a delayed publication from a fresh one by the 10:00 threshold', () => {
    const daily = [{ day: '2026-12-05', energyWh: 1_000, revision: 1 }]
    const early = buildHomeEnergyOverview({
      nowMs: Date.parse('2026-12-07T07:00:00Z'), // 08:00 Paris
      provenance: 'private',
      integration,
      daily,
      intervals: [],
      tariffs: [],
    })
    expect(early.freshness.state).toBe('fresh')
    const late = buildHomeEnergyOverview({
      nowMs: Date.parse('2026-12-07T12:00:00Z'),
      provenance: 'private',
      integration,
      daily,
      intervals: [],
      tariffs: [],
    })
    expect(late.freshness.state).toBe('delayed')
    expect(late.freshness.delayDays).toBe(1)
    expect(late.days.find(d => d.day === '2026-12-06')?.status).toBe('pending')
  })
})
