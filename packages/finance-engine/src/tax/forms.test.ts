import { describe, expect, it } from 'bun:test'
import { computeCryptoCapitalGains } from './crypto-150vhbis'
import type { CryptoTaxEvent } from './crypto-150vhbis'
import { computeCtoCapitalGains } from './cto-pmp'
import type { CtoTrade } from './cto-pmp'
import {
  buildForm2047Summary,
  buildForm2074Summary,
  buildForm2086Summary,
  buildForm3916Summary,
} from './forms'
import { TaxInputError } from './internal'

const ISIN = 'IE00B4L5Y983'

const trade = (
  id: string,
  side: CtoTrade['side'],
  date: string,
  quantity: number,
  unitPrice: number
): CtoTrade => ({
  id,
  side,
  instrumentId: ISIN,
  accountId: 'ibkr',
  date,
  quantity,
  unitPrice,
  currency: 'EUR',
  grossAmountEur: quantity * unitPrice,
  feesEur: 0,
})

describe('buildForm2074Summary', () => {
  const computation = computeCtoCapitalGains([
    trade('b1', 'BUY', '2016-03-01', 100, 95),
    trade('b2', 'BUY', '2018-03-01', 200, 105),
    trade('b3', 'BUY', '2019-03-01', 100, 107),
    trade('s1', 'SELL', '2023-07-03', 150, 110),
    trade('s2', 'SELL', '2024-03-04', 50, 90),
  ])

  it('lists the disposals of the year with the PMP and the 3VG amount', () => {
    const summary = buildForm2074Summary({
      computation,
      taxYear: 2023,
      instrumentNames: { [ISIN]: 'iShares Core MSCI World' },
      intermediaryNames: { ibkr: 'Interactive Brokers Ireland Limited' },
    })
    expect(summary.lines).toEqual([
      {
        tradeId: 's1',
        designation: 'iShares Core MSCI World',
        intermediary: 'Interactive Brokers Ireland Limited',
        date: '2023-07-03',
        quantity: 150,
        unitDisposalPriceEur: 110,
        grossDisposalPriceEur: 16_500,
        disposalFeesEur: 0,
        netDisposalPriceEur: 16_500,
        unitAcquisitionPriceEur: 103,
        acquisitionPriceEur: 15_450,
        resultEur: 1050,
      },
    ])
    expect(summary).toMatchObject({ box3VG: 1050, box3VH: 0, netResultEur: 1050 })
  })

  it('reports a net loss in 3VH and carries it into later years without disposals', () => {
    const loss = buildForm2074Summary({ computation, taxYear: 2024 })
    expect(loss).toMatchObject({ box3VG: 0, box3VH: 650 })
    const later = buildForm2074Summary({ computation, taxYear: 2026 })
    expect(later.lines).toEqual([])
    expect(later.carryForwardsAfter).toEqual([
      { originYear: 2024, remainingEur: 650, lastUsableYear: 2034 },
    ])
  })
})

describe('buildForm2086Summary', () => {
  const events: CryptoTaxEvent[] = [
    { kind: 'ACQUISITION', id: 'a1', date: '2025-01-15', amountPaidEur: 1000 },
    {
      kind: 'DISPOSAL',
      id: 'd1',
      date: '2025-03-14',
      consideration: 'FIAT',
      proceedsEur: 450,
      feesEur: 0,
      portfolioValueEur: 1200,
    },
    {
      kind: 'DISPOSAL',
      id: 'd2',
      date: '2025-08-20',
      consideration: 'FIAT',
      proceedsEur: 1300,
      feesEur: 0,
      portfolioValueEur: 1300,
    },
    { kind: 'ACQUISITION', id: 'a2', date: '2026-01-15', amountPaidEur: 500 },
    {
      kind: 'DISPOSAL',
      id: 'd3',
      date: '2026-02-02',
      consideration: 'FIAT',
      proceedsEur: 200,
      feesEur: 0,
      portfolioValueEur: 600,
    },
  ]
  const computation = computeCryptoCapitalGains(events)

  it('builds one line per taxable disposal and the 3AN amount (BOFiP §110 example)', () => {
    const summary = buildForm2086Summary({ computation, taxYear: 2025 })
    expect(
      summary.lines.map(line => [
        line.portfolioValueEur,
        line.disposalPriceEur,
        line.totalAcquisitionPriceEur,
        line.acquisitionFractionEur,
        line.resultEur,
      ])
    ).toEqual([
      [1200, 450, 1000, 375, 75],
      [1300, 1300, 625, 625, 675],
    ])
    expect(summary).toMatchObject({
      totalDisposalPricesEur: 1750,
      exemptionThresholdEur: 305,
      exempt: false,
      box3AN: 750,
      box3BN: 0,
    })
  })

  it('declares nothing taxable for an exempt year', () => {
    const summary = buildForm2086Summary({ computation, taxYear: 2026 })
    expect(summary).toMatchObject({
      totalDisposalPricesEur: 200,
      exempt: true,
      box3AN: 0,
      box3BN: 0,
    })
  })
})

