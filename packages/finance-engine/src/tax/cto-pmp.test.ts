import { describe, expect, it } from 'bun:test'
import { computeCtoCapitalGains, estimateCtoYearTax } from './cto-pmp'
import type { CtoTrade } from './cto-pmp'
import { TaxInputError } from './internal'

const ISIN = 'IE00B4L5Y983'

const trade = (
  id: string,
  side: CtoTrade['side'],
  date: string,
  quantity: number,
  unitPrice: number,
  overrides: Partial<CtoTrade> = {}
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
  ...overrides,
})

const never = (): never => {
  throw new Error('missing year summary')
}

const thrownCode = (compute: () => unknown) => {
  try {
    compute()
  } catch (error) {
    return error instanceof TaxInputError ? error.code : 'OTHER'
  }
  return 'NONE'
}

// BOI-RPPM-PVBMI-20-10-20-40, examples 1 and 2 (year N = 2016).
const BOFIP_PMP_HISTORY: CtoTrade[] = [
  trade('b1', 'BUY', '2016-03-01', 100, 95),
  trade('b2', 'BUY', '2018-03-01', 200, 105),
  trade('b3', 'BUY', '2019-03-01', 100, 107),
  trade('s1', 'SELL', '2023-07-03', 150, 110),
  trade('b4', 'BUY', '2024-09-02', 50, 100),
  trade('b5', 'BUY', '2024-11-04', 300, 107.5),
  trade('s2', 'SELL', '2024-12-02', 200, 108),
]

describe('computeCtoCapitalGains — BOFiP worked examples', () => {
  const result = computeCtoCapitalGains(BOFIP_PMP_HISTORY)

  it('example 1: PMP 103, gain 1 050 €, 250 shares left at 103 €', () => {
    expect(result.disposals[0]).toMatchObject({
      tradeId: 's1',
      weightedAverageCostEur: 103,
      acquisitionCostEur: 15_450,
      netProceedsEur: 16_500,
      gainEur: 1_050,
    })
  })

  it('example 2: new purchases move the PMP to 105, gain 600 €, 400 shares left at 105 €', () => {
    expect(result.disposals[1]).toMatchObject({
      tradeId: 's2',
      weightedAverageCostEur: 105,
      acquisitionCostEur: 21_000,
      gainEur: 600,
    })
    expect(result.openPositions).toEqual([
      {
        instrumentId: ISIN,
        accountId: null,
        quantity: 400,
        totalCostEur: 42_000,
        weightedAverageCostEur: 105,
      },
    ])
  })

  it('nets each year and prices it at the flat tax of the year', () => {
    expect(result.years.map(year => [year.year, year.taxableNetGainEur])).toEqual([
      [2023, 1_050],
      [2024, 600],
    ])
    const tax2023 = estimateCtoYearTax(result.years[0] ?? never())
    expect(tax2023).toMatchObject({ incomeTaxEur: 134.4, socialLeviesEur: 180.6, totalTaxEur: 315 })
  })
})

describe('computeCtoCapitalGains — fees, currencies, partial disposals', () => {
  it('adds acquisition fees to the cost and deducts disposal fees from the price', () => {
    const result = computeCtoCapitalGains([
      trade('b', 'BUY', '2025-01-10', 10, 100, { feesEur: 5 }),
      trade('s', 'SELL', '2025-06-10', 4, 120, { feesEur: 2 }),
    ])
    expect(result.disposals[0]).toMatchObject({
      grossProceedsEur: 480,
      disposalFeesEur: 2,
      netProceedsEur: 478,
      weightedAverageCostEur: 100.5,
      acquisitionCostEur: 402,
      gainEur: 76,
    })
    expect(result.openPositions[0]).toMatchObject({ quantity: 6, totalCostEur: 603 })
  })

  it('uses the EUR amounts converted at each trade date, not the trade-currency prices', () => {
    const result = computeCtoCapitalGains([
      trade('b', 'BUY', '2025-01-10', 10, 108, { currency: 'USD', grossAmountEur: 1000 }),
      trade('s', 'SELL', '2025-06-10', 10, 120, { currency: 'USD', grossAmountEur: 1000 }),
    ])
    expect(result.disposals[0]?.gainEur).toBe(0)
    expect(result.openPositions).toEqual([])
  })

  it('allocates the whole cost across fractional partial disposals', () => {
    const result = computeCtoCapitalGains([
      trade('b', 'BUY', '2025-01-10', 0.3, 0, { grossAmountEur: 100 }),
      trade('s1', 'SELL', '2025-02-10', 0.1, 0, { grossAmountEur: 40 }),
      trade('s2', 'SELL', '2025-03-10', 0.2, 0, { grossAmountEur: 70 }),
    ])
    expect(result.disposals.map(disposal => disposal.acquisitionCostEur)).toEqual([33.33, 66.67])
    expect(result.disposals.map(disposal => disposal.gainEur)).toEqual([6.67, 3.33])
    expect(result.openPositions).toEqual([])
  })

  it('averages across accounts by default and per account under the BOFiP §40 tolerance', () => {
    const history = [
      trade('a', 'BUY', '2025-01-10', 10, 100, { accountId: 'broker-a' }),
      trade('b', 'BUY', '2025-01-11', 10, 200, { accountId: 'broker-b' }),
      trade('s', 'SELL', '2025-06-10', 5, 150, { accountId: 'broker-a' }),
    ]
    expect(computeCtoCapitalGains(history).disposals[0]?.gainEur).toBe(0)
    const perAccount = computeCtoCapitalGains(history, { pmpScope: 'ACCOUNT' })
    expect(perAccount.disposals[0]?.gainEur).toBe(250)
    expect(perAccount.openPositions).toEqual([
      {
        instrumentId: ISIN,
        accountId: 'broker-a',
        quantity: 5,
        totalCostEur: 500,
        weightedAverageCostEur: 100,
      },
      {
        instrumentId: ISIN,
        accountId: 'broker-b',
        quantity: 10,
        totalCostEur: 2000,
        weightedAverageCostEur: 200,
      },
    ])
  })
})

