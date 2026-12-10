import type {
  HomeCost,
  HomeDailyPoint,
  HomeEnergyOverview,
  HomeFreshness,
  HomeIntegration,
  HomeIntraday,
  HomeMonth,
  HomePeriod,
  TariffVersion,
} from './contracts'
import type { NormalizedLoadCurveInterval } from './provider/normalize'
import { estimateDayCost, isOffPeakMinute, nanoToMicro, tariffForDay } from './tariff'
import {
  addDays,
  daysBetween,
  daysInMonth,
  enumerateDays,
  HOME_TIMEZONE,
  hoursInParisDay,
  type IsoDay,
  monthOf,
  parisMinuteOfDay,
  parisToday,
  previousMonth,
} from './time'

/**
 * Builds the `/home/energy/overview` view model from normalized rows. Pure and
 * shared by the owner path (database rows) and the demo path (generated
 * fixtures), so both render the same contract.
 */

export type StoredDailyReading = {
  readonly day: IsoDay
  readonly energyWh: number
  readonly revision: number
}

export type OverviewInput = {
  readonly nowMs: number
  readonly provenance: 'demo' | 'private'
  readonly integration: HomeIntegration
  readonly daily: readonly StoredDailyReading[]
  readonly intervals: readonly NormalizedLoadCurveInterval[]
  readonly tariffs: readonly TariffVersion[]
  /** Days listed in `days` (heatmap and history), counted back from yesterday. */
  readonly historyDays?: number
}

/** Enedis publishes D on D+1 around 08:00, sometimes later: expect yesterday only after 10:00. */
export const PUBLICATION_MINUTE = 10 * 60

const sum = (values: Iterable<number>) => {
  let total = 0
  for (const value of values) total += value
  return total
}

const changeBp = (current: number, previous: number) =>
  previous > 0 ? Math.round(((current - previous) * 10_000) / previous) : null

type DayCurve = {
  wattMinutes: number
  offPeakWattMinutes: number
  minutes: number
  complete: boolean
}

const curveByDay = (
  intervals: readonly NormalizedLoadCurveInterval[],
  tariffs: readonly TariffVersion[]
): Map<IsoDay, DayCurve> => {
  const result = new Map<IsoDay, DayCurve>()
  for (const interval of intervals) {
    const tariff = tariffForDay(tariffs, interval.day)
    const offPeak =
      tariff?.option === 'hphc' &&
      isOffPeakMinute(parisMinuteOfDay(Date.parse(interval.startUtc)), tariff.offPeakWindows)
    const entry = result.get(interval.day) ?? {
      wattMinutes: 0,
      offPeakWattMinutes: 0,
      minutes: 0,
      complete: false,
    }
    const wattMinutes = interval.averagePowerW * interval.intervalMinutes
    entry.wattMinutes += wattMinutes
    if (offPeak) entry.offPeakWattMinutes += wattMinutes
    entry.minutes += interval.intervalMinutes
    result.set(interval.day, entry)
  }
  for (const [day, entry] of result) entry.complete = entry.minutes === hoursInParisDay(day) * 60
  return result
}

