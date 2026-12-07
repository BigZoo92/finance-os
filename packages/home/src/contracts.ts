import { z } from 'zod'

/**
 * Transport contracts of `/home/*` (BigZoo-OS contract v1 §5): one Zod schema
 * per contract, `null` means unknown, never 0. Energy is integer Wh, money is
 * integer micro-euros (1 € = 1 000 000), power is integer W, days are Paris
 * calendar days with an explicit `timezone`, instants are UTC ISO strings.
 * Browser-safe: no Node or Effect import.
 */

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const isoMonth = z.string().regex(/^\d{4}-\d{2}$/)
const instant = z.string()
const wh = z.number().int().nonnegative()
const microEur = z.number().int()

export const homeProvenanceSchema = z.enum(['demo', 'private'])

export const homeIntegrationStateSchema = z.enum([
  'demo',
  'disabled',
  'not_configured',
  'never_synced',
  'healthy',
  'delayed',
  'degraded',
  'unavailable',
  'auth_required',
  'broken',
])
export type HomeIntegrationState = z.infer<typeof homeIntegrationStateSchema>

export const homeDayStatusSchema = z.enum(['measured', 'corrected', 'missing', 'pending'])
export type HomeDayStatus = z.infer<typeof homeDayStatusSchema>

export const homeDailyPointSchema = z.object({
  day: isoDay,
  energyWh: wh.nullable(),
  status: homeDayStatusSchema,
  revision: z.number().int().positive().nullable(),
  costMicroEur: microEur.nullable(),
})
export type HomeDailyPoint = z.infer<typeof homeDailyPointSchema>

export const homeMonthSchema = z.object({
  month: isoMonth,
  energyWh: wh,
  daysMeasured: z.number().int().nonnegative(),
  daysInMonth: z.number().int().positive(),
  complete: z.boolean(),
  dailyAverageWh: wh.nullable(),
  costMicroEur: microEur.nullable(),
  previousMonthEnergyWh: wh.nullable(),
  /** Change of the daily average versus the previous month, basis points. */
  momChangeBp: z.number().int().nullable(),
})
export type HomeMonth = z.infer<typeof homeMonthSchema>

export const homePeriodSchema = z.enum(['base', 'peak', 'off_peak'])
export type HomePeriod = z.infer<typeof homePeriodSchema>

export const homeIntradayPointSchema = z.object({
  startUtc: instant,
  endUtc: instant,
  /** Paris wall-clock start, `HH:MM`, for labels. */
  localStart: z.string(),
  averagePowerW: z.number().int().nonnegative(),
  period: homePeriodSchema,
})

export const homeIntradaySchema = z.object({
  day: isoDay,
  intervalMinutes: z.number().int().positive(),
  hoursInDay: z.number().int().min(23).max(25),
  complete: z.boolean(),
  energyWh: wh,
  offPeakEnergyWh: wh.nullable(),
  peakPowerW: z.number().int().nonnegative(),
  points: z.array(homeIntradayPointSchema),
})
export type HomeIntraday = z.infer<typeof homeIntradaySchema>

export const taxLineSchema = z.object({
  label: z.string().trim().min(1).max(60),
  /** per_kwh: µ€/kWh. per_month: µ€/month. percent: basis points of the subtotal. */
  kind: z.enum(['per_kwh', 'per_month', 'percent']),
  value: z.number().int().min(0).max(100_000_000),
})
export type TaxLine = z.infer<typeof taxLineSchema>

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

export const offPeakWindowSchema = z.object({ start: clock, end: clock })
export type OffPeakWindow = z.infer<typeof offPeakWindowSchema>

const MAX_PRICE_MICRO_PER_KWH = 10_000_000
const price = z.number().int().min(0).max(MAX_PRICE_MICRO_PER_KWH)

export const tariffInputSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    effectiveFrom: isoDay,
    option: z.enum(['base', 'hphc']),
    subscribedPowerKva: z.number().int().min(1).max(36),
    subscriptionMicroEurPerMonth: z.number().int().min(0).max(1_000_000_000),
    basePriceMicroEurPerKwh: price.nullable(),
    peakPriceMicroEurPerKwh: price.nullable(),
    offPeakPriceMicroEurPerKwh: price.nullable(),
    offPeakWindows: z.array(offPeakWindowSchema).max(4),
    /** Off-peak share used for days without a complete load curve, basis points. */
    fallbackOffPeakShareBp: z.number().int().min(0).max(10_000),
    taxes: z.array(taxLineSchema).max(12),
  })
  .superRefine((value, ctx) => {
    if (value.option === 'base' && value.basePriceMicroEurPerKwh === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['basePriceMicroEurPerKwh'],
        message: 'required for base',
      })
    }
    if (value.option === 'hphc') {
      if (value.peakPriceMicroEurPerKwh === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['peakPriceMicroEurPerKwh'],
          message: 'required for hphc',
        })
      }
      if (value.offPeakPriceMicroEurPerKwh === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['offPeakPriceMicroEurPerKwh'],
          message: 'required for hphc',
        })
      }
      if (value.offPeakWindows.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['offPeakWindows'], message: 'at least one window' })
      }
    }
  })
