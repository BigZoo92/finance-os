import { Either } from 'effect'
import {
  enumerateDays,
  isIsoDay,
  type IsoDay,
  parisDayOf,
  parseLocalDateTime,
  resolveParisLocal,
} from '../time'
import type { ConsoDailyResponse, ConsoLoadCurveResponse } from './conso-api-schema'
import { SchemaChanged } from './errors'

/**
 * Normalization of provider bodies into the domain shape. Exact units only:
 * daily energy in integer Wh, load-curve average power in integer W with UTC
 * interval boundaries. Nothing here is aware of HTTP or storage.
 */

export type DayRange = {
  /** Inclusive local day. */
  readonly start: IsoDay
  /** Exclusive local day. */
  readonly end: IsoDay
}

export type NormalizedDailyReading = {
  readonly day: IsoDay
  readonly energyWh: number
}

export type DailyNormalization = {
  readonly readings: NormalizedDailyReading[]
  /** Days of the range without a value (null value or no point). */
  readonly absentDays: IsoDay[]
  /** Safe, value-free notes about dropped or conflicting points. */
  readonly anomalies: string[]
}

export type NormalizedLoadCurveInterval = {
  /** Paris day of the interval start. */
  readonly day: IsoDay
  readonly startUtc: string
  readonly endUtc: string
  readonly intervalMinutes: number
  readonly averagePowerW: number
}

export type LoadCurveNormalization = {
  readonly intervals: NormalizedLoadCurveInterval[]
  readonly anomalies: string[]
}

const INTEGER = /^\d+$/
const DECIMAL_KWH = /^(\d+)(?:\.(\d{1,3}))?$/

/** Parses a provider value to integer Wh without floating point. */
export const parseEnergyWh = (raw: string | number, unit: string): number | null => {
  const text = typeof raw === 'number' ? String(raw) : raw.trim()
  if (unit === 'Wh') {
    if (!INTEGER.test(text)) return null
    const value = Number(text)
    return Number.isSafeInteger(value) ? value : null
  }
  if (unit === 'kWh') {
    const match = DECIMAL_KWH.exec(text)
    if (!match) return null
    const value = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0') || '0')
    return Number.isSafeInteger(value) ? value : null
  }
  return null
}

const pickConsumption = <T extends { grandeurMetier?: string | undefined; unite: string }>(
  grandeur: readonly T[]
): T | undefined =>
  grandeur.find(g => g.grandeurMetier === 'CONS') ??
  (grandeur.length === 1 ? grandeur[0] : undefined)

export const normalizeDailyConsumption = (
  body: ConsoDailyResponse,
  range: DayRange
): Either.Either<DailyNormalization, SchemaChanged> => {
  const anomalies: string[] = []
  const expected = enumerateDays(range.start, range.end)
  if (body.grandeur.length === 0) {
    return Either.right({ readings: [], absentDays: expected, anomalies })
  }
  const series = pickConsumption(body.grandeur)
  if (!series) {
    return Either.left(new SchemaChanged({ message: 'daily response has no consumption series' }))
  }
  if (series.unite !== 'Wh' && series.unite !== 'kWh') {
    return Either.left(
      new SchemaChanged({
        message: 'daily response uses an unexpected unit',
        issues: [`unite:${series.unite.slice(0, 8)}`],
      })
    )
  }

  const byDay = new Map<IsoDay, number>()
  for (const point of series.points) {
    const day = point.d.slice(0, 10)
    if (!isIsoDay(day) || point.d.length !== 10) {
      anomalies.push('invalid_day')
      continue
    }
    if (day < range.start || day >= range.end) {
      anomalies.push('out_of_range')
      continue
    }
    if (point.v === null || point.v === undefined) continue
    const energyWh = parseEnergyWh(point.v, series.unite)
    if (energyWh === null) {
      anomalies.push('invalid_value')
      continue
    }
    const previous = byDay.get(day)
    if (previous !== undefined && previous !== energyWh) {
      anomalies.push(`duplicate_conflict:${day}`)
    }
    byDay.set(day, energyWh)
  }

  const readings = [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, energyWh]) => ({ day, energyWh }))
  const absentDays = expected.filter(day => !byDay.has(day))
  return Either.right({ readings, absentDays, anomalies })
}

const DURATION = /^PT(?:(\d+)H)?(?:(\d+)M)?$/

export const parseStepMinutes = (step: string | undefined): number | null => {
  if (step === undefined) return null
  const match = DURATION.exec(step)
  if (!match || (match[1] === undefined && match[2] === undefined)) return null
  const minutes = Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0)
  return minutes > 0 && minutes <= 60 ? minutes : null
}

/**
 * Load-curve points carry the local END of their interval without an offset.
 * Points are walked in order so the repeated autumn hour resolves to two
 * distinct instants; a point in the skipped spring hour is dropped.
 */
export const normalizeLoadCurve = (
  body: ConsoLoadCurveResponse,
  range: DayRange,
  defaultStepMinutes = 30
): Either.Either<LoadCurveNormalization, SchemaChanged> => {
  const anomalies: string[] = []
  if (body.grandeur.length === 0) return Either.right({ intervals: [], anomalies })
  const series = pickConsumption(body.grandeur)
  if (!series) {
    return Either.left(new SchemaChanged({ message: 'load curve has no consumption series' }))
  }
  if (series.unite !== 'W') {
    return Either.left(
      new SchemaChanged({
        message: 'load curve uses an unexpected unit',
        issues: [`unite:${series.unite.slice(0, 8)}`],
      })
    )
  }

  const byStart = new Map<number, NormalizedLoadCurveInterval>()
  let previousEnd: number | undefined
  for (const point of series.points) {
    const local = parseLocalDateTime(point.d)
    if (!local) {
      anomalies.push('invalid_timestamp')
      continue
    }
    const endMs = resolveParisLocal(local, previousEnd)
    if (endMs === null) {
      anomalies.push('nonexistent_local_time')
      continue
    }
    previousEnd = endMs
    const stepMinutes = parseStepMinutes(point.p) ?? defaultStepMinutes
    if (point.v === null || point.v === undefined) continue
    const text = typeof point.v === 'number' ? String(point.v) : point.v.trim()
    if (!INTEGER.test(text) || !Number.isSafeInteger(Number(text))) {
      anomalies.push('invalid_value')
      continue
    }
    const startMs = endMs - stepMinutes * 60_000
    const day = parisDayOf(startMs)
    if (day < range.start || day >= range.end) {
      anomalies.push('out_of_range')
      continue
    }
    if (byStart.has(startMs)) anomalies.push('duplicate_interval')
    byStart.set(startMs, {
      day,
      startUtc: new Date(startMs).toISOString(),
      endUtc: new Date(endMs).toISOString(),
      intervalMinutes: stepMinutes,
      averagePowerW: Number(text),
    })
  }

  const intervals = [...byStart.entries()].sort(([a], [b]) => a - b).map(([, value]) => value)
  return Either.right({ intervals, anomalies })
}