describe('buildForm3916Summary', () => {
  it('lists foreign accounts open during the year and splits out digital-asset accounts', () => {
    const summary = buildForm3916Summary({
      taxYear: 2025,
      accounts: [
        {
          id: 'ibkr',
          kind: 'SECURITIES',
          institutionName: 'Interactive Brokers Ireland Limited',
          country: 'ie',
          openedOn: '2021-05-03',
        },
        {
          id: 'kraken',
          kind: 'DIGITAL_ASSETS',
          institutionName: 'Payward Ireland Limited',
          country: 'IE',
          openedOn: '2022-01-10',
        },
        {
          id: 'tr-fr',
          kind: 'SECURITIES',
          institutionName: 'Trade Republic (succursale France)',
          country: 'FR',
          openedOn: '2024-06-01',
        },
        {
          id: 'old-de',
          kind: 'BANK',
          institutionName: 'Bank DE',
          country: 'DE',
          openedOn: '2019-01-02',
          closedOn: '2024-06-30',
        },
        {
          id: 'closed-2025',
          kind: 'BANK',
          institutionName: 'Bank NL',
          country: 'NL',
          openedOn: '2019-01-02',
          closedOn: '2025-03-31',
        },
        { id: 'unknown', kind: 'BANK', institutionName: 'Bank BE', country: 'BE' },
      ],
    })
    expect(summary.accounts.map(entry => entry.accountId)).toEqual([
      'unknown',
      'ibkr',
      'closed-2025',
    ])
    expect(summary.digitalAssetAccounts.map(entry => [entry.accountId, entry.country])).toEqual([
      ['kraken', 'IE'],
    ])
    expect(summary.excluded).toEqual([
      { accountId: 'tr-fr', reason: 'HELD_IN_FRANCE' },
      { accountId: 'old-de', reason: 'NOT_OPEN_DURING_YEAR' },
    ])
    expect(summary.issues).toHaveLength(1)
  })

  it('rejects invalid country codes and closing dates', () => {
    expect(() =>
      buildForm3916Summary({
        taxYear: 2025,
        accounts: [{ id: 'x', kind: 'BANK', institutionName: 'X', country: 'Ireland' }],
      })
    ).toThrow(TaxInputError)
    expect(() =>
      buildForm3916Summary({
        taxYear: 2025,
        accounts: [
          {
            id: 'x',
            kind: 'BANK',
            institutionName: 'X',
            country: 'IE',
            openedOn: '2025-02-01',
            closedOn: '2025-01-01',
          },
        ],
      })
    ).toThrow(TaxInputError)
  })
})

describe('buildForm2047Summary', () => {
  it('caps each credit at net × notice rate and at the foreign tax, per country', () => {
    const summary = buildForm2047Summary({
      taxYear: 2025,
      creditRatesOnNet: { US: 0.1765 },
      dividends: [
        {
          id: 'us-1',
          paymentDate: '2025-03-03',
          sourceCountry: 'US',
          grossAmountEur: 100,
          foreignTaxWithheldEur: 15,
        },
        {
          id: 'us-2',
          paymentDate: '2025-06-02',
          sourceCountry: 'US',
          grossAmountEur: 200,
          foreignTaxWithheldEur: 60,
        },
        {
          id: 'ie-1',
          paymentDate: '2025-07-01',
          sourceCountry: 'IE',
          grossAmountEur: 50,
          foreignTaxWithheldEur: 0,
        },
        {
          id: 'us-2024',
          paymentDate: '2024-12-02',
          sourceCountry: 'US',
          grossAmountEur: 999,
          foreignTaxWithheldEur: 99,
        },
      ],
    })
    expect(summary.countries).toEqual([
      {
        country: 'IE',
        dividendCount: 1,
        grossAmountEur: 50,
        foreignTaxWithheldEur: 0,
        netAmountEur: 50,
        creditRateOnNet: null,
        taxCreditEur: null,
        nonCreditableForeignTaxEur: null,
      },
      {
        country: 'US',
        dividendCount: 2,
        grossAmountEur: 300,
        foreignTaxWithheldEur: 75,
        netAmountEur: 225,
        creditRateOnNet: 0.1765,
        taxCreditEur: 39.71,
        nonCreditableForeignTaxEur: 35.29,
      },
    ])
    expect(summary).toMatchObject({ box8VL: 39.71, complete: false, grossAmountEur: 350 })
    expect(summary.issues).toHaveLength(1)
  })
})
