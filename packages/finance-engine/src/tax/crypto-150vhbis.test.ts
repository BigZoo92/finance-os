import { describe, expect, it } from 'bun:test'
import { computeCryptoCapitalGains, estimateCryptoYearTax } from './crypto-150vhbis'
import type { CryptoTaxEvent } from './crypto-150vhbis'
import { TaxInputError } from './internal'

const acquisition = (id: string, date: string, amountPaidEur: number): CryptoTaxEvent => ({
  kind: 'ACQUISITION',
  id,
  date,
  amountPaidEur,
})

const disposal = (
  id: string,
  date: string,
  proceedsEur: number,
  portfolioValueEur: number,
  feesEur = 0
): CryptoTaxEvent => ({
  kind: 'DISPOSAL',
  id,
  date,
  consideration: 'FIAT',
  proceedsEur,
  feesEur,
  portfolioValueEur,
})

const exchange = (id: string, date: string): CryptoTaxEvent => ({ kind: 'EXCHANGE', id, date })

const thrownCode = (compute: () => unknown) => {
  try {
    compute()
  } catch (error) {
    return error instanceof TaxInputError ? error.code : 'OTHER'
  }
  return 'NONE'
}

// BOI-RPPM-PVBMC-30-20 §110 ("capital initial"), year N = 2025.
const BOFIP_110: CryptoTaxEvent[] = [
  acquisition('a1', '2025-01-15', 1000),
  disposal('d1', '2025-03-14', 450, 1200),
  disposal('d2', '2025-08-20', 1300, 1300),
]

describe('computeCryptoCapitalGains — BOFiP BOI-RPPM-PVBMC-30-20', () => {
  it('§110: 450 − 1 000 × 450 / 1 200 = 75 €, then 1 300 − 625 = 675 €', () => {
    const result = computeCryptoCapitalGains(BOFIP_110)
    expect(result.disposals.map(item => [item.acquisitionFractionEur, item.gainEur])).toEqual([
      [375, 75],
      [625, 675],
    ])
    expect(result.disposals[0]?.totalAcquisitionPriceAfterEur).toBe(625)
    expect(result.totalAcquisitionPriceEur).toBe(0)
    expect(result.years[0]).toMatchObject({
      year: 2025,
      totalProceedsEur: 1750,
      exempt: false,
      netResultEur: 750,
      taxableNetGainEur: 750,
    })
  })

  it('prices the year at 12,8 % + 18,6 % (2025 income, LFSS 2026)', () => {
    const [year] = computeCryptoCapitalGains(BOFIP_110).years
    expect(year && estimateCryptoYearTax(year)).toMatchObject({
      incomeTaxEur: 96,
      socialLeviesEur: 139.5,
      totalTaxEur: 235.5,
    })
  })

  it('§50: fees reduce the first term only, never the quotient', () => {
    const result = computeCryptoCapitalGains([
      acquisition('a1', '2025-01-15', 1000),
      disposal('d1', '2025-03-14', 450, 1200, 10),
    ])
    expect(result.disposals[0]).toMatchObject({
      proceedsEur: 450,
      feesEur: 10,
      netProceedsEur: 440,
      acquisitionFractionEur: 375,
      gainEur: 65,
      totalAcquisitionPriceAfterEur: 625,
    })
  })

  it('§160: gains of 400 € and 150 € and a loss of 50 € net to 500 €', () => {
    const result = computeCryptoCapitalGains([
      acquisition('a1', '2025-01-10', 1000),
      disposal('d1', '2025-02-10', 800, 2000),
      disposal('d2', '2025-03-10', 300, 1200),
      disposal('d3', '2025-04-10', 100, 300),
    ])
    expect(result.disposals.map(item => item.gainEur)).toEqual([400, 150, -50])
    expect(result.years[0]).toMatchObject({
      gainsEur: 550,
      lossesEur: 50,
      netResultEur: 500,
      taxableNetGainEur: 500,
    })
  })

  it('§170: a net loss is not carried forward to the next year', () => {
    const result = computeCryptoCapitalGains([
      acquisition('a1', '2025-01-10', 1000),
      disposal('d1', '2025-06-02', 200, 400),
      disposal('d2', '2026-02-02', 1000, 1000),
    ])
    expect(result.years.map(year => [year.year, year.netLossEur, year.taxableNetGainEur])).toEqual([
      [2025, 300, 0],
      [2026, 0, 500],
    ])
  })
})

