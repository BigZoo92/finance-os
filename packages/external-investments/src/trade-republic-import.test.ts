import { describe, expect, it } from 'bun:test'
import {
  isValidIsin,
  parseTradeRepublicCsv,
  summarizeTradeRepublicImport,
  TRADE_REPUBLIC_CANONICAL_COLUMNS,
} from './trade-republic-import'

const NOW = () => new Date('2026-10-10T12:00:00.000Z')
const HEADER = TRADE_REPUBLIC_CANONICAL_COLUMNS.join(',')

const canonical = (...lines: string[]) => [HEADER, ...lines].join('\n')

const VALID_FILE = canonical(
  '2025-01-06,DEPOSIT,,Virement,,,1000,,,EUR,PEA',
  '2025-01-07,BUY,LU1681043599,"Amundi MSCI World, UCITS ETF",2,450.5,-902,1,,EUR,PEA',
  '2025-03-04T09:15:00+01:00,BUY,IE00B4L5Y983,iShares Core MSCI World,1.234567,98.7654,-122.93,1,,EUR,CTO',
  '2025-06-10,DIVIDEND,FR0000120271,TotalEnergies,10,0.79,6.95,,0.95,EUR,CTO',
  '2025-06-30,INTEREST,,Intérêts,,,2.5,,0.75,EUR,CTO',
  '2025-07-01,FEE,,Frais,,,-1,,,EUR,CTO',
  '2025-07-02,TAX,,Remboursement,,,0.3,,,EUR,CTO',
  '2025-08-01,SELL,LU1681043599,Amundi MSCI World,1,470,469,1,,EUR,PEA',
  '2025-09-01,WITHDRAWAL,,Retrait,,,-200,,,EUR,CTO'
)

describe('isValidIsin', () => {
  it('checks the ISO 6166 check digit', () => {
    for (const isin of ['US0378331005', 'IE00B4L5Y983', 'FR0000120271', 'LU1681043599']) {
      expect(isValidIsin(isin)).toBe(true)
    }
    expect(isValidIsin('US0378331006')).toBe(false)
    expect(isValidIsin('us0378331005')).toBe(false)
    expect(isValidIsin('US037833100')).toBe(false)
  })
})

