import { describe, expect, it } from 'bun:test'
import type { PowensInvestment } from '@finance-os/powens'
import { deriveAccountBalance, deriveAccountMetadata } from '../raw-import'
import { mapPowensSync, type PowensLedgerAccountRow } from './powens'
import { isValidIsin, type PowensInvestmentsFetch } from './powens-investments'

const SYNCED_AT = new Date('2026-03-02T07:00:00.000Z')
const FETCHED_AT = new Date('2026-03-02T07:00:09.000Z')

const accountRow = (payload: Record<string, unknown>): PowensLedgerAccountRow => ({
  powensAccountId: String(payload.id),
  powensConnectionId: 'conn-1',
  name: String(payload.name),
  currency: 'EUR',
  type: typeof payload.type === 'string' ? payload.type : null,
  enabled: true,
  balance: deriveAccountBalance(payload),
  metadata: deriveAccountMetadata(payload),
  updatedAt: SYNCED_AT,
})

const read = (investments: PowensInvestment[]): PowensInvestmentsFetch => ({
  ok: true,
  fetchedAt: FETCHED_AT,
  investments,
})

// Powens `/accounts/{id}/investments` fixtures (documented field names).
const PEA = accountRow({ id: 21, name: 'PEA', type: 'pea', balance: 5230.5 })
const PEA_WORLD_ETF: PowensInvestment = {
  id: 301,
  id_account: 21,
  label: 'AMUNDI MSCI WORLD SWAP UCITS ETF EUR ACC',
  code: 'LU1681043599',
  code_type: 'ISIN',
  quantity: 9,
  unitprice: 480.12,
  unitvalue: 552.3,
  valuation: 4970.7,
  diff: 650.62,
  vdate: '2026-02-27',
  original_currency: { id: 'EUR' },
}
const LIFE_INSURANCE = accountRow({
  id: 22,
  name: 'Contrat assurance vie',
  type: 'lifeinsurance',
  balance: 18200,
})
const EURO_FUND: PowensInvestment = {
  id: 401,
  label: 'Fonds en euros',
  code: null,
  quantity: 12000,
  unitvalue: 1,
  valuation: 12000,
  vdate: '2026-03-02',
}
const UNIT_LINKED: PowensInvestment = {
  id: 402,
  label: 'Actions Monde ISR',
  code: null,
  quantity: 48.5,
  unitvalue: 127.84,
  valuation: 6200.24,
  vdate: '2026-02-27',
}
const CTO = accountRow({ id: 23, name: 'Compte titres', type: 'market', balance: 310 })

describe('isValidIsin', () => {
  it.each([
    ['LU1681043599', true],
    ['FR0000120271', true],
    ['US0378331005', true],
    ['LU1681043598', false],
    ['XX-liquidity', false],
    ['1681043599', false],
  ])('%s -> %p', (value, valid) => {
    expect(isValidIsin(value)).toBe(valid)
  })
})

