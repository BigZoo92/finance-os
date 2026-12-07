import { describe, expect, test } from 'bun:test'
import {
  importManualCsv,
  type ManualBarsDescriptor,
  type ManualDividendsDescriptor,
  ManualImportError,
  planBarMerge,
  planEventMerge,
} from './manual-import'

// Synthetic owner files in the shapes issuers and brokers export (French
// semicolon/comma exports, ISO dates): the import is a format contract.
const bytes = (text: string) => new TextEncoder().encode(text)
const RECORDED = '2026-10-21T20:00:00.000Z'

const navDescriptor: ManualBarsDescriptor = {
  kind: 'bars',
  instrumentId: 'isin:LU1681043599',
  currency: 'EUR',
  calendar: 'XPAR',
  origin: 'Amundi NAV export',
  priceBasis: 'raw',
  availability: 'next_weekday_noon',
  format: { delimiter: ';', decimal: ',', dateFormat: 'DD/MM/YYYY' },
  columns: { date: 'Date', close: 'VL' },
}

const NAV_CSV = '﻿Date;VL;Devise\n27/03/2026;585,37;EUR\n30/03/2026;589,28;EUR\n'

const closeDescriptor: ManualBarsDescriptor = {
  kind: 'bars',
  instrumentId: 'isin:IE00B3RBWM25',
  currency: 'EUR',
  calendar: 'XAMS',
  origin: 'Broker statement',
  priceBasis: 'raw',
  availability: 'session_close',
  format: { delimiter: ',', decimal: '.', dateFormat: 'YYYY-MM-DD' },
  columns: {
    date: 'date',
    open: 'open',
    high: 'high',
    low: 'low',
    close: 'close',
    volume: 'volume',
  },
}

const CLOSES_CSV =
  'date,open,high,low,close,volume\n2026-03-18,129.5,130.1,128.9,129.8,12000\n2026-03-19,129.0,129.4,128.0,128.6,15000\n'

const dividendDescriptor: ManualDividendsDescriptor = {
  kind: 'dividends',
  instrumentId: 'isin:IE00B3RBWM25',
  currency: 'EUR',
  calendar: 'XAMS',
  origin: 'Vanguard distribution history',
  format: { delimiter: ',', decimal: '.', dateFormat: 'YYYY-MM-DD' },
  columns: { exDate: 'Ex-Date', amount: 'Amount', declarationDate: 'Declared' },
}

