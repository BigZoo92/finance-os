import { describe, expect, test } from 'bun:test'
import { barAvailableAt } from './calendars'
import {
  addWeekdays,
  dateInZone,
  easterSunday,
  firstOfMonthAfter,
  isTargetBusinessDay,
  nextTargetBusinessDay,
  toInstant,
  zonedTimeToInstant,
} from './time'

const at = (date: string, time: string, zone: string) =>
  toInstant(zonedTimeToInstant(date, time, zone))

describe('zonedTimeToInstant', () => {
  test('follows European daylight saving (last Sunday of March / October)', () => {
    expect(at('2026-03-27', '17:30', 'Europe/Paris')).toBe('2026-03-27T16:30:00.000Z')
    expect(at('2026-03-30', '17:30', 'Europe/Paris')).toBe('2026-03-30T15:30:00.000Z')
    expect(at('2025-10-24', '12:00', 'Europe/Berlin')).toBe('2025-10-24T10:00:00.000Z')
    expect(at('2025-10-27', '12:00', 'Europe/Berlin')).toBe('2025-10-27T11:00:00.000Z')
  })

  test('follows US daylight saving (first Sunday of November)', () => {
    expect(at('2025-10-31', '16:00', 'America/New_York')).toBe('2025-10-31T20:00:00.000Z')
    expect(at('2025-11-03', '16:00', 'America/New_York')).toBe('2025-11-03T21:00:00.000Z')
  })

  test('London and Tokyo', () => {
    expect(at('2026-07-01', '16:30', 'Europe/London')).toBe('2026-07-01T15:30:00.000Z')
    expect(at('2026-01-05', '16:30', 'Europe/London')).toBe('2026-01-05T16:30:00.000Z')
    expect(at('2026-10-14', '15:30', 'Asia/Tokyo')).toBe('2026-10-14T06:30:00.000Z')
  })

  test('a wall time in the spring-forward gap moves to the instant after it', () => {
    // 02:30 does not exist in Paris on 2026-03-29.
    expect(at('2026-03-29', '02:30', 'Europe/Paris')).toBe('2026-03-29T01:30:00.000Z')
  })

  test('the autumn overlap resolves to the earlier instant', () => {
    expect(at('2025-10-26', '02:30', 'Europe/Paris')).toBe('2025-10-26T00:30:00.000Z')
  })

  test('dateInZone reads the calendar date in the exchange zone', () => {
    // 2026-10-13T23:30Z is already the 14th in Tokyo.
    expect(dateInZone(Date.parse('2026-10-13T23:30:00Z'), 'Asia/Tokyo')).toBe('2026-10-14')
    expect(dateInZone(Date.parse('2026-10-14T03:30:00Z'), 'America/New_York')).toBe('2026-10-13')
  })
})

describe('calendars', () => {
  test('bar availability = local close + 20 minutes, DST included', () => {
    expect(toInstant(barAvailableAt('XPAR', '2026-03-27'))).toBe('2026-03-27T16:50:00.000Z')
    expect(toInstant(barAvailableAt('XPAR', '2026-03-30'))).toBe('2026-03-30T15:50:00.000Z')
    expect(toInstant(barAvailableAt('XLON', '2026-03-30'))).toBe('2026-03-30T15:50:00.000Z')
    expect(toInstant(barAvailableAt('XNYS', '2025-10-31'))).toBe('2025-10-31T20:20:00.000Z')
    expect(toInstant(barAvailableAt('XNYS', '2025-11-03'))).toBe('2025-11-03T21:20:00.000Z')
  })
})

describe('TARGET calendar', () => {
  test('Easter dates', () => {
    expect(easterSunday(2024)).toBe('2024-03-31')
    expect(easterSunday(2025)).toBe('2025-04-20')
    expect(easterSunday(2026)).toBe('2026-04-05')
  })

  test('closing days: weekends, 1 Jan, Good Friday, Easter Monday, 1 May, 25–26 Dec', () => {
    for (const closed of [
      '2026-01-01',
      '2026-04-03',
      '2026-04-06',
      '2026-05-01',
      '2026-12-25',
      '2026-12-26',
      '2026-10-24',
    ]) {
      expect(isTargetBusinessDay(closed)).toBe(false)
    }
    for (const open of ['2026-04-02', '2026-04-07', '2026-05-14', '2026-12-24', '2026-12-31']) {
      expect(isTargetBusinessDay(open)).toBe(true)
    }
  })

  test('next TARGET business day skips Easter', () => {
    expect(nextTargetBusinessDay('2026-04-02')).toBe('2026-04-07')
    expect(nextTargetBusinessDay('2026-03-27')).toBe('2026-03-30')
    expect(nextTargetBusinessDay('2025-12-24')).toBe('2025-12-29')
  })
})

describe('date arithmetic', () => {
  test('addWeekdays skips weekends', () => {
    expect(addWeekdays('2026-03-27', 2)).toBe('2026-03-31')
    expect(addWeekdays('2026-03-25', 1)).toBe('2026-03-26')
  })

  test('firstOfMonthAfter wraps years', () => {
    expect(firstOfMonthAfter('2025-12-01', 2)).toBe('2026-02-01')
    expect(firstOfMonthAfter('2025-11-15', 1)).toBe('2025-12-01')
  })
})