describe('mapPowensSync investment accounts', () => {
  it('maps a PEA ETF line with its statement price and the uninvested remainder as cash', () => {
    const batch = mapPowensSync({
      institution: 'Banque Exemple',
      accounts: [PEA],
      transactions: [],
      investments: new Map([['21', read([PEA_WORLD_ETF])]]),
    })

    const etf = {
      kind: 'etf',
      name: 'AMUNDI MSCI WORLD SWAP UCITS ETF EUR ACC',
      currency: 'EUR',
      source: 'powens',
      isin: 'LU1681043599',
    } as const
    expect(batch.accounts[0]).toMatchObject({ id: 'powens:21', wrapper: 'PEA' })
    expect(batch.snapshots).toEqual([
      {
        accountId: 'powens:21',
        observedAt: SYNCED_AT,
        availableAt: FETCHED_AT,
        isComplete: true,
        includesCash: true,
        lines: [
          {
            instrument: etf,
            quantity: '9',
            marketValue: '4970.7',
            marketValueCurrency: 'EUR',
            unitPrice: '552.3',
            unitPriceCurrency: 'EUR',
          },
          {
            instrument: { kind: 'cash', name: 'EUR cash', currency: 'EUR', source: 'powens' },
            quantity: '259.8',
            marketValue: '259.8',
            marketValueCurrency: 'EUR',
          },
        ],
      },
    ])
    expect(batch.prices).toEqual([
      {
        instrument: etf,
        priceType: 'STATEMENT',
        priceAt: new Date('2026-02-27T23:59:59.999Z'),
        value: '552.3',
        currency: 'EUR',
        availableAt: FETCHED_AT,
      },
    ])
    expect(batch.skipped).toEqual({})
  })

  it('maps a life insurance euro fund and a unit-linked fund without ISIN', () => {
    const batch = mapPowensSync({
      institution: null,
      accounts: [LIFE_INSURANCE],
      transactions: [],
      investments: new Map([['22', read([EURO_FUND, UNIT_LINKED])]]),
    })

    const [snapshot] = batch.snapshots
    expect(batch.accounts[0]).toMatchObject({ wrapper: 'ASSURANCE_VIE' })
    expect(snapshot?.isComplete).toBe(true)
    expect(snapshot?.lines).toEqual([
      {
        instrument: {
          kind: 'euro_fund',
          name: 'Fonds en euros',
          currency: 'EUR',
          source: 'powens',
          fallbackKey: 'investment:22:401',
        },
        quantity: '12000',
        marketValue: '12000',
        marketValueCurrency: 'EUR',
        unitPrice: '1',
        unitPriceCurrency: 'EUR',
      },
      {
        instrument: {
          kind: 'other',
          name: 'Actions Monde ISR',
          currency: 'EUR',
          source: 'powens',
          fallbackKey: 'investment:22:402',
        },
        quantity: '48.5',
        marketValue: '6200.24',
        marketValueCurrency: 'EUR',
        unitPrice: '127.84',
        unitPriceCurrency: 'EUR',
      },
    ])
    // 18200 - 12000 - 6200.24 is below one unit: no cash line.
    expect(snapshot?.lines.some(line => line.instrument.kind === 'cash')).toBe(false)
    expect(batch.prices.map(price => price.priceAt)).toEqual([
      // A value date of the fetch day is capped at the fetch time.
      FETCHED_AT,
      new Date('2026-02-27T23:59:59.999Z'),
    ])
  })

  it('keeps life insurance lines reported with quantity 0 and a valuation, counted in currency units', () => {
    // Powens often sends contract lines with quantity 0 and a real valuation: before, the writer
    // dropped them and the contract became a complete but empty snapshot (worth 0 to the engine).
    const batch = mapPowensSync({
      institution: null,
      accounts: [LIFE_INSURANCE],
      transactions: [],
      investments: new Map([
        [
          '22',
          read([
            { ...EURO_FUND, quantity: 0 },
            { ...UNIT_LINKED, quantity: 0 },
          ]),
        ],
      ]),
    })

    const [snapshot] = batch.snapshots
    expect(snapshot?.isComplete).toBe(true)
    expect(snapshot?.lines.map(line => [line.quantity, line.marketValue, line.unitPrice])).toEqual([
      ['12000', '12000', undefined],
      ['6200.24', '6200.24', undefined],
    ])
    expect(snapshot?.lines.every(line => line.quantity !== '0')).toBe(true)
    // The provider unit value is not the price of currency units: no statement price.
    expect(batch.prices).toEqual([])
    expect(batch.skipped.powensInvestmentWithoutQuantity).toBe(2)
  })

  it('recognizes an unnamed uncoded euro fund by its unit value of 1', () => {
    const batch = mapPowensSync({
      institution: null,
      accounts: [LIFE_INSURANCE],
      transactions: [],
      investments: new Map([['22', read([{ ...EURO_FUND, label: 'Support GMO' }, UNIT_LINKED])]]),
    })
    expect(batch.snapshots[0]?.lines.map(line => line.instrument.kind)).toEqual([
      'euro_fund',
      'other',
    ])
  })

  it('records an empty CTO with a balance as one opaque line, never as cash', () => {
    const batch = mapPowensSync({
      institution: null,
      accounts: [CTO],
      transactions: [],
      investments: new Map([['23', read([])]]),
    })
    expect(batch.snapshots).toEqual([
      {
        accountId: 'powens:23',
        observedAt: SYNCED_AT,
        availableAt: FETCHED_AT,
        isComplete: true,
        includesCash: true,
        lines: [
          {
            instrument: {
              kind: 'other',
              name: 'Compte titres (positions non détaillées)',
              currency: 'EUR',
              source: 'powens',
              fallbackKey: 'opaque:23',
            },
            quantity: '310',
            marketValue: '310',
            marketValueCurrency: 'EUR',
          },
        ],
      },
    ])
    expect(batch.prices).toEqual([])
    expect(batch.skipped).toEqual({ powensInvestmentsEmpty: 1 })
  })

  it('keeps an empty CTO with a zero balance as an empty snapshot', () => {
    const batch = mapPowensSync({
      institution: null,
      accounts: [{ ...CTO, balance: '0' }],
      transactions: [],
      investments: new Map([['23', read([])]]),
    })
    expect(batch.snapshots[0]?.lines).toEqual([])
    expect(batch.skipped).toEqual({})
  })

  it('records an opaque line when the investments read failed or never ran', () => {
    const batch = mapPowensSync({
      institution: null,
      accounts: [PEA, LIFE_INSURANCE],
      transactions: [],
      investments: new Map([
        ['21', { ok: false, fetchedAt: FETCHED_AT, reason: 'http_error' } as const],
      ]),
    })
    expect(
      batch.snapshots.map(snapshot =>
        snapshot.lines.map(line => [line.instrument.kind, line.marketValue])
      )
    ).toEqual([[['other', '5230.5']], [['other', '18200']]])
    expect(batch.snapshots.every(snapshot => snapshot.lines[0]?.instrument.kind !== 'cash')).toBe(
      true
    )
    expect(batch.skipped).toEqual({
      powensInvestmentsUnavailable: 1,
      powensInvestmentsNotFetched: 1,
    })
  })

  it('treats a liquidity-only portfolio as cash and keeps cash accounts unchanged', () => {
    const batch = mapPowensSync({
      institution: null,
      accounts: [CTO, accountRow({ id: 24, name: 'Courant', type: 'checking', balance: 90 })],
      transactions: [],
      investments: new Map([
        ['23', read([{ id: 9, label: 'Liquidités', code: 'XX-liquidity', valuation: 310 }])],
      ]),
    })
    expect(
      batch.snapshots.map(snapshot =>
        snapshot.lines.map(line => [line.instrument.kind, line.marketValue])
      )
    ).toEqual([[['cash', '310']], [['cash', '90']]])
  })

  it('does not call the remainder cash when a line has no valuation', () => {
    const batch = mapPowensSync({
      institution: null,
      accounts: [PEA],
      transactions: [],
      investments: new Map([['21', read([{ ...PEA_WORLD_ETF, valuation: null }])]]),
    })
    const [snapshot] = batch.snapshots
    expect(snapshot?.isComplete).toBe(false)
    expect(snapshot?.lines.map(line => line.instrument.kind)).toEqual(['etf'])
    expect(batch.skipped).toEqual({ powensInvestmentResidualUnknown: 1 })
  })
})
