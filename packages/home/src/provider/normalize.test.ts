import { describe, expect, it } from 'bun:test'
import { Either } from 'effect'
import { consoDailyResponseSchema, consoLoadCurveResponseSchema } from './conso-api-schema'
import {
  normalizeDailyConsumption,
  normalizeLoadCurve,
  parseEnergyWh,
  parseStepMinutes,
} from './normalize'

// Shape of a Mesure synchrone V2 daily body (anonymised, see PROVIDERS.md).
const dailyBody = {
  idPrm: '99999999999991',
  etapeMetier: 'BRUT',
  periode: { dateDebut: '2026-09-29', dateFin: '2026-10-01' },
  typeValeur: 'GLOBALE',
  modeCalcul: 'DIFF.INDEX',
  pas: 'P1D',
  grandeur: [
    {
      grandeurMetier: 'CONS',
      grandeurPhysique: 'EA',
      unite: 'Wh',
      points: [
        { v: '33495', d: '2026-09-29' },
        { v: '38022', d: '2026-09-30' },
      ],
      calendrier: [],
    },
  ],
  contexte: [],
}

const parseDaily = (body: unknown, start: string, end: string) =>
  normalizeDailyConsumption(consoDailyResponseSchema.parse(body), { start, end })

describe('normalizeDailyConsumption', () => {
  it('normalizes a V2 daily body to integer Wh', () => {
    const result = parseDaily(dailyBody, '2026-09-29', '2026-10-01')
    expect(Either.isRight(result)).toBe(true)
    if (Either.isRight(result)) {
      expect(result.right.readings).toEqual([
        { day: '2026-09-29', energyWh: 33_495 },
        { day: '2026-09-30', energyWh: 38_022 },
      ])
      expect(result.right.absentDays).toEqual([])
      expect(result.right.anomalies).toEqual([])
    }
  })

  it('strips identifiers: the PRM never reaches the normalized result', () => {
    const result = parseDaily(dailyBody, '2026-09-29', '2026-10-01')
    expect(JSON.stringify(result)).not.toContain('99999999999991')
  })

  it('reports null values and missing points as absent days (end exclusive)', () => {
    const body = {
      grandeur: [{ grandeurMetier: 'CONS', unite: 'Wh', points: [{ v: null, d: '2026-09-29' }] }],
    }
    const result = parseDaily(body, '2026-09-29', '2026-10-01')
    expect(Either.getOrThrow(result).absentDays).toEqual(['2026-09-29', '2026-09-30'])
  })

  it('keeps the last value of conflicting duplicates and flags it', () => {
    const body = {
      grandeur: [
        {
          grandeurMetier: 'CONS',
          unite: 'Wh',
          points: [
            { v: '100', d: '2026-09-29' },
            { v: '120', d: '2026-09-29' },
            { v: '120', d: '2026-09-29' },
          ],
        },
      ],
    }
    const result = Either.getOrThrow(parseDaily(body, '2026-09-29', '2026-09-30'))
    expect(result.readings).toEqual([{ day: '2026-09-29', energyWh: 120 }])
    expect(result.anomalies).toEqual(['duplicate_conflict:2026-09-29'])
  })

  it('drops out-of-range, invalid days and invalid values', () => {
    const body = {
      grandeur: [
        {
          grandeurMetier: 'CONS',
          unite: 'Wh',
          points: [
            { v: '1', d: '2026-09-28' },
            { v: '2', d: '2026-02-30' },
            { v: '-5', d: '2026-09-29' },
            { v: '3.5', d: '2026-09-29' },
          ],
        },
      ],
    }
    const result = Either.getOrThrow(parseDaily(body, '2026-09-29', '2026-09-30'))
    expect(result.readings).toEqual([])
    expect(result.anomalies).toEqual([
      'out_of_range',
      'invalid_day',
      'invalid_value',
      'invalid_value',
    ])
  })

  it('fails with SchemaChanged on an unexpected unit', () => {
    const body = { grandeur: [{ grandeurMetier: 'CONS', unite: 'VA', points: [] }] }
    const result = parseDaily(body, '2026-09-29', '2026-09-30')
    expect(Either.isLeft(result) && result.left._tag).toBe('SchemaChanged')
  })

  it('treats an empty grandeur array as no data rather than a break', () => {
    const result = Either.getOrThrow(parseDaily({ grandeur: [] }, '2026-09-29', '2026-09-30'))
    expect(result.absentDays).toEqual(['2026-09-29'])
  })

  it('rejects a body without grandeur through the schema', () => {
    expect(consoDailyResponseSchema.safeParse({ meter_reading: {} }).success).toBe(false)
  })
})

