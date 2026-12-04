import { describe, expect, it } from 'bun:test'
import type { CryptoTaxEvent } from './crypto-150vhbis'
import type { CtoTrade } from './cto-pmp'
import { TaxInputError } from './internal'
import { estimatePerContributionDeduction, estimateSaleTax } from './sale-estimate'
import type { SaleTaxResult } from './sale-estimate'

const SALE_DATE = '2026-10-10'

const buy = (
  id: string,
  instrumentId: string,
  date: string,
  quantity: number,
  unitPrice: number
): CtoTrade => ({
  id,
  side: 'BUY',
  instrumentId,
  accountId: 'ibkr',
  date,
  quantity,
  unitPrice,
  currency: 'EUR',
  grossAmountEur: quantity * unitPrice,
  feesEur: 0,
})

const sell = (
  id: string,
  instrumentId: string,
  date: string,
  quantity: number,
  unitPrice: number
): CtoTrade => ({
  ...buy(id, instrumentId, date, quantity, unitPrice),
  side: 'SELL',
})

const expectEstimated = (result: SaleTaxResult) => {
  if (result.status !== 'estimated') {
    throw new Error(`expected an estimate, got ${result.status}: ${result.reasoning.join(' | ')}`)
  }
  return result
}

describe('estimateSaleTax — PEA', () => {
  it('does not tax a sale whose proceeds stay in the plan', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'PEA',
        saleDate: SALE_DATE,
        saleProceedsEur: 5000,
        withdrawProceeds: false,
      })
    )
    expect(result).toMatchObject({ totalTaxEur: 0, realizedGainEur: null, closesWrapper: false })
  })

  it('reports insufficient data when the plan state is unknown', () => {
    const result = estimateSaleTax({
      wrapper: 'PEA',
      saleDate: SALE_DATE,
      saleProceedsEur: 5000,
      withdrawProceeds: true,
    })
    expect(result).toMatchObject({ status: 'insufficient_data', missing: ['plan'] })
  })

  it('prices an early withdrawal as the closure of the whole plan', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'PEA',
        saleDate: SALE_DATE,
        saleProceedsEur: 1000,
        withdrawProceeds: true,
        plan: { openingDate: '2023-03-01', planValueEur: 50_000, totalContributionsEur: 40_000 },
      })
    )
    expect(result).toMatchObject({
      realizedGainEur: 10_000,
      incomeTaxEur: 1280,
      socialLeviesEur: 1860,
      totalTaxEur: 3140,
      closesWrapper: true,
    })
  })
})

