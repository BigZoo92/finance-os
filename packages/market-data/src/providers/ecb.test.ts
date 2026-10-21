import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { MarketDataError } from '../errors'
import { combineKeys, ECB_SERIES, ecbDataUrl, parseEcbCsv, parseEcbFx, parseEcbSeries } from './ecb'

// Real ECB Data Portal payloads recorded on 2026-10-21 (csvdata, dataonly).
const fixture = (name: string) =>
  readFileSync(new URL(`../__fixtures__/${name}`, import.meta.url), 'utf8')
const RECORDED = '2026-10-21T20:14:00.000Z'
const seriesById = (id: string) => ECB_SERIES.filter(series => series.seriesId === id)

describe('EXR reference rates', () => {
  const fx = parseEcbFx(fixture('ecb-exr-2026-03-easter.csv'), RECORDED)

  test('quote per base: USD per EUR', () => {
    const usd = fx.find(row => row.quote === 'USD' && row.date === '2026-03-27')
    expect(usd).toMatchObject({ base: 'EUR', quote: 'USD', source: 'ecb', recordedAt: RECORDED })
    expect(usd?.rate).toBeGreaterThan(1)
  })

  test('available at 16:00 Frankfurt time on the date, across the DST switch', () => {
    const at = (date: string) =>
      fx.find(row => row.quote === 'JPY' && row.date === date)?.availableAt
    expect(at('2026-03-27')).toBe('2026-03-27T15:00:00.000Z')
    expect(at('2026-03-30')).toBe('2026-03-30T14:00:00.000Z')
  })

  test('no rate on Good Friday and Easter Monday', () => {
    const dates = new Set(fx.map(row => row.date))
    expect(dates.has('2026-04-03')).toBe(false)
    expect(dates.has('2026-04-06')).toBe(false)
    expect(dates.has('2026-04-07')).toBe(true)
  })
})

describe('€STR', () => {
  const estr = parseEcbSeries(
    fixture('ecb-estr-2026-03-easter.csv'),
    seriesById('ecb:ESTR'),
    RECORDED
  )

  test('dated by trade day, final at 09:00 on the next TARGET business day', () => {
    const at = (period: string) => estr.find(row => row.period === period)?.availableAt
    expect(at('2026-03-26')).toBe('2026-03-27T08:00:00.000Z')
    // Friday → Monday, after the switch to CEST.
    expect(at('2026-03-27')).toBe('2026-03-30T07:00:00.000Z')
    // Maundy Thursday → Tuesday after Easter Monday.
    expect(at('2026-04-02')).toBe('2026-04-07T07:00:00.000Z')
  })

  test('is assumed-lag, in percent', () => {
    expect(estr[0]).toMatchObject({
      seriesId: 'ecb:ESTR',
      vintageQuality: 'assumed_lag',
      source: 'ecb',
    })
    expect(estr.every(row => row.value > 0 && row.value < 10)).toBe(true)
  })
})

describe('AAA yield curve', () => {
  const curve = parseEcbSeries(
    fixture('ecb-yc-2025-10-dst.csv'),
    ECB_SERIES.filter(series => series.flow === 'YC'),
    RECORDED
  )

  test('maps each tenor key to its series', () => {
    expect(new Set(curve.map(row => row.seriesId))).toEqual(
      new Set(['ecb:YC_AAA_SPOT_1Y', 'ecb:YC_AAA_SPOT_10Y'])
    )
  })

  test('available at 12:00 Frankfurt on the next TARGET business day, DST included', () => {
    const at = (period: string) =>
      curve.find(row => row.seriesId === 'ecb:YC_AAA_SPOT_10Y' && row.period === period)
        ?.availableAt
    expect(at('2025-10-23')).toBe('2025-10-24T10:00:00.000Z')
    expect(at('2025-10-24')).toBe('2025-10-27T11:00:00.000Z')
  })
})

describe('HICP', () => {
  const hicp = parseEcbSeries(
    fixture('ecb-hicp-2025-10.csv'),
    seriesById('ecb:HICP_EA_ANR'),
    RECORDED
  )

  test('monthly period on the first day, assumed public at the end of M+1', () => {
    const december = hicp.find(row => row.period === '2025-12-01')
    expect(december).toMatchObject({ value: 2, vintageQuality: 'assumed_lag' })
    expect(december?.availableAt).toBe('2026-01-31T23:00:00.000Z')
    expect(hicp.find(row => row.period === '2026-03-01')?.availableAt).toBe(
      '2026-04-30T22:00:00.000Z'
    )
  })
})

describe('parsing guards', () => {
  test('HTML or missing columns are INVALID_PAYLOAD', () => {
    expect(() => parseEcbCsv('<!doctype html><html></html>')).toThrow(MarketDataError)
    expect(() => parseEcbCsv('A,B\n1,2')).toThrow('OBS_VALUE')
  })

  test('empty and NaN observations are skipped', () => {
    const rows = parseEcbCsv(
      'KEY,TIME_PERIOD,OBS_VALUE\nX,1991-01,\nX,1991-02,NaN\nX,1991-03,2.5\n'
    )
    expect(rows).toEqual([{ key: 'X', period: '1991-03', value: 2.5 }])
  })

  test('a series the request did not name is rejected', () => {
    expect(() =>
      parseEcbSeries(fixture('ecb-hicp-2025-10.csv'), seriesById('ecb:ESTR'), RECORDED)
    ).toThrow('unrequested')
  })
})

describe('URLs', () => {
  test('keys of one flow are OR-ed on the varying dimension', () => {
    expect(
      combineKeys(['B.U2.EUR.4F.G_N_A.SV_C_YM.SR_1Y', 'B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y'])
    ).toBe('B.U2.EUR.4F.G_N_A.SV_C_YM.SR_1Y+SR_10Y')
    expect(() => combineKeys(['A.B', 'C.D'])).toThrow()
  })

  test('only SDMX characters reach the path', () => {
    expect(ecbDataUrl('EXR', 'D.USD.EUR.SP00.A', '2026-01-01')).toBe(
      'https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?format=csvdata&detail=dataonly&startPeriod=2026-01-01'
    )
    expect(() => ecbDataUrl('EXR', '../x?y')).toThrow(MarketDataError)
  })
})