describe('parseEnergyWh', () => {
  it('parses exact Wh and kWh without floats', () => {
    expect(parseEnergyWh('33495', 'Wh')).toBe(33_495)
    expect(parseEnergyWh('12.345', 'kWh')).toBe(12_345)
    expect(parseEnergyWh('12.3', 'kWh')).toBe(12_300)
    expect(parseEnergyWh('12', 'kWh')).toBe(12_000)
    expect(parseEnergyWh('1e3', 'Wh')).toBeNull()
    expect(parseEnergyWh('12.3456', 'kWh')).toBeNull()
  })

  it('parses ISO steps', () => {
    expect(parseStepMinutes('PT30M')).toBe(30)
    expect(parseStepMinutes('PT1H')).toBe(60)
    expect(parseStepMinutes('PT10M')).toBe(10)
    expect(parseStepMinutes('P1D')).toBeNull()
  })
})

const curve = (points: Array<{ v: string | null; d: string; p?: string }>) =>
  consoLoadCurveResponseSchema.parse({
    grandeur: [{ grandeurMetier: 'CONS', grandeurPhysique: 'PA', unite: 'W', points }],
  })

describe('normalizeLoadCurve', () => {
  it('treats timestamps as interval ends in Paris time', () => {
    const result = Either.getOrThrow(
      normalizeLoadCurve(curve([{ v: '4078', d: '2026-09-29 00:30:00', p: 'PT30M' }]), {
        start: '2026-09-29',
        end: '2026-10-01',
      })
    )
    expect(result.intervals).toEqual([
      {
        day: '2026-09-29',
        startUtc: '2026-09-28T22:00:00.000Z',
        endUtc: '2026-09-28T22:30:00.000Z',
        intervalMinutes: 30,
        averagePowerW: 4078,
      },
    ])
  })

  it('produces 50 distinct intervals on the 25 hour autumn day', () => {
    const times: string[] = []
    // Local wall clock as Enedis lists interval ends: 02:00 and 02:30 appear twice
    // (03:00 CEST becomes 02:00 CET).
    for (let end = 30; end <= 24 * 60; end += 30) {
      const label = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`
      times.push(label)
      if (label === '02:30') times.push('02:00', '02:30')
    }
    const points = times.map(label => ({
      v: '1000',
      d: label === '24:00' ? '2026-10-26 00:00:00' : `2026-10-25 ${label}:00`,
      p: 'PT30M',
    }))
    const result = Either.getOrThrow(
      normalizeLoadCurve(curve(points), { start: '2026-10-25', end: '2026-10-26' })
    )
    expect(result.intervals).toHaveLength(50)
    expect(new Set(result.intervals.map(i => i.startUtc)).size).toBe(50)
    expect(result.intervals.every(i => i.day === '2026-10-25')).toBe(true)
    expect(result.anomalies).toEqual([])
  })

  it('produces 46 intervals on the 23 hour spring day and drops a skipped-hour timestamp', () => {
    const points: Array<{ v: string; d: string; p: string }> = []
    for (let end = 30; end <= 24 * 60; end += 30) {
      const label = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`
      // 02:00 local does not exist (02:00 CET jumps to 03:00 CEST); 02:30 is kept as a bogus point.
      if (label === '02:00') continue
      points.push({
        v: '1000',
        d: label === '24:00' ? '2026-03-30 00:00:00' : `2026-03-29 ${label}:00`,
        p: 'PT30M',
      })
    }
    const result = Either.getOrThrow(
      normalizeLoadCurve(curve(points), { start: '2026-03-29', end: '2026-03-30' })
    )
    expect(result.anomalies).toContain('nonexistent_local_time')
    expect(result.intervals).toHaveLength(46)
  })

  it('fails on a unit change', () => {
    const body = consoLoadCurveResponseSchema.parse({
      grandeur: [{ grandeurMetier: 'CONS', unite: 'kW', points: [] }],
    })
    const result = normalizeLoadCurve(body, { start: '2026-09-29', end: '2026-09-30' })
    expect(Either.isLeft(result) && result.left._tag).toBe('SchemaChanged')
  })

  it('deduplicates repeated intervals', () => {
    const result = Either.getOrThrow(
      normalizeLoadCurve(
        curve([
          { v: '100', d: '2026-09-29 12:00:00', p: 'PT30M' },
          { v: '200', d: '2026-09-29 12:00:00', p: 'PT30M' },
        ]),
        { start: '2026-09-29', end: '2026-09-30' }
      )
    )
    // The second identical local timestamp resolves to the same instant outside DST.
    expect(result.intervals).toHaveLength(1)
    expect(result.anomalies).toEqual(['duplicate_interval'])
  })
})
