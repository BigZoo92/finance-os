import type {
  HomeEnergyOverview,
  HomeIntegration,
  HomeTariffList,
  TariffVersion,
} from './contracts'
import { buildHomeEnergyOverview, type StoredDailyReading } from './overview'
import type { NormalizedLoadCurveInterval } from './provider/normalize'
import { withEffectiveTo } from './tariff'
import {
  addDays,
  enumerateDays,
  type IsoDay,
  isoWeekday,
  parisDayOf,
  parisDayStartUtc,
  parisMinuteOfDay,
} from './time'

/**
 * Deterministic demo dataset for visitors (no database, provider or clock).
 * Integer arithmetic and an integer PRNG only, so totals are identical on
 * every engine. Contains: 2+ years of daily values with seasonality, one
 * missing day, one corrected day, DST days, a tariff change and HP/HC
 * load-curve samples. Prices are fictional and labelled as such.
 */

/** Frozen demo clock: 7 December 2026, 12:30 in Paris. */
export const DEMO_NOW_MS = Date.UTC(2026, 11, 7, 11, 30)
export const DEMO_FIRST_DAY: IsoDay = '2024-11-01'
export const DEMO_LAST_DAY: IsoDay = '2026-12-06'
export const DEMO_MISSING_DAY: IsoDay = '2026-11-18'
export const DEMO_CORRECTED_DAY: IsoDay = '2026-11-25'
export const DEMO_CORRECTION_DELTA_WH = 1_340
export const DEMO_TARIFF_CHANGE_DAY: IsoDay = '2026-02-01'
/** 23 h and 25 h days with a load-curve sample. */
export const DEMO_DST_CURVE_DAYS: readonly IsoDay[] = ['2026-03-29', '2026-10-25']

/** Mean daily consumption per calendar month, Wh (electric heating profile). */
const MONTHLY_MEAN_WH = [
  21_000, 19_000, 15_500, 11_500, 8_500, 7_000, 6_800, 6_500, 8_000, 11_500, 16_000, 19_500,
]

const mulberry32 = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }
}

const dailyValue = (day: IsoDay, random: number) => {
  const month = Number(day.slice(5, 7)) - 1
  const dom = Number(day.slice(8, 10))
  const mean = MONTHLY_MEAN_WH[month] ?? 10_000
  const next = MONTHLY_MEAN_WH[(month + 1) % 12] ?? mean
  // Linear drift towards next month over the second half of the month.
  const drift = dom > 15 ? Math.trunc(((next - mean) * (dom - 15)) / 30) : 0
  let value = mean + drift
  if (isoWeekday(day) >= 5) value = Math.trunc((value * 112) / 100)
  // Cold snap and summer holidays make the history worth reading.
  if (day >= '2026-01-12' && day <= '2026-01-18') value = Math.trunc((value * 128) / 100)
  if (day >= '2025-08-04' && day <= '2025-08-15') value = 3_400
  const noiseBp = (random % 1_601) - 800
  return Math.trunc((value * (10_000 + noiseBp)) / 10_000)
}

const DEMO_TARIFFS_INPUT: Omit<TariffVersion, 'effectiveTo'>[] = [
  {
    id: 'demo-tariff-1',
    version: 1,
    label: 'Tarif fictif HP/HC (démo)',
    effectiveFrom: DEMO_FIRST_DAY,
    option: 'hphc',
    subscribedPowerKva: 9,
    subscriptionMicroEurPerMonth: 15_900_000,
    basePriceMicroEurPerKwh: null,
    peakPriceMicroEurPerKwh: 228_000,
    offPeakPriceMicroEurPerKwh: 170_000,
    offPeakWindows: [{ start: '22:00', end: '06:00' }],
    fallbackOffPeakShareBp: 3_500,
    taxes: [
      { label: 'Taxe fictive par kWh', kind: 'per_kwh', value: 21_000 },
      { label: 'Contribution fictive mensuelle', kind: 'per_month', value: 2_400_000 },
      { label: 'TVA fictive', kind: 'percent', value: 2_000 },
    ],
    createdAt: '2024-11-01T08:00:00.000Z',
    fictional: true,
  },
  {
    id: 'demo-tariff-2',
    version: 1,
    label: 'Tarif fictif HP/HC révisé (démo)',
    effectiveFrom: DEMO_TARIFF_CHANGE_DAY,
    option: 'hphc',
    subscribedPowerKva: 9,
    subscriptionMicroEurPerMonth: 16_700_000,
    basePriceMicroEurPerKwh: null,
    peakPriceMicroEurPerKwh: 219_000,
    offPeakPriceMicroEurPerKwh: 165_000,
    offPeakWindows: [{ start: '22:00', end: '06:00' }],
    fallbackOffPeakShareBp: 3_500,
    taxes: [
      { label: 'Taxe fictive par kWh', kind: 'per_kwh', value: 25_000 },
      { label: 'Contribution fictive mensuelle', kind: 'per_month', value: 2_400_000 },
      { label: 'TVA fictive', kind: 'percent', value: 2_000 },
    ],
    createdAt: '2026-02-01T08:00:00.000Z',
    fictional: true,
  },
]