describe('estimateSaleTax — CTO', () => {
  const history = [
    buy('b1', 'IE00B4L5Y983', '2016-03-01', 100, 95),
    buy('b2', 'IE00B4L5Y983', '2018-03-01', 200, 105),
    buy('b3', 'IE00B4L5Y983', '2019-03-01', 100, 107),
    sell('s1', 'IE00B4L5Y983', '2023-07-03', 150, 110),
    buy('b4', 'IE00B4L5Y983', '2024-09-02', 50, 100),
    buy('b5', 'IE00B4L5Y983', '2024-11-04', 300, 107.5),
    sell('s2', 'IE00B4L5Y983', '2024-12-02', 200, 108),
  ]

  it('reports insufficient data without an acquisition history', () => {
    const result = estimateSaleTax({
      wrapper: 'CTO',
      saleDate: SALE_DATE,
      saleProceedsEur: 1200,
      instrumentId: 'IE00B4L5Y983',
      accountId: 'ibkr',
      quantity: 10,
      feesEur: 1,
    })
    expect(result).toMatchObject({ status: 'insufficient_data', missing: ['history'] })
  })

  it('reports insufficient data when the history does not cover the units sold', () => {
    const result = estimateSaleTax({
      wrapper: 'CTO',
      saleDate: SALE_DATE,
      saleProceedsEur: 60_000,
      instrumentId: 'IE00B4L5Y983',
      accountId: 'ibkr',
      quantity: 500,
      feesEur: 0,
      history,
    })
    expect(result).toMatchObject({ status: 'insufficient_data', missing: ['history'] })
  })

  it('reports insufficient data when a past sale exceeds the reconstructed position', () => {
    const result = estimateSaleTax({
      wrapper: 'CTO',
      saleDate: SALE_DATE,
      saleProceedsEur: 100,
      instrumentId: 'X',
      accountId: 'ibkr',
      quantity: 1,
      feesEur: 0,
      history: [sell('s0', 'X', '2025-01-10', 5, 10)],
    })
    expect(result.status).toBe('insufficient_data')
  })

  it('prices the gain at the PMP and the 2026 flat tax', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'CTO',
        saleDate: SALE_DATE,
        saleProceedsEur: 12_000,
        instrumentId: 'IE00B4L5Y983',
        accountId: 'ibkr',
        quantity: 100,
        feesEur: 10,
        history,
      })
    )
    expect(result).toMatchObject({
      realizedGainEur: 1490,
      incomeTaxEur: 190.72,
      socialLeviesEur: 277.14,
      totalTaxEur: 467.86,
      closesWrapper: false,
    })
    expect(result.reasoning[1]).toContain('105 €')
    // The PMP explanation is shown verbatim: one sentence per figure, no semicolon (DESIGN.md).
    expect(result.reasoning[1]).toStartWith('PMP avant la vente : ')
    expect(result.reasoning[1]).toContain('. Coût d’acquisition des 100 titres : ')
    for (const line of result.reasoning) expect(line).not.toContain(';')
  })

  it('lets carried-forward losses absorb the gain and says so', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'CTO',
        saleDate: SALE_DATE,
        saleProceedsEur: 1500,
        instrumentId: 'Y',
        accountId: 'ibkr',
        quantity: 10,
        feesEur: 0,
        history: [buy('b', 'Y', '2025-01-10', 10, 100)],
        openingLossCarryForwards: [{ originYear: 2024, amountEur: 800 }],
      })
    )
    expect(result).toMatchObject({ realizedGainEur: 500, totalTaxEur: 0 })
    expect(
      result.reasoning.some(line => line.includes('Moins-values reportables consommées'))
    ).toBe(true)
  })

  it('returns a negative tax when a loss offsets gains already realized in the year', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'CTO',
        saleDate: SALE_DATE,
        saleProceedsEur: 600,
        instrumentId: 'B',
        accountId: 'ibkr',
        quantity: 10,
        feesEur: 0,
        history: [
          buy('ba', 'A', '2025-01-10', 10, 100),
          buy('bb', 'B', '2025-02-10', 10, 100),
          sell('sa', 'A', '2026-03-02', 10, 150),
        ],
      })
    )
    expect(result).toMatchObject({
      realizedGainEur: -400,
      incomeTaxEur: -51.2,
      socialLeviesEur: -74.4,
      totalTaxEur: -125.6,
    })
  })

  it('rejects a history dated after the sale', () => {
    expect(() =>
      estimateSaleTax({
        wrapper: 'CTO',
        saleDate: '2024-01-01',
        saleProceedsEur: 100,
        instrumentId: 'IE00B4L5Y983',
        accountId: 'ibkr',
        quantity: 1,
        feesEur: 0,
        history,
      })
    ).toThrow(TaxInputError)
  })
})

