import type { IsoDate, IsoInstant } from '@finance-os/finance-engine/market'

/**
 * Calendar arithmetic for publication rules. Wall-clock times are converted
 * through `Intl` time-zone data, so daylight-saving transitions (last Sunday
 * of March/October in Europe, second Sunday of March/first of November in New
 * York) are handled without hard-coded offsets.
 */

const DAY_MS = 86_400_000
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const LOCAL_TIME = /^(\d{2}):(\d{2})$/

const formatters = new Map<string, Intl.DateTimeFormat>()

const formatterFor = (timeZone: string) => {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    formatters.set(timeZone, formatter)
  }
  return formatter
}

type WallClock = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const wallClock = (epochMs: number, timeZone: string): WallClock => {
  const parts: Record<string, number> = {}
  for (const part of formatterFor(timeZone).formatToParts(epochMs)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value)
  }
  return {
    year: parts.year ?? Number.NaN,
    month: parts.month ?? Number.NaN,
    day: parts.day ?? Number.NaN,
    hour: parts.hour ?? Number.NaN,
    minute: parts.minute ?? Number.NaN,
    second: parts.second ?? Number.NaN,
  }
}

/** Offset of `timeZone` from UTC at an instant, in milliseconds (+02:00 → 7 200 000). */
export const zoneOffsetMs = (epochMs: number, timeZone: string) => {
  const clock = wallClock(epochMs, timeZone)
  const asUtc = Date.UTC(
    clock.year,
    clock.month - 1,
    clock.day,
    clock.hour,
    clock.minute,
    clock.second
  )
  return asUtc - Math.floor(epochMs / 1000) * 1000
}

const pad = (value: number, width = 2) => String(value).padStart(width, '0')

export const parseIsoDate = (date: IsoDate) => {
  const match = ISO_DATE.exec(date)
  if (!match) throw new RangeError(`invalid date: ${date}`)
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const epoch = Date.UTC(year, month - 1, day)
  const check = new Date(epoch)
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day)
    throw new RangeError(`invalid date: ${date}`)
  return { year, month, day, epoch }
}

/** Calendar date of an instant in a time zone. */
export const dateInZone = (epochMs: number, timeZone: string): IsoDate => {
  const clock = wallClock(epochMs, timeZone)
  return `${pad(clock.year, 4)}-${pad(clock.month)}-${pad(clock.day)}`
}

/**
 * Instant at which the wall clock of `timeZone` shows `date` `HH:MM`. In the
 * spring-forward gap the later valid instant is returned; in the autumn
 * overlap the earlier one (publication rules never fall in either).
 */
export const zonedTimeToInstant = (date: IsoDate, localTime: string, timeZone: string) => {
  const match = LOCAL_TIME.exec(localTime)
  if (!match) throw new RangeError(`invalid local time: ${localTime}`)
  const { year, month, day } = parseIsoDate(date)
  const wall = Date.UTC(year, month - 1, day, Number(match[1]), Number(match[2]))
  // A zone changes its offset at most once within a day: the offsets one day
  // before and after bracket every candidate.
  const before = zoneOffsetMs(wall - DAY_MS, timeZone)
  const after = zoneOffsetMs(wall + DAY_MS, timeZone)
  const candidates = [wall - before, wall - after]
    .filter(instant => instant + zoneOffsetMs(instant, timeZone) === wall)
    .sort((a, b) => a - b)
  return candidates[0] ?? wall - before
}

export const toInstant = (epochMs: number): IsoInstant => new Date(epochMs).toISOString()

export const addDays = (date: IsoDate, days: number): IsoDate =>
  new Date(parseIsoDate(date).epoch + days * DAY_MS).toISOString().slice(0, 10)

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (date: IsoDate) => new Date(parseIsoDate(date).epoch).getUTCDay()

export const isWeekend = (date: IsoDate) => {
  const day = weekday(date)
  return day === 0 || day === 6
}

/** The `count`-th Monday-to-Friday day after `date` (holidays ignored). */
export const addWeekdays = (date: IsoDate, count: number): IsoDate => {
  let current = date
  let remaining = count
  while (remaining > 0) {
    current = addDays(current, 1)
    if (!isWeekend(current)) remaining -= 1
  }
  return current
}

/** First day of the month `months` after the month of `date`. */
export const firstOfMonthAfter = (date: IsoDate, months: number): IsoDate => {
  const { year, month } = parseIsoDate(date)
  const index = year * 12 + (month - 1) + months
  return `${pad(Math.floor(index / 12), 4)}-${pad((index % 12) + 1)}-01`
}

/** Gregorian Easter Sunday (anonymous Gregorian algorithm, Meeus/Jones/Butcher). */
export const easterSunday = (year: number): IsoDate => {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`
}

/**
 * TARGET2 / T2 closing days (ECB, "TARGET closing days", in force since
 * 2002): Saturdays, Sundays, 1 January, Good Friday, Easter Monday, 1 May,
 * 25 and 26 December. The ECB publishes €STR, yield curves and reference
 * rates only on TARGET business days.
 */
export const isTargetBusinessDay = (date: IsoDate) => {
  if (isWeekend(date)) return false
  const monthDay = date.slice(5)
  if (
    monthDay === '01-01' ||
    monthDay === '05-01' ||
    monthDay === '12-25' ||
    monthDay === '12-26'
  ) {
    return false
  }
  const easter = easterSunday(Number(date.slice(0, 4)))
  return date !== addDays(easter, -2) && date !== addDays(easter, 1)
}

export const nextTargetBusinessDay = (date: IsoDate): IsoDate => {
  let current = addDays(date, 1)
  while (!isTargetBusinessDay(current)) current = addDays(current, 1)
  return current
}