const localClock = (utcMs: number) => {
  const minute = parisMinuteOfDay(utcMs)
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

const buildIntraday = (
  intervals: readonly NormalizedLoadCurveInterval[],
  curves: Map<IsoDay, DayCurve>,
  tariffs: readonly TariffVersion[]
): HomeIntraday | null => {
  const days = [...curves.keys()].sort()
  const day = [...days].reverse().find(candidate => curves.get(candidate)?.complete) ?? days.at(-1)
  if (!day) return null
  const curve = curves.get(day)
  if (!curve) return null
  const tariff = tariffForDay(tariffs, day)
  const points = intervals
    .filter(interval => interval.day === day)
    .map(interval => {
      const startMs = Date.parse(interval.startUtc)
      const period: HomePeriod =
        tariff?.option === 'hphc'
          ? isOffPeakMinute(parisMinuteOfDay(startMs), tariff.offPeakWindows)
            ? 'off_peak'
            : 'peak'
          : 'base'
      return {
        startUtc: interval.startUtc,
        endUtc: interval.endUtc,
        localStart: localClock(startMs),
        averagePowerW: interval.averagePowerW,
        period,
      }
    })
  const first = intervals.find(interval => interval.day === day)
  return {
    day,
    intervalMinutes: first?.intervalMinutes ?? 30,
    hoursInDay: hoursInParisDay(day),
    complete: curve.complete,
    energyWh: Math.round(curve.wattMinutes / 60),
    offPeakEnergyWh: tariff?.option === 'hphc' ? Math.round(curve.offPeakWattMinutes / 60) : null,
    peakPowerW: points.reduce((max, point) => Math.max(max, point.averagePowerW), 0),
    points,
  }
}

export const buildHomeEnergyOverview = (input: OverviewInput): HomeEnergyOverview => {
  const today = parisToday(input.nowMs)
  const yesterday = addDays(today, -1)
  const expectedLatestDay =
    parisMinuteOfDay(input.nowMs) >= PUBLICATION_MINUTE ? yesterday : addDays(today, -2)
  const readings = new Map(input.daily.filter(row => row.day < today).map(row => [row.day, row]))
  const sortedDays = [...readings.keys()].sort()
  const latestDay = sortedDays.at(-1) ?? null
  const earliestDay = sortedDays[0] ?? null
  const curves = curveByDay(input.intervals, input.tariffs)

  /* Costs per day (nano-euros), only where a tariff covers the day. */
  let splitAssumed = false
  let daysWithoutTariff = 0
  const costNano = new Map<IsoDay, number>()
  for (const [day, reading] of readings) {
    const tariff = tariffForDay(input.tariffs, day)
    if (!tariff) {
      daysWithoutTariff += 1
      continue
    }
    const curve = curves.get(day)
    const cost = estimateDayCost(
      {
        day,
        energyWh: reading.energyWh,
        offPeakShare:
          curve?.complete && curve.wattMinutes > 0
            ? { num: curve.offPeakWattMinutes, den: curve.wattMinutes }
            : null,
      },
      tariff
    )
    costNano.set(day, cost.totalNano)
  }

  /* Daily history. */
  const historyDays = input.historyDays ?? 400
  const days: HomeDailyPoint[] = enumerateDays(addDays(today, -historyDays), today).map(day => {
    const reading = readings.get(day)
    if (reading) {
      const nano = costNano.get(day)
      return {
        day,
        energyWh: reading.energyWh,
        status: reading.revision > 1 ? 'corrected' : 'measured',
        revision: reading.revision,
        costMicroEur: nano === undefined ? null : nanoToMicro(nano),
      }
    }
    const pending = latestDay === null || day > latestDay
    return {
      day,
      energyWh: null,
      status: pending ? 'pending' : 'missing',
      revision: null,
      costMicroEur: null,
    }
  })

  /* Freshness. */
  const ninetyAgo = addDays(today, -90)
  const missingDaysLast90 =
    latestDay === null || earliestDay === null
      ? []
      : enumerateDays(
          ninetyAgo > earliestDay ? ninetyAgo : earliestDay,
          addDays(latestDay, 1)
        ).filter(day => !readings.has(day))
  const delayDays =
    latestDay === null ? null : Math.max(0, daysBetween(latestDay, expectedLatestDay))
  const freshness: HomeFreshness = {
    state:
      delayDays === null
        ? 'empty'
        : delayDays === 0
          ? 'fresh'
          : delayDays <= 2
            ? 'delayed'
            : 'stale',
    latestDay,
    expectedLatestDay,
    delayDays,
    missingDaysLast90,
    correctedDaysLast90: [...readings.values()].filter(
      row => row.day >= ninetyAgo && row.revision > 1
    ).length,
  }

  /* Months. */
  const months: HomeMonth[] = []
  if (earliestDay !== null) {
    const byMonth = new Map<
      string,
      { energyWh: number; days: number; nano: number; priced: number }
    >()
    for (const [day, reading] of readings) {
      const key = monthOf(day)
      const entry = byMonth.get(key) ?? { energyWh: 0, days: 0, nano: 0, priced: 0 }
      entry.energyWh += reading.energyWh
      entry.days += 1
      const nano = costNano.get(day)
      if (nano !== undefined) {
        entry.nano += nano
        entry.priced += 1
      }
      byMonth.set(key, entry)
    }
    for (let month = monthOf(earliestDay); month <= monthOf(today); month = nextMonth(month)) {
      const entry = byMonth.get(month)
      const previous = byMonth.get(previousMonth(month))
      const totalDays = daysInMonth(month)
      const average = entry && entry.days > 0 ? Math.round(entry.energyWh / entry.days) : null
      const previousAverage =
        previous && previous.days > 0 ? previous.energyWh / previous.days : null
      months.push({
        month,
        energyWh: entry?.energyWh ?? 0,
        daysMeasured: entry?.days ?? 0,
        daysInMonth: totalDays,
        complete: (entry?.days ?? 0) === totalDays,
        dailyAverageWh: average,
        costMicroEur:
          entry && entry.priced === entry.days && entry.days > 0 ? nanoToMicro(entry.nano) : null,
        previousMonthEnergyWh: previous?.energyWh ?? null,
        momChangeBp:
          entry && entry.days > 0 && previousAverage !== null
            ? changeBp(entry.energyWh / entry.days, previousAverage)
            : null,
      })
    }
  }

  /* Latest day and 30-day statistics. */
  const windowSum = (end: IsoDay | null, length: number) => {
    if (end === null) return null
    const values = enumerateDays(addDays(end, -(length - 1)), addDays(end, 1))
      .map(day => readings.get(day)?.energyWh)
      .filter((value): value is number => value !== undefined)
    return values.length === 0 ? null : { total: sum(values), count: values.length }
  }
  const last30 = windowSum(latestDay, 30)
  const previous30 = windowSum(latestDay === null ? null : addDays(latestDay, -30), 30)
  const yearAgo30 = windowSum(latestDay === null ? null : addDays(latestDay, -364), 30)
  const trendChangeBp =
    last30 && previous30
      ? changeBp(last30.total / last30.count, previous30.total / previous30.count)
      : null

  /* Cost summary. */
  const sumCost = (daysList: IsoDay[]) => {
    const values = daysList
      .map(day => costNano.get(day))
      .filter((v): v is number => v !== undefined)
    return values.length === 0 ? null : nanoToMicro(sum(values))
  }
  const currentMonthDays = [...readings.keys()].filter(day => monthOf(day) === monthOf(today))
  const last30Days =
    latestDay === null
      ? []
      : enumerateDays(addDays(latestDay, -29), addDays(latestDay, 1)).filter(d => readings.has(d))
  for (const day of last30Days) {
    const tariff = tariffForDay(input.tariffs, day)
    const curve = curves.get(day)
    if (tariff?.option === 'hphc' && !curve?.complete) splitAssumed = true
  }
  const currentTariff = tariffForDay(input.tariffs, yesterday)
  const cost: HomeCost = {
    label: 'Estimation',
    state: input.tariffs.length === 0 ? 'missing_tariff' : daysWithoutTariff > 0 ? 'partial' : 'ok',
    yesterdayMicroEur: latestDay === null ? null : (sumCost([latestDay]) ?? null),
    monthToDateMicroEur: sumCost(currentMonthDays),
    last30DaysMicroEur: sumCost(last30Days),
    splitAssumed,
    currentTariff,
  }

  const previousDay = latestDay === null ? null : addDays(latestDay, -1)
  return {
    provenance: input.provenance,
    timezone: HOME_TIMEZONE,
    generatedAt: new Date(input.nowMs).toISOString(),
    today,
    integration: input.integration,
    freshness,
    latest: {
      day: latestDay,
      energyWh: latestDay === null ? null : (readings.get(latestDay)?.energyWh ?? null),
      previousDay,
      previousEnergyWh: previousDay === null ? null : (readings.get(previousDay)?.energyWh ?? null),
      weekAgoEnergyWh:
        latestDay === null ? null : (readings.get(addDays(latestDay, -7))?.energyWh ?? null),
    },
    stats: {
      dailyAverage30Wh: last30 ? Math.round(last30.total / last30.count) : null,
      last30Wh: last30?.total ?? null,
      previous30Wh: previous30?.total ?? null,
      trend:
        trendChangeBp === null
          ? null
          : trendChangeBp > 300
            ? 'up'
            : trendChangeBp < -300
              ? 'down'
              : 'flat',
      trendChangeBp,
      yearAgo30Wh: yearAgo30?.total ?? null,
    },
    days,
    months,
    intraday: buildIntraday(input.intervals, curves, input.tariffs),
    cost,
  }
}

const nextMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7)
}
