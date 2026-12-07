import { describe, expect, it } from 'bun:test'
import type { TariffInput } from './contracts'
import { tariffInputSchema } from './contracts'
import {
  estimateDayCost,
  formatMicroEuros,
  isOffPeakMinute,
  nanoToMicro,
  parseEurosToMicro,
  tariffForDay,
  withEffectiveTo,
} from './tariff'

const base: TariffInput = {
  label: 'Base test',
  effectiveFrom: '2026-01-01',
  option: 'base',
  subscribedPowerKva: 6,
  subscriptionMicroEurPerMonth: 15_500_000, // 15,50 €/month
  basePriceMicroEurPerKwh: 200_000, // 0,20 €/kWh
  peakPriceMicroEurPerKwh: null,
  offPeakPriceMicroEurPerKwh: null,
  offPeakWindows: [],
  fallbackOffPeakShareBp: 0,
  taxes: [],
}

describe('estimateDayCost', () => {
  it('prices a base day exactly: energy plus prorated subscription', () => {
    const cost = estimateDayCost({ day: '2026-01-10', energyWh: 10_000, offPeakShare: null }, base)
    // 10 kWh × 0,20 € = 2 € ; 15,50 € / 31 days = 0,5 €.
    expect(nanoToMicro(cost.energyNano)).toBe(2_000_000)
    expect(nanoToMicro(cost.subscriptionNano)).toBe(500_000)
    expect(nanoToMicro(cost.totalNano)).toBe(2_500_000)
    expect(cost.splitAssumed).toBe(false)
  })

  it('applies per kWh, monthly and percent tax lines', () => {
    const cost = estimateDayCost(
      { day: '2026-01-10', energyWh: 10_000, offPeakShare: null },
      {
        ...base,
        taxes: [
          { label: 'Accise', kind: 'per_kwh', value: 30_000 },
          { label: 'Fixe', kind: 'per_month', value: 3_100_000 },
          { label: 'TVA', kind: 'percent', value: 2_000 },
        ],
      }
    )
    // subtotal = 2 + 0,5 + 0,30 + 0,10 = 2,90 € ; TVA 20 % = 0,58 € ; total 3,48 €.
    expect(nanoToMicro(cost.totalNano)).toBe(3_480_000)
    expect(nanoToMicro(cost.taxesNano)).toBe(980_000)
  })

  it('splits HP/HC from a measured share, or flags an assumed split', () => {
    const hphc: TariffInput = {
      ...base,
      option: 'hphc',
      basePriceMicroEurPerKwh: null,
      peakPriceMicroEurPerKwh: 250_000,
      offPeakPriceMicroEurPerKwh: 150_000,
      offPeakWindows: [{ start: '22:00', end: '06:00' }],
      fallbackOffPeakShareBp: 5_000,
      subscriptionMicroEurPerMonth: 0,
    }
    const measured = estimateDayCost(
      { day: '2026-01-10', energyWh: 10_000, offPeakShare: { num: 1, den: 4 } },
      hphc
    )
    // 7,5 kWh × 0,25 + 2,5 kWh × 0,15 = 1,875 + 0,375 = 2,25 €.
    expect(nanoToMicro(measured.totalNano)).toBe(2_250_000)
    expect(measured.splitAssumed).toBe(false)
    const assumed = estimateDayCost(
      { day: '2026-01-10', energyWh: 10_000, offPeakShare: null },
      hphc
    )
    expect(nanoToMicro(assumed.totalNano)).toBe(2_000_000)
    expect(assumed.splitAssumed).toBe(true)
  })

  it('classifies off-peak minutes across midnight', () => {
    const windows = [{ start: '22:00', end: '06:00' }]
    expect(isOffPeakMinute(23 * 60, windows)).toBe(true)
    expect(isOffPeakMinute(5 * 60 + 59, windows)).toBe(true)
    expect(isOffPeakMinute(6 * 60, windows)).toBe(false)
    expect(isOffPeakMinute(12 * 60, [{ start: '12:00', end: '14:00' }])).toBe(true)
  })
})

describe('tariff versions', () => {
  const versions = withEffectiveTo([
    { effectiveFrom: '2026-02-01', label: 'B' },
    { effectiveFrom: '2025-01-01', label: 'A' },
  ])

  it('selects the version effective on a day and derives exclusive end dates', () => {
    expect(tariffForDay(versions, '2026-01-31')?.label).toBe('A')
    expect(tariffForDay(versions, '2026-02-01')?.label).toBe('B')
    expect(tariffForDay(versions, '2024-12-31')).toBeNull()
    expect(versions.map(v => v.effectiveTo)).toEqual(['2026-02-01', null])
  })

  it('validates owner input per option', () => {
    expect(tariffInputSchema.safeParse(base).success).toBe(true)
    expect(tariffInputSchema.safeParse({ ...base, basePriceMicroEurPerKwh: null }).success).toBe(
      false
    )
    expect(tariffInputSchema.safeParse({ ...base, option: 'hphc' }).success).toBe(false)
    expect(tariffInputSchema.safeParse({ ...base, basePriceMicroEurPerKwh: 0.2 }).success).toBe(
      false
    )
  })
})

describe('money parsing and formatting', () => {
  it('parses euros to micro-euros exactly', () => {
    expect(parseEurosToMicro('0,2016')).toBe(201_600)
    expect(parseEurosToMicro('15.5')).toBe(15_500_000)
    expect(parseEurosToMicro('12')).toBe(12_000_000)
    expect(parseEurosToMicro('0.1234567')).toBeNull()
    expect(parseEurosToMicro('-1')).toBeNull()
    expect(parseEurosToMicro('abc')).toBeNull()
  })

  it('formats micro-euros with a decimal comma', () => {
    expect(formatMicroEuros(201_600)).toBe('0,2016')
    expect(formatMicroEuros(15_500_000)).toBe('15,50')
    expect(formatMicroEuros(-2_000_000)).toBe('-2,00')
  })
})
