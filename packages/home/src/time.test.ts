import { describe, expect, it } from 'bun:test'
import {
  addDays,
  daysBetween,
  enumerateDays,
  hoursInParisDay,
  isIsoDay,
  parisDayOf,
  parisDayStartUtc,
  parisLocalToUtcCandidates,
  parisMinuteOfDay,
  parseLocalDateTime,
  resolveParisLocal,
} from './time'

describe('Europe/Paris calendar', () => {
  it('validates real calendar days only', () => {
    expect(isIsoDay('2026-02-28')).toBe(true)
    expect(isIsoDay('2026-02-29')).toBe(false)
    expect(isIsoDay('2028-02-29')).toBe(true)
    expect(isIsoDay('2026-2-1')).toBe(false)
  })

  it('does day arithmetic without host timezone', () => {
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
    expect(daysBetween('2026-10-24', '2026-10-27')).toBe(3)
    expect(enumerateDays('2026-10-24', '2026-10-27')).toEqual([
      '2026-10-24',
      '2026-10-25',
      '2026-10-26',
    ])
  })

  it('knows 23, 24 and 25 hour days', () => {
    expect(hoursInParisDay('2026-03-29')).toBe(23)
    expect(hoursInParisDay('2026-10-25')).toBe(25)
    expect(hoursInParisDay('2026-06-15')).toBe(24)
    expect(hoursInParisDay('2025-03-30')).toBe(23)
    expect(hoursInParisDay('2025-10-26')).toBe(25)
  })

  it('maps local midnight to the right UTC instant in winter and summer', () => {
    expect(new Date(parisDayStartUtc('2026-01-15')).toISOString()).toBe('2026-01-14T23:00:00.000Z')
    expect(new Date(parisDayStartUtc('2026-07-15')).toISOString()).toBe('2026-07-14T22:00:00.000Z')
  })

  it('returns two instants in the repeated autumn hour and none in the skipped spring hour', () => {
    expect(
      parisLocalToUtcCandidates(2026, 10, 25, 2, 30).map(ms => new Date(ms).toISOString())
    ).toEqual(['2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z'])
    expect(parisLocalToUtcCandidates(2026, 3, 29, 2, 30)).toEqual([])
  })

  it('walks the repeated hour in order', () => {
    const local = parseLocalDateTime('2026-10-25 02:30:00')
    if (!local) throw new Error('parse failed')
    const first = resolveParisLocal(local)
    const second = resolveParisLocal(local, first ?? undefined)
    expect(new Date(first ?? 0).toISOString()).toBe('2026-10-25T00:30:00.000Z')
    expect(new Date(second ?? 0).toISOString()).toBe('2026-10-25T01:30:00.000Z')
  })

  it('accepts 24:00 as the next local midnight and rejects garbage', () => {
    const local = parseLocalDateTime('2026-01-15 24:00:00')
    expect(local).not.toBeNull()
    expect(new Date(resolveParisLocal(local!) ?? 0).toISOString()).toBe('2026-01-15T23:00:00.000Z')
    expect(parseLocalDateTime('2026-01-15T25:00:00')).toBeNull()
    expect(parseLocalDateTime('not a date')).toBeNull()
  })

  it('derives local day and minute from UTC instants', () => {
    const ms = Date.parse('2026-07-14T22:30:00Z')
    expect(parisDayOf(ms)).toBe('2026-07-15')
    expect(parisMinuteOfDay(ms)).toBe(30)
  })
})