describe('computeCryptoCapitalGains — 305 € exemption (BOI-RPPM-PVBMC-30-10 §90-§110)', () => {
  // Four 100 € disposals with a 30 € gain each, as in the BOFiP example.
  const fourDisposals = [
    acquisition('a1', '2025-01-02', 700),
    disposal('d1', '2025-02-03', 100, 1000),
    disposal('d2', '2025-03-03', 100, 900),
    disposal('d3', '2025-04-03', 100, 800),
    disposal('d4', '2025-05-05', 100, 700),
  ]

  it('exempts three 100 € disposals (300 €, gain 90 €)', () => {
    const [year] = computeCryptoCapitalGains(fourDisposals.slice(0, 4)).years
    expect(year).toMatchObject({
      totalProceedsEur: 300,
      netResultEur: 90,
      exempt: true,
      taxableNetGainEur: 0,
    })
    expect(year && estimateCryptoYearTax(year).totalTaxEur).toBe(0)
  })

  it('taxes the whole 120 € gain once four disposals reach 400 €', () => {
    const [year] = computeCryptoCapitalGains(fourDisposals).years
    expect(year).toMatchObject({ totalProceedsEur: 400, exempt: false, taxableNetGainEur: 120 })
  })

  it('tests the gross prices: exactly 305 € is exempt, 305,01 € is not', () => {
    const at = (proceeds: number) =>
      computeCryptoCapitalGains([
        acquisition('a1', '2025-01-02', 100),
        disposal('d1', '2025-02-03', proceeds, 1000, 50),
      ]).years[0]?.exempt
    expect(at(305)).toBe(true)
    expect(at(305.01)).toBe(false)
  })
})

describe('computeCryptoCapitalGains — deferred exchanges and stablecoins', () => {
  it('leaves the total acquisition price untouched across crypto → crypto and crypto → stablecoin exchanges', () => {
    const withExchanges = computeCryptoCapitalGains([
      acquisition('a1', '2025-01-15', 1000),
      exchange('btc-to-eth', '2025-02-01'),
      exchange('eth-to-usdc', '2025-03-01'),
      disposal('usdc-to-eur', '2025-03-14', 450, 1200),
    ])
    expect(withExchanges.disposals[0]?.gainEur).toBe(75)
    expect(withExchanges.years[0]?.deferredExchangeCount).toBe(2)
  })

  it('starts from an opening total acquisition price (portfolio held on 2019-01-01, BOFiP §130)', () => {
    const result = computeCryptoCapitalGains([disposal('d1', '2025-03-14', 450, 1200)], {
      openingTotalAcquisitionPriceEur: 1000,
    })
    expect(result.disposals[0]?.gainEur).toBe(75)
  })
})

describe('computeCryptoCapitalGains — invalid inputs fail loudly', () => {
  it('rejects proceeds above the portfolio value, zero proceeds and negative fees', () => {
    expect(
      thrownCode(() => computeCryptoCapitalGains([disposal('d', '2025-03-14', 500, 400)]))
    ).toBe('INVALID_INPUT')
    expect(thrownCode(() => computeCryptoCapitalGains([disposal('d', '2025-03-14', 0, 400)]))).toBe(
      'INVALID_INPUT'
    )
    expect(
      thrownCode(() => computeCryptoCapitalGains([disposal('d', '2025-03-14', 100, 400, -1)]))
    ).toBe('INVALID_INPUT')
  })

  it('rejects events before 2019 and unordered events', () => {
    expect(thrownCode(() => computeCryptoCapitalGains([acquisition('a', '2018-12-31', 100)]))).toBe(
      'UNSUPPORTED_PERIOD'
    )
    expect(
      thrownCode(() =>
        computeCryptoCapitalGains([
          acquisition('a', '2025-03-01', 100),
          disposal('d', '2025-02-01', 50, 100),
        ])
      )
    ).toBe('UNORDERED_EVENTS')
  })
})