describe('parseTradeRepublicCsv canonical format', () => {
  it('parses and normalizes a valid file', () => {
    const result = parseTradeRepublicCsv(VALID_FILE, { now: NOW })

    expect(result.errors).toEqual([])
    expect(result.format).toBe('canonical')
    expect(result.delimiter).toBe(',')
    expect(result.recordCount).toBe(9)
    expect(result.rows.map(row => row.type)).toEqual([
      'DEPOSIT',
      'BUY',
      'BUY',
      'DIVIDEND',
      'INTEREST',
      'FEE',
      'TAX',
      'SELL',
      'WITHDRAWAL',
    ])
    expect(result.rows[1]).toMatchObject({
      line: 3,
      source: 'canonical',
      account: 'PEA',
      occurredAt: '2025-01-07',
      isin: 'LU1681043599',
      name: 'Amundi MSCI World, UCITS ETF',
      quantity: '2',
      unitPrice: '450.5',
      amount: '-902',
      fees: '1',
      taxes: '0',
      currency: 'EUR',
    })
    expect(result.rows[2]?.occurredAt).toBe('2025-03-04T08:15:00.000Z')
    expect(result.rows.every(row => /^tr:[0-9a-f]{64}$/.test(row.idempotencyKey))).toBe(true)
    expect(new Set(result.rows.map(row => row.idempotencyKey)).size).toBe(9)
  })

  it('computes deterministic keys from the economic content only', () => {
    const first = parseTradeRepublicCsv(VALID_FILE, { now: NOW })
    const again = parseTradeRepublicCsv(`﻿${VALID_FILE.replaceAll('\n', '\r\n')}\n`, {
      now: NOW,
    })
    const renamed = parseTradeRepublicCsv(VALID_FILE.replace('Virement', 'Virement SEPA'), {
      now: NOW,
    })
    const changed = parseTradeRepublicCsv(
      VALID_FILE.replace(',1000,,,EUR,PEA', ',1000.01,,,EUR,PEA'),
      { now: NOW }
    )

    expect(again.rows.map(row => row.idempotencyKey)).toEqual(
      first.rows.map(row => row.idempotencyKey)
    )
    expect(renamed.rows[0]?.idempotencyKey).toBe(first.rows[0]?.idempotencyKey ?? '')
    expect(changed.rows[0]?.idempotencyKey).not.toBe(first.rows[0]?.idempotencyKey)
    expect(changed.rows[1]?.idempotencyKey).toBe(first.rows[1]?.idempotencyKey ?? '')
  })

  it('keeps identical rows as distinct occurrences with stable keys', () => {
    const row = '2025-01-06,DEPOSIT,,Virement,,,100,,,EUR,CTO'
    const single = parseTradeRepublicCsv(canonical(row), { now: NOW })
    const doubled = parseTradeRepublicCsv(canonical(row, row), { now: NOW })

    expect(doubled.rows).toHaveLength(2)
    expect(doubled.duplicateCount).toBe(1)
    expect(doubled.rows[0]?.idempotencyKey).toBe(single.rows[0]?.idempotencyKey ?? '')
    expect(doubled.rows[1]?.idempotencyKey).not.toBe(doubled.rows[0]?.idempotencyKey)
  })

  it('accepts a semicolon-delimited canonical file', () => {
    const result = parseTradeRepublicCsv(
      [HEADER.replaceAll(',', ';'), '2025-01-06;DEPOSIT;;Virement;;;1000;;;EUR;PEA'].join('\n'),
      { now: NOW }
    )

    expect(result.delimiter).toBe(';')
    expect(result.rows).toHaveLength(1)
  })

  it('reports strict per-row errors and still returns the valid rows', () => {
    const result = parseTradeRepublicCsv(
      canonical(
        '2025-02-30,DEPOSIT,,x,,,100,,,EUR,PEA',
        '2027-01-01,DEPOSIT,,x,,,100,,,EUR,PEA',
        '2025-01-07,BUY,US0378331006,Apple,1,100,-100,,,USD,CTO',
        '2025-01-07,BUY,US0378331005,Apple,1,100,100,,,USD,CTO',
        '2025-01-07,BUY,US0378331005,Apple,,100,-100,,,USD,CTO',
        '2025-01-07,SWAP,US0378331005,Apple,1,100,-100,,,USD,CTO',
        '2025-01-07,BUY,US0378331005,Apple,1,100,-100,,,USD,PEA',
        '2025-01-07,DEPOSIT,,x,,,100,,,EURO,CTO',
        '2025-01-07,BUY,US0378331005,Apple,1,100,-150,,,USD,CTO',
        '2025-01-07,DEPOSIT,,x,,,"1,5",,,EUR,CTO',
        '2025-01-07,DEPOSIT,,x,,,100,,,EUR',
        '2025-01-07,DEPOSIT,,x,,,100,,,EUR,PER',
        '2025-01-07,DEPOSIT,US0378331005,x,,,100,,,EUR,CTO',
        '2025-01-07,FEE,,x,,,-1,0.5,,EUR,CTO',
        '2025-01-07,BUY,US0378331005,Apple,1,100,-99,-1,,USD,CTO',
        '2025-01-07,DEPOSIT,,x,,,100.12345678901,,,EUR,CTO',
        '2025-01-07,DEPOSIT,,x,,,0,,,EUR,CTO',
        '2025-01-07,DIVIDEND,US0378331005,Apple,,0.24,0.24,,,USD,CTO',
        '2025-01-08,DEPOSIT,,ok,,,100,,,EUR,CTO'
      ),
      { now: NOW }
    )

    expect(result.errors.map(error => [error.line, error.field, error.code])).toEqual([
      [2, 'date', 'INVALID_DATE'],
      [3, 'date', 'DATE_OUT_OF_RANGE'],
      [4, 'isin', 'INVALID_ISIN'],
      [5, 'amount', 'INVALID_SIGN'],
      [6, 'quantity', 'MISSING_VALUE'],
      [7, 'type', 'INVALID_TYPE'],
      [8, 'currency', 'INVALID_CURRENCY'],
      [9, 'currency', 'INVALID_CURRENCY'],
      [10, 'amount', 'AMOUNT_MISMATCH'],
      [11, 'amount', 'INVALID_NUMBER'],
      [12, null, 'COLUMN_COUNT'],
      [13, 'account', 'INVALID_ACCOUNT'],
      [14, 'isin', 'VALUE_NOT_ALLOWED'],
      [15, 'fees', 'VALUE_NOT_ALLOWED'],
      [16, 'fees', 'INVALID_SIGN'],
      [17, 'amount', 'INVALID_NUMBER'],
      [18, 'amount', 'INVALID_SIGN'],
      [19, 'quantity', 'MISSING_VALUE'],
    ])
    expect(result.errors.find(error => error.line === 8)?.message).toBe('A PEA is always in EUR.')
    expect(result.errors.find(error => error.line === 11)?.message).toContain('decimal separator')
    expect(result.errors.find(error => error.line === 10)?.message).toContain('= -100')
    expect(result.rows.map(row => row.line)).toEqual([20])
    expect(result.recordCount).toBe(19)
  })

  it('reports CSV structure problems with accurate line numbers', () => {
    const multiline = parseTradeRepublicCsv(
      canonical(
        '2025-01-07,DEPOSIT,,"Line one\nline two",,,100,,,EUR,CTO',
        '2025-01-08,DEPOSIT,,ok,,,1,,,EUR,CTO'
      ),
      { now: NOW }
    )
    expect(multiline.errors).toEqual([
      expect.objectContaining({ line: 2, field: 'name', code: 'INVALID_TEXT' }),
    ])
    expect(multiline.rows.map(row => row.line)).toEqual([4])

    const strayQuote = parseTradeRepublicCsv(
      canonical('2025-01-08,DEPOSIT,,ok,,,1,,,EUR,CTO', '2025-01-07,DEPOSIT,,ab"c,,,100,,,EUR,CTO'),
      { now: NOW }
    )
    expect(strayQuote.rows).toHaveLength(1)
    expect(strayQuote.errors).toEqual([expect.objectContaining({ line: 3, code: 'MALFORMED_CSV' })])

    const unterminated = parseTradeRepublicCsv(
      canonical('2025-01-07,DEPOSIT,,"open,,,100,,,EUR,CTO'),
      {
        now: NOW,
      }
    )
    expect(unterminated.errors).toEqual([
      { line: 2, field: null, code: 'MALFORMED_CSV', message: 'Unterminated quoted field.' },
    ])
  })

  it('rejects unknown headers and empty files', () => {
    expect(parseTradeRepublicCsv('', { now: NOW }).errors[0]?.code).toBe('EMPTY_FILE')
    const unknown = parseTradeRepublicCsv(HEADER.toUpperCase(), { now: NOW })
    expect(unknown.format).toBeNull()
    expect(unknown.errors[0]?.code).toBe('HEADER_UNRECOGNIZED')
    expect(parseTradeRepublicCsv(VALID_FILE, { format: 'pytr', now: NOW }).errors[0]?.code).toBe(
      'HEADER_UNRECOGNIZED'
    )
  })

  it('summarizes valid rows per type and net cash per account and currency', () => {
    const summary = summarizeTradeRepublicImport(parseTradeRepublicCsv(VALID_FILE, { now: NOW }))

    expect(summary).toEqual({
      validRows: 9,
      rowsWithErrors: 0,
      firstDate: '2025-01-06',
      lastDate: '2025-09-01',
      byType: {
        DEPOSIT: 1,
        BUY: 2,
        DIVIDEND: 1,
        INTEREST: 1,
        FEE: 1,
        TAX: 1,
        SELL: 1,
        WITHDRAWAL: 1,
      },
      netCash: [
        { account: 'CTO', currency: 'EUR', rows: 6, amount: '-314.18' },
        { account: 'PEA', currency: 'EUR', rows: 3, amount: '567' },
      ],
    })
  })
})