describe('estimateSaleTax — CRYPTO', () => {
  const history: CryptoTaxEvent[] = [
    { kind: 'ACQUISITION', id: 'a1', date: '2026-01-05', amountPaidEur: 700 },
    {
      kind: 'DISPOSAL',
      id: 'd1',
      date: '2026-02-02',
      consideration: 'FIAT',
      proceedsEur: 100,
      feesEur: 0,
      portfolioValueEur: 1000,
    },
    {
      kind: 'DISPOSAL',
      id: 'd2',
      date: '2026-03-02',
      consideration: 'FIAT',
      proceedsEur: 100,
      feesEur: 0,
      portfolioValueEur: 900,
    },
    {
      kind: 'DISPOSAL',
      id: 'd3',
      date: '2026-04-01',
      consideration: 'FIAT',
      proceedsEur: 100,
      feesEur: 0,
      portfolioValueEur: 800,
    },
  ]

  it('defers an exchange for another digital asset, stablecoins included', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'CRYPTO',
        saleDate: SALE_DATE,
        saleProceedsEur: 5000,
        consideration: 'CRYPTO',
        feesEur: 2,
      })
    )
    expect(result).toMatchObject({ totalTaxEur: 0, realizedGainEur: null })
    expect(result.reasoning).toContain(
      'Échange contre un autre actif numérique (stablecoin compris) sans soulte : sursis d’imposition (CGI art. 150 VH bis, BOI-RPPM-PVBMC-30-10 §80). Le prix total d’acquisition du portefeuille est inchangé.'
    )
    for (const line of result.reasoning) expect(line).not.toContain(';')
  })

  it('reports every missing input of the global-portfolio formula', () => {
    const result = estimateSaleTax({
      wrapper: 'CRYPTO',
      saleDate: SALE_DATE,
      saleProceedsEur: 100,
      consideration: 'FIAT',
      feesEur: 0,
    })
    expect(result).toMatchObject({
      status: 'insufficient_data',
      missing: ['history', 'portfolioValueEur'],
    })
  })

  it('taxes the earlier gains of the year when the sale crosses the 305 € threshold', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'CRYPTO',
        saleDate: SALE_DATE,
        saleProceedsEur: 100,
        consideration: 'FIAT',
        feesEur: 0,
        portfolioValueEur: 700,
        history,
      })
    )
    expect(result).toMatchObject({
      realizedGainEur: 30,
      incomeTaxEur: 15.36,
      socialLeviesEur: 22.32,
      totalTaxEur: 37.68,
    })
    expect(result.reasoning.some(line => line.includes('dépasser le seuil'))).toBe(true)
  })
})

describe('estimateSaleTax — assurance vie', () => {
  // BOI-RPPM-RCM-20-10-20-50 §95: first partial surrender of the worked example.
  const contract = {
    contractValueEur: 18_294,
    premiumsNotRepaidEur: 15_245,
    premiumsPaidBefore20170927Eur: 0,
  }

  it('taxes a surrender before 8 years at 12,8 % + 17,2 %', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'ASSURANCE_VIE',
        saleDate: SALE_DATE,
        saleProceedsEur: 6098,
        withdrawProceeds: true,
        contract: { ...contract, openingDate: '2020-05-04' },
      })
    )
    expect(result).toMatchObject({
      realizedGainEur: 1016.33,
      incomeTaxEur: 130.09,
      socialLeviesEur: 174.81,
      totalTaxEur: 304.9,
    })
  })

  it('applies the annual allowance after 8 years', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'ASSURANCE_VIE',
        saleDate: SALE_DATE,
        saleProceedsEur: 6098,
        withdrawProceeds: true,
        household: 'SINGLE',
        contract: {
          ...contract,
          openingDate: '2017-10-02',
          insuredPremiumsNotRepaidAllContractsEur: 15_245,
        },
      })
    )
    expect(result).toMatchObject({ incomeTaxEur: 0, socialLeviesEur: 174.81 })
  })

  it('splits the gain above 150 000 € of premiums and imputes the allowance on the 7,5 % share first', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'ASSURANCE_VIE',
        saleDate: SALE_DATE,
        saleProceedsEur: 60_000,
        withdrawProceeds: true,
        household: 'SINGLE',
        contract: {
          openingDate: '2017-10-02',
          contractValueEur: 300_000,
          premiumsNotRepaidEur: 200_000,
          premiumsPaidBefore20170927Eur: 0,
          insuredPremiumsNotRepaidAllContractsEur: 200_000,
        },
      })
    )
    // Gain 20 000: 15 000 at 7,5 % (−4 600 allowance) = 780; 5 000 at 12,8 % = 640.
    expect(result).toMatchObject({
      realizedGainEur: 20_000,
      incomeTaxEur: 1420,
      socialLeviesEur: 3440,
      totalTaxEur: 4860,
    })
  })

  it('needs the household and the premiums of every contract after 8 years', () => {
    const result = estimateSaleTax({
      wrapper: 'ASSURANCE_VIE',
      saleDate: SALE_DATE,
      saleProceedsEur: 6098,
      withdrawProceeds: true,
      contract: { ...contract, openingDate: '2017-10-02' },
    })
    expect(result).toMatchObject({
      status: 'insufficient_data',
      missing: ['household', 'contract.insuredPremiumsNotRepaidAllContractsEur'],
    })
  })

  it('does not model premiums paid before 2017-09-27', () => {
    const result = estimateSaleTax({
      wrapper: 'ASSURANCE_VIE',
      saleDate: SALE_DATE,
      saleProceedsEur: 6098,
      withdrawProceeds: true,
      contract: { ...contract, openingDate: '2012-01-02', premiumsPaidBefore20170927Eur: 10_000 },
    })
    expect(result.status).toBe('unsupported')
  })
})