/** Relative load weight per half hour of the local day (water heater at night, evening peak). */
const loadWeight = (minuteOfDay: number) => {
  const hour = Math.floor(minuteOfDay / 60)
  if (hour >= 1 && hour < 4) return 60 // water heater, off-peak
  if (hour >= 22 || hour < 6) return 14
  if (hour >= 7 && hour < 9) return 34
  if (hour >= 18 && hour < 22) return 46
  if (hour >= 12 && hour < 14) return 26
  return 18
}

const curveForDay = (day: IsoDay, energyWh: number): NormalizedLoadCurveInterval[] => {
  const step = 30
  const start = parisDayStartUtc(day)
  const end = parisDayStartUtc(addDays(day, 1))
  const slots: { startMs: number; weight: number }[] = []
  for (let ms = start; ms < end; ms += step * 60_000) {
    slots.push({ startMs: ms, weight: loadWeight(parisMinuteOfDay(ms)) })
  }
  const totalWeight = slots.reduce((acc, slot) => acc + slot.weight, 0)
  return slots.map(slot => ({
    day: parisDayOf(slot.startMs),
    startUtc: new Date(slot.startMs).toISOString(),
    endUtc: new Date(slot.startMs + step * 60_000).toISOString(),
    intervalMinutes: step,
    // W = Wh × 60 / minutes, spread by weight.
    averagePowerW: Math.trunc((energyWh * slot.weight * 60) / (totalWeight * step)),
  }))
}

export type DemoHomeDataset = {
  readonly nowMs: number
  readonly daily: StoredDailyReading[]
  readonly intervals: NormalizedLoadCurveInterval[]
  readonly tariffs: TariffVersion[]
}

let cached: DemoHomeDataset | null = null

export const buildDemoHomeDataset = (): DemoHomeDataset => {
  if (cached) return cached
  const random = mulberry32(20_261_207)
  const daily: StoredDailyReading[] = []
  for (const day of enumerateDays(DEMO_FIRST_DAY, addDays(DEMO_LAST_DAY, 1))) {
    const value = dailyValue(day, random())
    if (day === DEMO_MISSING_DAY) continue
    daily.push(
      day === DEMO_CORRECTED_DAY
        ? { day, energyWh: value + DEMO_CORRECTION_DELTA_WH, revision: 2 }
        : { day, energyWh: value, revision: 1 }
    )
  }
  const byDay = new Map(daily.map(row => [row.day, row.energyWh]))
  const curveDays = [
    ...DEMO_DST_CURVE_DAYS,
    ...enumerateDays(addDays(DEMO_LAST_DAY, -6), addDays(DEMO_LAST_DAY, 1)),
  ]
  const intervals = curveDays.flatMap(day => {
    const energy = byDay.get(day)
    return energy === undefined ? [] : curveForDay(day, energy)
  })
  cached = {
    nowMs: DEMO_NOW_MS,
    daily,
    intervals,
    tariffs: withEffectiveTo(DEMO_TARIFFS_INPUT),
  }
  return cached
}

export const DEMO_INTEGRATION: HomeIntegration = {
  provider: 'conso_api',
  state: 'demo',
  lastSuccessAt: '2026-12-07T07:41:00.000Z',
  lastAttemptAt: '2026-12-07T07:41:00.000Z',
  lastErrorCode: null,
  consentExpiresAt: null,
  loadCurveEnabled: true,
  manualRefresh: { allowed: false, reason: 'demo', nextAllowedAt: null },
}

export const buildDemoHomeOverview = (historyDays?: number): HomeEnergyOverview => {
  const dataset = buildDemoHomeDataset()
  return buildHomeEnergyOverview({
    nowMs: dataset.nowMs,
    provenance: 'demo',
    integration: DEMO_INTEGRATION,
    daily: dataset.daily,
    intervals: dataset.intervals,
    tariffs: dataset.tariffs,
    ...(historyDays !== undefined ? { historyDays } : {}),
  })
}

export const buildDemoTariffList = (): HomeTariffList => ({
  provenance: 'demo',
  versions: buildDemoHomeDataset().tariffs,
})