export type TariffInput = z.infer<typeof tariffInputSchema>

export const tariffVersionSchema = z.object({
  id: z.string(),
  version: z.number().int().positive(),
  label: z.string(),
  effectiveFrom: isoDay,
  /** Exclusive, the next version's start; null while current. */
  effectiveTo: isoDay.nullable(),
  option: z.enum(['base', 'hphc']),
  subscribedPowerKva: z.number().int(),
  subscriptionMicroEurPerMonth: z.number().int(),
  basePriceMicroEurPerKwh: z.number().int().nullable(),
  peakPriceMicroEurPerKwh: z.number().int().nullable(),
  offPeakPriceMicroEurPerKwh: z.number().int().nullable(),
  offPeakWindows: z.array(offPeakWindowSchema),
  fallbackOffPeakShareBp: z.number().int(),
  taxes: z.array(taxLineSchema),
  createdAt: instant,
  /** Fictional demo tariff, never a real supplier price. */
  fictional: z.boolean(),
})
export type TariffVersion = z.infer<typeof tariffVersionSchema>

export const homeCostSchema = z.object({
  /** Always `Estimation`: a cost here is never an invoice. */
  label: z.literal('Estimation'),
  state: z.enum(['ok', 'partial', 'missing_tariff']),
  yesterdayMicroEur: microEur.nullable(),
  monthToDateMicroEur: microEur.nullable(),
  last30DaysMicroEur: microEur.nullable(),
  /** True when an HP/HC split used the configured fallback share instead of a load curve. */
  splitAssumed: z.boolean(),
  currentTariff: tariffVersionSchema.nullable(),
})
export type HomeCost = z.infer<typeof homeCostSchema>

export const homeFreshnessSchema = z.object({
  state: z.enum(['fresh', 'delayed', 'stale', 'empty']),
  latestDay: isoDay.nullable(),
  /** The day Enedis should have published by now (yesterday after about 10:00, else the day before). */
  expectedLatestDay: isoDay,
  delayDays: z.number().int().nonnegative().nullable(),
  missingDaysLast90: z.array(isoDay),
  correctedDaysLast90: z.number().int().nonnegative(),
})
export type HomeFreshness = z.infer<typeof homeFreshnessSchema>

export const homeIntegrationSchema = z.object({
  provider: z.literal('conso_api'),
  state: homeIntegrationStateSchema,
  lastSuccessAt: instant.nullable(),
  lastAttemptAt: instant.nullable(),
  lastErrorCode: z.string().nullable(),
  consentExpiresAt: instant.nullable(),
  loadCurveEnabled: z.boolean(),
  manualRefresh: z.object({
    allowed: z.boolean(),
    reason: z.enum(['cooldown', 'pending', 'demo', 'not_configured']).nullable(),
    nextAllowedAt: instant.nullable(),
  }),
})
export type HomeIntegration = z.infer<typeof homeIntegrationSchema>

export const homeEnergyOverviewSchema = z.object({
  provenance: homeProvenanceSchema,
  timezone: z.literal('Europe/Paris'),
  generatedAt: instant,
  today: isoDay,
  integration: homeIntegrationSchema,
  freshness: homeFreshnessSchema,
  latest: z.object({
    day: isoDay.nullable(),
    energyWh: wh.nullable(),
    previousDay: isoDay.nullable(),
    previousEnergyWh: wh.nullable(),
    /** Same weekday one week earlier. */
    weekAgoEnergyWh: wh.nullable(),
  }),
  stats: z.object({
    dailyAverage30Wh: wh.nullable(),
    last30Wh: wh.nullable(),
    previous30Wh: wh.nullable(),
    trend: z.enum(['up', 'down', 'flat']).nullable(),
    trendChangeBp: z.number().int().nullable(),
    yearAgo30Wh: wh.nullable(),
  }),
  days: z.array(homeDailyPointSchema),
  months: z.array(homeMonthSchema),
  intraday: homeIntradaySchema.nullable(),
  cost: homeCostSchema,
})
export type HomeEnergyOverview = z.infer<typeof homeEnergyOverviewSchema>

export const homeTariffListSchema = z.object({
  provenance: homeProvenanceSchema,
  versions: z.array(tariffVersionSchema),
})
export type HomeTariffList = z.infer<typeof homeTariffListSchema>

export const homeRefreshResponseSchema = z.object({
  ok: z.boolean(),
  status: z.enum(['queued', 'cooldown', 'pending', 'not_configured']),
  nextAllowedAt: instant.nullable(),
})
export type HomeRefreshResponse = z.infer<typeof homeRefreshResponseSchema>
