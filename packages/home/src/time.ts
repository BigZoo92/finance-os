/**
 * Europe/Paris calendar arithmetic for electricity data.
 *
 * Enedis publishes daily values per local calendar day and load-curve points
 * as local wall-clock timestamps without an offset. Everything stored or sent
 * over the wire is either a local day (`YYYY-MM-DD` with an explicit timezone)
 * or a UTC instant. Days are handled as plain strings so no host timezone ever
 * leaks into a calculation.
 */

export const HOME_TIMEZONE = 'Europe/Paris' as const

export type IsoDay = string

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/

const DAY_MS = 86_400_000

/** Strict `YYYY-MM-DD` that is a real calendar date. */
export const isIsoDay = (value: string): value is IsoDay => {
  const match = ISO_DAY.exec(value)
  if (!match) return false
  const [, y, m, d] = match
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  return (
    date.getUTCFullYear() === Number(y) &&
    date.getUTCMonth() === Number(m) - 1 &&
    date.getUTCDate() === Number(d)
  )
}

const dayToUtcMidnight = (day: IsoDay) => {
  const match = ISO_DAY.exec(day)
  if (!match || !isIsoDay(day)) {
    throw new RangeError(`invalid day ${day}`)
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

const utcMidnightToDay = (ms: number): IsoDay => new Date(ms).toISOString().slice(0, 10)

export const addDays = (day: IsoDay, count: number): IsoDay =>
  utcMidnightToDay(dayToUtcMidnight(day) + count * DAY_MS)

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: IsoDay, to: IsoDay) =>
  Math.round((dayToUtcMidnight(to) - dayToUtcMidnight(from)) / DAY_MS)

/** Days in `[start, end)`. */
export const enumerateDays = (start: IsoDay, end: IsoDay): IsoDay[] => {
  const days: IsoDay[] = []
  for (let day = start; day < end; day = addDays(day, 1)) {
    days.push(day)
  }
  return days
}

/** 0 = Monday … 6 = Sunday. */
export const isoWeekday = (day: IsoDay) => (new Date(dayToUtcMidnight(day)).getUTCDay() + 6) % 7

export const monthOf = (day: IsoDay) => day.slice(0, 7)

export const daysInMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export const previousMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const date = new Date(Date.UTC(y, m - 2, 1))
  return date.toISOString().slice(0, 7)
}

const parisFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: HOME_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

type LocalParts = { y: number; mo: number; d: number; h: number; mi: number; s: number }

const toParisParts = (utcMs: number): LocalParts => {
  const parts: Record<string, number> = {}
  for (const part of parisFormatter.formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value)
  }
  return {
    y: parts.year ?? 0,
    mo: parts.month ?? 0,
    d: parts.day ?? 0,
    h: parts.hour ?? 0,
    mi: parts.minute ?? 0,
    s: parts.second ?? 0,
  }
}

/** Offset of Europe/Paris from UTC at the given instant, in minutes (60 or 120). */
export const parisOffsetMinutes = (utcMs: number) => {
  const p = toParisParts(utcMs)
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s)
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60_000)
}

/** Local calendar day in Europe/Paris of a UTC instant. */
export const parisDayOf = (utcMs: number): IsoDay => {
  const p = toParisParts(utcMs)
  return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

/** Local wall-clock minutes since midnight in Europe/Paris. */
export const parisMinuteOfDay = (utcMs: number) => {
  const p = toParisParts(utcMs)
  return p.h * 60 + p.mi
}

/**
 * Every UTC instant whose Paris wall clock reads the given local time: one in
 * the normal case, two in the repeated autumn hour, none in the skipped spring
 * hour. Sorted ascending.
 */
export const parisLocalToUtcCandidates = (
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s = 0
): number[] => {
  const naive = Date.UTC(y, mo - 1, d, h, mi, s)
  const candidates = [naive - 120 * 60_000, naive - 60 * 60_000]
  return candidates.filter(candidate => {
    const p = toParisParts(candidate)
    return p.y === y && p.mo === mo && p.d === d && p.h === h && p.mi === mi && p.s === s
  })
}

/** UTC instant of local midnight starting the given Paris day. */
export const parisDayStartUtc = (day: IsoDay): number => {
  const match = ISO_DAY.exec(day)
  if (!match || !isIsoDay(day)) throw new RangeError(`invalid day ${day}`)
  const [first] = parisLocalToUtcCandidates(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    0,
    0
  )
  if (first === undefined) throw new RangeError(`no local midnight for ${day}`)
  return first
}

/** 23, 24 or 25 depending on daylight saving transitions. */
export const hoursInParisDay = (day: IsoDay) =>
  Math.round((parisDayStartUtc(addDays(day, 1)) - parisDayStartUtc(day)) / 3_600_000)

export type ParsedLocalDateTime = {
  y: number
  mo: number
  d: number
  h: number
  mi: number
  s: number
}

export const parseLocalDateTime = (value: string): ParsedLocalDateTime | null => {
  const match = LOCAL_DATE_TIME.exec(value)
  if (!match) return null
  const [, y, mo, d, h, mi, s] = match
  const day = `${y}-${mo}-${d}`
  if (!isIsoDay(day)) return null
  const hour = Number(h)
  const minute = Number(mi)
  const second = s === undefined ? 0 : Number(s)
  // Enedis writes the end of the last interval of a day as 24:00 on some feeds; accept it.
  if (hour > 24 || minute > 59 || second > 59 || (hour === 24 && (minute > 0 || second > 0))) {
    return null
  }
  return { y: Number(y), mo: Number(mo), d: Number(d), h: hour, mi: minute, s: second }
}

/**
 * Resolves an offset-less Paris timestamp to a UTC instant. Inside the repeated
 * autumn hour the earliest instant strictly after `after` wins, so an ordered
 * feed walks through both occurrences. Returns null for non-existent times.
 */
export const resolveParisLocal = (value: ParsedLocalDateTime, after?: number): number | null => {
  if (value.h === 24) {
    const nextDay = addDays(
      `${value.y}-${String(value.mo).padStart(2, '0')}-${String(value.d).padStart(2, '0')}`,
      1
    )
    return parisDayStartUtc(nextDay)
  }
  const candidates = parisLocalToUtcCandidates(
    value.y,
    value.mo,
    value.d,
    value.h,
    value.mi,
    value.s
  )
  if (candidates.length === 0) return null
  if (after === undefined) return candidates[0] ?? null
  return (
    candidates.find(candidate => candidate > after) ?? candidates[candidates.length - 1] ?? null
  )
}

/** Today in Paris for a clock reading. */
export const parisToday = (nowMs: number): IsoDay => parisDayOf(nowMs)
