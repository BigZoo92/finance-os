import { describe, expect, it } from 'bun:test'
import { TaxInputError } from './internal'
import { computePeaWithdrawalTax } from './pea'

describe('computePeaWithdrawalTax', () => {
  it('reproduces the BOI-RPPM-RCM-40-50-40 example: early retirement keeps the plan open, gain 420 €', () => {
    const result = computePeaWithdrawalTax({
      openingDate: '2019-06-03',
      withdrawalDate: '2022-03-15',
      withdrawalAmountEur: 6000,
      planValueEur: 10_000,
      totalContributionsEur: 9300,
      reason: 'EARLY_RETIREMENT',
    })
    expect(result).toMatchObject({
      afterHoldingPeriod: false,
      closesPlan: false,
      contributionsAllocatedEur: 5580,
      gainEur: 420,
      incomeTaxRate: 0.128,
      incomeTaxEur: 53.76,
      socialLevyRate: 0.172,
      socialLeviesEur: 72.24,
      totalTaxEur: 126,
    })
  })

  it('closes the plan before 5 years and taxes the gain of the whole plan', () => {
    const result = computePeaWithdrawalTax({
      openingDate: '2023-03-01',
      withdrawalDate: '2026-01-15',
      withdrawalAmountEur: 1000,
      planValueEur: 50_000,
      totalContributionsEur: 40_000,
    })
    expect(result).toMatchObject({
      holdingPeriodEndDate: '2028-03-01',
      afterHoldingPeriod: false,
      closesPlan: true,
      taxedAmountEur: 50_000,
      gainEur: 10_000,
      incomeTaxEur: 1280,
      socialLevyRate: 0.186,
      socialLeviesEur: 1860,
      totalTaxEur: 3140,
    })
    expect(result.reasoning.some(line => line.includes('le plan est clos'))).toBe(true)
  })

  it('after 5 years: partial withdrawal keeps the plan open, social levies only', () => {
    const result = computePeaWithdrawalTax({
      openingDate: '2020-01-10',
      withdrawalDate: '2026-02-02',
      withdrawalAmountEur: 6000,
      planValueEur: 10_000,
      totalContributionsEur: 9300,
    })
    expect(result).toMatchObject({
      afterHoldingPeriod: true,
      closesPlan: false,
      gainEur: 420,
      incomeTaxRate: 0,
      incomeTaxEur: 0,
      socialLeviesEur: 78.12,
      totalTaxEur: 78.12,
    })
  })

  it('counts the 5 years date to date from the first payment', () => {
    const at = (withdrawalDate: string) =>
      computePeaWithdrawalTax({
        openingDate: '2021-03-15',
        withdrawalDate,
        withdrawalAmountEur: 100,
        planValueEur: 1000,
        totalContributionsEur: 800,
      })
    expect(at('2026-03-14')).toMatchObject({ afterHoldingPeriod: false, closesPlan: true })
    expect(at('2026-03-15')).toMatchObject({ afterHoldingPeriod: true, closesPlan: false })
    const leapDay = computePeaWithdrawalTax({
      openingDate: '2024-02-29',
      withdrawalDate: '2029-02-28',
      withdrawalAmountEur: 100,
      planValueEur: 1000,
      totalContributionsEur: 800,
    })
    expect(leapDay).toMatchObject({ holdingPeriodEndDate: '2029-03-01', afterHoldingPeriod: false })
  })

  it('excludes the contributions already allocated to earlier withdrawals', () => {
    const first = computePeaWithdrawalTax({
      openingDate: '2019-06-03',
      withdrawalDate: '2025-01-10',
      withdrawalAmountEur: 6000,
      planValueEur: 10_000,
      totalContributionsEur: 9300,
    })
    expect(first).toMatchObject({
      contributionsAllocatedEur: 5580,
      gainEur: 420,
      socialLeviesEur: 72.24,
    })
    const second = computePeaWithdrawalTax({
      openingDate: '2019-06-03',
      withdrawalDate: '2026-03-02',
      withdrawalAmountEur: 2000,
      planValueEur: 5000,
      totalContributionsEur: 9300,
      contributionsAllocatedToPriorWithdrawalsEur: first.contributionsAllocatedEur,
    })
    expect(second).toMatchObject({
      contributionsAllocatedEur: 1488,
      gainEur: 512,
      socialLeviesEur: 95.23,
    })
  })

  it('business creation before 5 years: plan kept open, no income tax, social levies due', () => {
    const result = computePeaWithdrawalTax({
      openingDate: '2023-03-01',
      withdrawalDate: '2025-05-05',
      withdrawalAmountEur: 5000,
      planValueEur: 20_000,
      totalContributionsEur: 16_000,
      reason: 'BUSINESS_CREATION',
    })
    expect(result).toMatchObject({
      closesPlan: false,
      gainEur: 1000,
      incomeTaxEur: 0,
      socialLeviesEur: 172,
    })
  })

  it('owes nothing on a withdrawal without gain and closes the plan on a total withdrawal', () => {
    const loss = computePeaWithdrawalTax({
      openingDate: '2018-02-01',
      withdrawalDate: '2026-02-02',
      withdrawalAmountEur: 2000,
      planValueEur: 8000,
      totalContributionsEur: 10_000,
    })
    expect(loss).toMatchObject({ gainEur: -500, totalTaxEur: 0, closesPlan: false })
    const total = computePeaWithdrawalTax({
      openingDate: '2018-02-01',
      withdrawalDate: '2026-02-02',
      withdrawalAmountEur: 8000,
      planValueEur: 8000,
      totalContributionsEur: 6000,
    })
    expect(total).toMatchObject({ closesPlan: true, gainEur: 2000, socialLeviesEur: 372 })
  })

  it('flags the unmodeled historical rates of plans opened before 2018', () => {
    const result = computePeaWithdrawalTax({
      openingDate: '2015-04-01',
      withdrawalDate: '2026-02-02',
      withdrawalAmountEur: 1000,
      planValueEur: 10_000,
      totalContributionsEur: 5000,
    })
    expect(result.reasoning.some(line => line.includes('taux historiques'))).toBe(true)
  })

  it('rejects impossible withdrawals', () => {
    const base = {
      openingDate: '2020-01-10',
      withdrawalDate: '2026-02-02',
      planValueEur: 1000,
      totalContributionsEur: 800,
    }
    expect(() => computePeaWithdrawalTax({ ...base, withdrawalAmountEur: 1500 })).toThrow(
      TaxInputError
    )
    expect(() =>
      computePeaWithdrawalTax({ ...base, withdrawalAmountEur: 100, withdrawalDate: '2019-01-01' })
    ).toThrow(TaxInputError)
    expect(() => computePeaWithdrawalTax({ ...base, withdrawalAmountEur: 0 })).toThrow(
      TaxInputError
    )
  })
})