describe('parseTradeRepublicCsv pytr exports', () => {
  // Layout of `pytr export_transactions` (pytr/transactions.py): Python's csv
  // module with ";" and CRLF, raw floats, naive ISO date-times.
  const PYTR_EN = [
    'Date;Type;Value;Note;ISIN;Shares;Fees;Taxes;ISIN2;Shares2',
    '2025-01-06T10:00:00;Deposit;1000.0;Einzahlung;;;;;;',
    '2025-01-07T09:30:12;Buy;-902.0;Amundi MSCI World;LU1681043599;2.0;-1.0;;;',
    '2025-02-03T08:00:00;Dividend;6.95;TotalEnergies;FR0000120271;10.0;;0.95;;',
    '2025-03-01T12:00:00;Removal;-25.5;Card Payment - Boulangerie;;;;;;',
    '2025-03-02T12:00:00;Tax Refund;0.3;Tax correction;;;;;;',
    '2025-04-01T07:00:00;Split;;Split;IE00B4L5Y983;;;;;',
    '2025-04-02T07:00:00;Buy;-10.0;Fractional;IE00B4L5Y983;1e-05;;;;',
    '2025-04-03T07:00:00;Buy;-5.0;Two securities;IE00B4L5Y983;1.0;;;US0378331005;2.0',
  ].join('\r\n')

  it('maps the English layout onto canonical rows with the stated account and currency', () => {
    const result = parseTradeRepublicCsv(PYTR_EN, {
      pytr: { account: 'CTO', currency: 'EUR' },
      now: NOW,
    })

    expect(result.format).toBe('pytr')
    expect(result.pytrLanguage).toBe('en')
    expect(
      result.rows.map(row => [row.type, row.amount, row.quantity, row.fees, row.taxes])
    ).toEqual([
      ['DEPOSIT', '1000', null, '0', '0'],
      ['BUY', '-902', '2', '1', '0'],
      ['DIVIDEND', '6.95', '10', '0', '0.95'],
      ['WITHDRAWAL', '-25.5', null, '0', '0'],
      ['TAX', '0.3', null, '0', '0'],
      ['BUY', '-10', '0.00001', '0', '0'],
    ])
    expect(result.rows[1]).toMatchObject({
      source: 'pytr',
      account: 'CTO',
      currency: 'EUR',
      occurredAt: '2025-01-07T09:30:12.000Z',
      unitPrice: null,
      name: 'Amundi MSCI World',
    })
    expect(result.errors.map(error => [error.line, error.field, error.code])).toEqual([
      [7, 'type', 'UNSUPPORTED_TYPE'],
      [9, 'isin2', 'UNSUPPORTED_TYPE'],
    ])
    expect(result.assumptions.join(' ')).toContain('read as UTC')
  })

  it('requires an explicit account and currency, EUR for a PEA', () => {
    expect(parseTradeRepublicCsv(PYTR_EN, { now: NOW }).errors).toEqual([
      expect.objectContaining({ line: 1, code: 'OPTIONS_REQUIRED' }),
    ])
    expect(
      parseTradeRepublicCsv(PYTR_EN, { pytr: { account: 'PEA', currency: 'USD' }, now: NOW })
        .errors[0]?.code
    ).toBe('OPTIONS_REQUIRED')
  })

  it('reads the French catalog and the untranslated keys, and rejects localized decimals', () => {
    const french = parseTradeRepublicCsv(
      [
        'Date;Type;Valeur;Note;ISIN;Parts;Frais;Impôts / Taxes;ISIN2;Parts2',
        '2025-01-06;Dépôt;500.0;Virement;;;;;;',
        '2025-01-07T09:30:12;Achat;-451.5;Amundi;LU1681043599;1.0;-1.0;;;',
        '2025-01-08T09:30:12;Achat;"-1 234,5";Amundi;LU1681043599;1.0;;;;',
      ].join('\r\n'),
      { pytr: { account: 'PEA', currency: 'EUR' }, now: NOW }
    )
    expect(french.pytrLanguage).toBe('fr')
    expect(french.rows.map(row => [row.type, row.occurredAt])).toEqual([
      ['DEPOSIT', '2025-01-06'],
      ['BUY', '2025-01-07T09:30:12.000Z'],
    ])
    expect(french.errors).toEqual([
      expect.objectContaining({ line: 4, field: 'amount', code: 'INVALID_NUMBER' }),
    ])

    const keys = parseTradeRepublicCsv(
      [
        'CSVColumn_Date;CSVColumn_Type;CSVColumn_Value;CSVColumn_Note;CSVColumn_ISIN;CSVColumn_Shares;CSVColumn_Fees;CSVColumn_Taxes;CSVColumn_ISIN2;CSVColumn_Shares2',
        '2025-01-06T10:00:00;REMOVAL;-20.0;ATM;;;;;;',
      ].join('\n'),
      { pytr: { account: 'CTO', currency: 'EUR' }, now: NOW }
    )
    expect(keys.pytrLanguage).toBe('keys')
    expect(keys.rows[0]?.type).toBe('WITHDRAWAL')
  })
})