describe('estimateSaleTax — PER', () => {
  const plan = {
    planValueEur: 50_000,
    deductedContributionsEur: 30_000,
    nonDeductedContributionsEur: 10_000,
  }

  it('taxes deducted contributions at the marginal rate and gains at the PFU on a retirement exit', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'PER',
        saleDate: SALE_DATE,
        saleProceedsEur: 10_000,
        withdrawProceeds: true,
        exitReason: 'RETIREMENT',
        plan,
        marginalIncomeTaxRate: 0.3,
      })
    )
    // Capital 8 000 (6 000 deducted × 30 % = 1 800), gains 2 000 × 12,8 % = 256, levies 2 000 × 18,6 %.
    expect(result).toMatchObject({
      realizedGainEur: 2000,
      incomeTaxEur: 2056,
      socialLeviesEur: 372,
      totalTaxEur: 2428,
    })
  })

  it('exempts the capital of a life-accident release and keeps the levies on gains', () => {
    const result = expectEstimated(
      estimateSaleTax({
        wrapper: 'PER',
        saleDate: SALE_DATE,
        saleProceedsEur: 10_000,
        withdrawProceeds: true,
        exitReason: 'LIFE_ACCIDENT',
        plan,
      })
    )
    expect(result).toMatchObject({ incomeTaxEur: 0, socialLeviesEur: 372 })
  })

  it('reports the missing exit reason or marginal rate instead of guessing', () => {
    expect(
      estimateSaleTax({
        wrapper: 'PER',
        saleDate: SALE_DATE,
        saleProceedsEur: 10_000,
        withdrawProceeds: true,
        plan,
      })
    ).toMatchObject({ status: 'insufficient_data', missing: ['exitReason'] })
    expect(
      estimateSaleTax({
        wrapper: 'PER',
        saleDate: SALE_DATE,
        saleProceedsEur: 10_000,
        withdrawProceeds: true,
        exitReason: 'MAIN_RESIDENCE_PURCHASE',
        plan,
      })
    ).toMatchObject({ status: 'insufficient_data', missing: ['marginalIncomeTaxRate'] })
  })

  it('values the entry deduction as deduction × marginal rate within the ceiling', () => {
    expect(
      estimatePerContributionDeduction({
        contributionDate: SALE_DATE,
        contributionEur: 5000,
        deductionCeilingEur: 4000,
        marginalIncomeTaxRate: 0.3,
      })
    ).toMatchObject({ deductibleEur: 4000, incomeTaxSavingEur: 1200 })
  })
})

describe('estimateSaleTax — livrets', () => {
  it('never taxes a Livret A, LDDS or LEP withdrawal', () => {
    for (const livret of ['LIVRET_A', 'LDDS', 'LEP'] as const) {
      const result = expectEstimated(
        estimateSaleTax({ wrapper: 'LIVRET', livret, saleDate: SALE_DATE, saleProceedsEur: 1000 })
      )
      expect(result).toMatchObject({ totalTaxEur: 0, realizedGainEur: null })
      expect(result.sourceUrls[0]).toContain('service-public.gouv.fr')
    }
  })
})