describe('computeCtoCapitalGains — losses and the 10-year carry-forward', () => {
  it('offsets a year loss against later gains, then lets the rest expire after 10 years', () => {
    const result = computeCtoCapitalGains([
      trade('bx', 'BUY', '2021-01-04', 10, 100, { instrumentId: 'X' }),
      trade('sx', 'SELL', '2022-06-01', 10, 0, { instrumentId: 'X' }),
      trade('by', 'BUY', '2023-01-02', 10, 100, { instrumentId: 'Y' }),
      trade('sy1', 'SELL', '2023-06-01', 4, 200, { instrumentId: 'Y' }),
      trade('sy2', 'SELL', '2033-02-01', 6, 200, { instrumentId: 'Y' }),
    ])
    const [loss2022, gain2023, gain2033] = result.years
    expect(loss2022).toMatchObject({
      year: 2022,
      netResultEur: -1000,
      netLossEur: 1000,
      taxableNetGainEur: 0,
      carryForwardsAfter: [{ originYear: 2022, remainingEur: 1000, lastUsableYear: 2032 }],
    })
    expect(gain2023).toMatchObject({
      year: 2023,
      netResultEur: 400,
      carryForwardUsed: [{ originYear: 2022, amountEur: 400 }],
      taxableNetGainEur: 0,
      carryForwardsAfter: [{ originYear: 2022, remainingEur: 600, lastUsableYear: 2032 }],
    })
    expect(gain2033).toMatchObject({
      year: 2033,
      netResultEur: 600,
      carryForwardUsed: [],
      expiredCarryForwards: [{ originYear: 2022, amountEur: 600 }],
      taxableNetGainEur: 600,
    })
  })

  it('offsets same-year losses first, then carried-forward losses oldest first', () => {
    const result = computeCtoCapitalGains(
      [
        trade('ba', 'BUY', '2025-01-10', 10, 100, { instrumentId: 'A' }),
        trade('bb', 'BUY', '2025-01-10', 10, 100, { instrumentId: 'B' }),
        trade('sa', 'SELL', '2025-05-10', 10, 150, { instrumentId: 'A' }),
        trade('sb', 'SELL', '2025-06-10', 10, 62, { instrumentId: 'B' }),
      ],
      {
        openingLossCarryForwards: [
          { originYear: 2019, amountEur: 100 },
          { originYear: 2018, amountEur: 50 },
        ],
      }
    )
    expect(result.years[0]).toMatchObject({
      gainsEur: 500,
      lossesEur: 380,
      netResultEur: 120,
      carryForwardUsed: [
        { originYear: 2018, amountEur: 50 },
        { originYear: 2019, amountEur: 70 },
      ],
      taxableNetGainEur: 0,
      carryForwardsAfter: [{ originYear: 2019, remainingEur: 30, lastUsableYear: 2029 }],
    })
  })

  it('rejects opening carry-forwards that overlap the history', () => {
    expect(
      thrownCode(() =>
        computeCtoCapitalGains(BOFIP_PMP_HISTORY, {
          openingLossCarryForwards: [{ originYear: 2023, amountEur: 10 }],
        })
      )
    ).toBe('INVALID_INPUT')
  })
})

describe('computeCtoCapitalGains — invalid histories fail loudly', () => {
  it('rejects a zero quantity', () => {
    expect(
      thrownCode(() => computeCtoCapitalGains([trade('b', 'BUY', '2025-01-10', 0, 100)]))
    ).toBe('INVALID_INPUT')
  })

  it('rejects a sale beyond the position', () => {
    expect(
      thrownCode(() =>
        computeCtoCapitalGains([
          trade('b', 'BUY', '2025-01-10', 5, 100),
          trade('s', 'SELL', '2025-02-10', 6, 100),
        ])
      )
    ).toBe('OVERSOLD_POSITION')
  })

  it('rejects unordered trades and negative amounts', () => {
    expect(
      thrownCode(() =>
        computeCtoCapitalGains([
          trade('b', 'BUY', '2025-02-10', 5, 100),
          trade('s', 'SELL', '2025-01-10', 5, 100),
        ])
      )
    ).toBe('UNORDERED_EVENTS')
    expect(
      thrownCode(() =>
        computeCtoCapitalGains([trade('b', 'BUY', '2025-01-10', 5, 100, { feesEur: -1 })])
      )
    ).toBe('INVALID_INPUT')
  })
})