describe('importManualCsv', () => {
  test('NAV export: semicolons, decimal commas, BOM, D/M/Y dates, published next weekday noon', () => {
    const result = importManualCsv(bytes(NAV_CSV), navDescriptor, {
      recordedAt: RECORDED,
      fileName: 'nav.csv',
    })
    expect(result.bars.map(bar => [bar.session, bar.close, bar.availableAt])).toEqual([
      // Friday NAV → Monday 12:00 Paris (CEST from 29 March).
      ['2026-03-27', 585.37, '2026-03-30T10:00:00.000Z'],
      ['2026-03-30', 589.28, '2026-03-31T10:00:00.000Z'],
    ])
    expect(result.bars[0]).toMatchObject({
      priceBasis: 'raw',
      currency: 'EUR',
      version: 1,
      open: null,
      recordedAt: RECORDED,
    })
    expect(result.provenance).toMatchObject({
      kind: 'bars',
      instrumentId: 'isin:LU1681043599',
      origin: 'Amundi NAV export',
      fileName: 'nav.csv',
      rows: 2,
      firstDate: '2026-03-27',
      lastDate: '2026-03-30',
      recordedAt: RECORDED,
    })
    expect(result.provenance.fileSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(result.bars[0]?.source).toBe(result.provenance.source)
    expect(result.provenance.source).toBe(`manual_csv:${result.provenance.importId.slice(0, 16)}`)
  })

  test('exchange closes: OHLCV, public at the close + 20 min', () => {
    const { bars } = importManualCsv(bytes(CLOSES_CSV), closeDescriptor, { recordedAt: RECORDED })
    expect(bars[1]).toMatchObject({
      session: '2026-03-19',
      open: 129,
      high: 129.4,
      low: 128,
      close: 128.6,
      volume: 15000,
      availableAt: '2026-03-19T16:50:00.000Z',
    })
  })

  test('dividends: public the day after declaration, capped at the ex-date', () => {
    const csv = 'Ex-Date,Amount,Declared\n2026-03-19,0.39747,2026-03-12\n2026-06-18,0.788333,\n'
    const { events } = importManualCsv(bytes(csv), dividendDescriptor, { recordedAt: RECORDED })
    expect(
      events.map(event => [
        event.exDate,
        event.kind === 'DIVIDEND' ? event.amount : null,
        event.availableAt,
      ])
    ).toEqual([
      ['2026-03-19', 0.39747, '2026-03-12T23:00:00.000Z'],
      ['2026-06-18', 0.788333, '2026-06-17T22:00:00.000Z'],
    ])
  })

  test('idempotent: same bytes and descriptor give the same records and import id', () => {
    const first = importManualCsv(bytes(NAV_CSV), navDescriptor, { recordedAt: RECORDED })
    const second = importManualCsv(
      bytes(NAV_CSV),
      { ...navDescriptor, columns: { close: 'VL', date: 'Date' } },
      { recordedAt: RECORDED }
    )
    expect(second).toEqual(first)
    const other = importManualCsv(
      bytes(NAV_CSV),
      { ...navDescriptor, origin: 'Another origin' },
      { recordedAt: RECORDED }
    )
    expect(other.provenance.importId).not.toBe(first.provenance.importId)
  })

  test('strict: the whole file is rejected with row numbers', () => {
    const csv =
      'date,open,high,low,close,volume\n2026-03-18,129.5,130.1,128.9,129.8,12000\n2026-03-18,1,1,1,1,1\n2026-03-20,"1,234.5",,,,\n2026-13-01,1,1,1,1,1\n2026-03-23,10,9,8,9.5,1\n2026-03-24,1,2\n'
    try {
      importManualCsv(bytes(csv), closeDescriptor, { recordedAt: RECORDED })
      throw new Error('expected a rejection')
    } catch (error) {
      expect(error).toBeInstanceOf(ManualImportError)
      const issues = (error as ManualImportError).issues
      expect(issues).toContain('row 3: duplicate date 2026-03-18')
      expect(issues).toContain('row 4: open is not a number with "." decimals')
      expect(issues).toContain('row 4: close must be positive')
      expect(issues).toContain('row 5: date not in YYYY-MM-DD')
      expect(issues).toContain('row 6: high below open, close or low')
      expect(issues).toContain('row 7: 3 fields, header has 6')
    }
  })

  test('strict: header, encoding, HTML, future sessions and descriptor', () => {
    const run =
      (text: string | Uint8Array, descriptor: ManualBarsDescriptor = closeDescriptor) =>
      () =>
        importManualCsv(typeof text === 'string' ? bytes(text) : text, descriptor, {
          recordedAt: RECORDED,
        })
    expect(run('date,close\n2026-03-18,1\n')).toThrow('column "open" (open) found 0 times')
    expect(run('date,date,open,high,low,close,volume\n')).toThrow('found 2 times')
    expect(run(new Uint8Array([0xff, 0xfe, 0x00]))).toThrow('not valid UTF-8')
    expect(run('<!doctype html><html></html>')).toThrow('HTML page')
    expect(run('date,open,high,low,close,volume\n2026-10-22,1,1,1,1,1\n')).toThrow('not yet public')
    expect(
      run('date,open,high,low,close,volume\n2026-03-18,1,1,1,1,1\n', {
        ...closeDescriptor,
        currency: 'euro',
      })
    ).toThrow('ISO 4217')
    expect(run('date,open,high,low,close,volume\n')).toThrow('no data row')
  })

  test('first_seen: nothing is known before the import', () => {
    const { bars } = importManualCsv(
      bytes(CLOSES_CSV),
      { ...closeDescriptor, availability: 'first_seen' },
      { recordedAt: RECORDED }
    )
    expect(bars.every(bar => bar.availableAt === RECORDED)).toBe(true)
  })
})

describe('merge plans', () => {
  const imported = importManualCsv(bytes(CLOSES_CSV), closeDescriptor, { recordedAt: RECORDED })

  test('a re-import changes nothing', () => {
    const plan = planBarMerge(imported.bars, imported.bars)
    expect(plan).toEqual({ add: [], unchanged: 2, corrections: [], conflicts: [] })
  })

  test('a corrected manual value becomes the next version; new sessions are added', () => {
    const corrected = importManualCsv(
      bytes(
        'date,open,high,low,close,volume\n2026-03-19,129.0,129.4,128.0,128.7,15000\n2026-03-20,128.7,129.0,128.1,128.9,9000\n'
      ),
      closeDescriptor,
      { recordedAt: '2026-10-22T08:00:00.000Z' }
    )
    const plan = planBarMerge(imported.bars, corrected.bars)
    expect(plan.add.map(bar => bar.session)).toEqual(['2026-03-20'])
    expect(plan.corrections.map(bar => [bar.session, bar.close, bar.version])).toEqual([
      ['2026-03-19', 128.7, 2],
    ])
    expect(plan.conflicts).toEqual([])
  })

  test('a provider bar is never overwritten by a manual value', () => {
    const provider = imported.bars.map(bar => ({ ...bar, source: 'eodhd', close: bar.close + 1 }))
    const plan = planBarMerge(provider, imported.bars)
    expect(plan.conflicts).toEqual([
      { session: '2026-03-18', existingSource: 'eodhd' },
      { session: '2026-03-19', existingSource: 'eodhd' },
    ])
    expect(plan.add).toEqual([])
  })

  test('events: same amount unchanged, different amount a conflict', () => {
    const { events } = importManualCsv(
      bytes('Ex-Date,Amount,Declared\n2026-03-19,0.39747,\n'),
      dividendDescriptor,
      { recordedAt: RECORDED }
    )
    expect(planEventMerge(events, events)).toEqual({ add: [], unchanged: 1, conflicts: [] })
    const changed = events.map(event => ({ ...event, amount: 0.4 }))
    expect(planEventMerge(events, changed).conflicts).toHaveLength(1)
    expect(planEventMerge([], events).add).toHaveLength(1)
  })
})
