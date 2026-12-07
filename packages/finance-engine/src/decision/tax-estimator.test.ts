import { describe, expect, it } from 'bun:test'
import { runCoreDecision } from './engine'
import { createSaleTaxEstimator, type SaleTaxContext } from './tax-estimator'
import type { DecisionAccount, DecisionHolding, DecisionInput } from './types'

const account = (id: string, wrapper: DecisionAccount['wrapper']): DecisionAccount => ({
  id,
  wrapper,
  displayName: id,
  venueId: null,
  openedAt: null,
  humanExecutionOnly: true,
})

const line = (overrides: Partial<DecisionHolding>): DecisionHolding => ({
  accountId: 'cto',
  instrumentId: 'isin:FR0000120073',
  name: 'Air Liquide',
  isin: 'FR0000120073',
  assetClass: 'equity',
  isBroadIndex: false,
  peaEligible: true,
  quantity: 20,
  valueEur: 3_000,
  costBasisEur: 2_200,
  unitPriceEur: 150,
  priceAsOf: '2026-10-30',
  ...overrides,
})

const emptyContext: SaleTaxContext = {
  ctoTrades: null,
  ctoLossCarryForwards: [],
  cryptoEvents: null,
  cryptoOpeningAcquisitionPriceEur: null,
  cryptoPortfolioValueEur: null,
  pfuRate: 0.314,
}

const ctoHistory = [
  {
    id: 't1',
    side: 'BUY' as const,
    instrumentId: 'isin:FR0000120073',
    accountId: 'cto',
    date: '2025-01-10',
    quantity: 10,
    unitPrice: 100,
    currency: 'EUR',
    grossAmountEur: 1_000,
    feesEur: 0,
  },
  {
    id: 't2',
    side: 'BUY' as const,
    instrumentId: 'isin:FR0000120073',
    accountId: 'cto',
    date: '2025-06-10',
    quantity: 10,
    unitPrice: 120,
    currency: 'EUR',
    grossAmountEur: 1_200,
    feesEur: 0,
  },
]

describe('sale-tax estimator from the tax module', () => {
  it('prices a CTO sale at the weighted average cost of the full history', () => {
    const estimate = createSaleTaxEstimator({ ...emptyContext, ctoTrades: ctoHistory })({
      account: account('cto', 'CTO'),
      holding: line({}),
      saleValueEur: 750,
      date: '2026-11-02',
    })
    // 5 shares sold at 150 €: PMP 110 € → gain 200 € taxed at 12,8 % + 18,6 %.
    expect(estimate.status).toBe('ok')
    if (estimate.status !== 'ok') return
    expect(estimate.taxEur).toBeCloseTo(62.8, 2)
    expect(estimate.lines.join(' ')).toContain('prix moyen pondéré')
    expect(estimate.lines.join(' ')).not.toContain('Approximation')
  })

  it('falls back to the broker cost basis with an explicit label when the history does not cover the line', () => {
    const estimate = createSaleTaxEstimator({ ...emptyContext, ctoTrades: ctoHistory.slice(0, 1) })(
      {
        account: account('cto', 'CTO'),
        holding: line({}),
        saleValueEur: 3_000,
        date: '2026-11-02',
      }
    )
    expect(estimate.status).toBe('ok')
    if (estimate.status !== 'ok') return
    // Gain share 800 / 3 000 of the proceeds at 31,4 %.
    expect(estimate.taxEur).toBeCloseTo(251.2, 2)
    expect(estimate.lines.at(-1)).toContain('Approximation')
  })

  it('treats a sale inside the PEA or an assurance-vie as untaxed arbitrage', () => {
    const estimator = createSaleTaxEstimator(emptyContext)
    for (const wrapper of ['PEA', 'ASSURANCE_VIE'] as const) {
      const estimate = estimator({
        account: account('a', wrapper),
        holding: line({ accountId: 'a' }),
        saleValueEur: 1_000,
        date: '2026-11-02',
      })
      expect(estimate).toMatchObject({ status: 'ok', taxEur: 0 })
    }
  })

  it('refuses to guess a crypto tax without the household history', () => {
    const estimate = createSaleTaxEstimator(emptyContext)({
      account: account('kraken', 'CRYPTO'),
      holding: line({ accountId: 'kraken', instrumentId: 'crypto:BTC', assetClass: 'crypto' }),
      saleValueEur: 500,
      date: '2026-11-02',
    })
    expect(estimate.status).toBe('insufficient_data')
  })

  it('applies the crypto global-portfolio formula when the history is known', () => {
    const estimate = createSaleTaxEstimator({
      ...emptyContext,
      cryptoEvents: [{ kind: 'ACQUISITION', id: 'a1', date: '2024-01-10', amountPaidEur: 1_000 }],
      cryptoPortfolioValueEur: 2_000,
    })({
      account: account('kraken', 'CRYPTO'),
      holding: line({ accountId: 'kraken', instrumentId: 'crypto:BTC', assetClass: 'crypto' }),
      saleValueEur: 500,
      date: '2026-11-02',
    })
    // 500 − 1 000 × 500 / 2 000 = 250 € of gain, above the 305 € proceeds threshold.
    expect(estimate.status).toBe('ok')
    if (estimate.status !== 'ok') return
    expect(estimate.taxEur).toBeCloseTo(78.5, 2)
  })
})

describe('engine with an unknown sale tax', () => {
  it('turns a concentration sale into a review that names the missing data', () => {
    const input: DecisionInput = {
      asOf: '2026-11-02',
      decidedAt: '2026-11-02T07:30:00.000Z',
      knowledgeWatermark: '2026-11-02T07:00:00.000Z',
      accounts: [account('current', 'CURRENT'), account('kraken', 'CRYPTO')],
      holdings: [
        line({
          accountId: 'current',
          instrumentId: 'cash:EUR',
          name: 'Euros',
          isin: null,
          assetClass: 'cash',
          quantity: 20_000,
          valueEur: 20_000,
          costBasisEur: 20_000,
          unitPriceEur: 1,
          priceAsOf: '2026-11-02',
        }),
        line({
          accountId: 'kraken',
          instrumentId: 'crypto:BTC',
          name: 'Bitcoin',
          isin: null,
          assetClass: 'crypto',
          quantity: 0.1,
          valueEur: 7_000,
          costBasisEur: 3_000,
          unitPriceEur: 70_000,
          priceAsOf: '2026-11-01',
        }),
      ],
      household: {
        essentialMonthlySpendEur: 2_000,
        monthlyNetIncomeEur: 3_500,
        incomeStability: 'stable',
        bufferMonthsOverride: null,
        maxDrawdownTolerance: null,
        marginalTaxRate: null,
        lepEligible: false,
      },
      goals: [],
      policy: {
        id: null,
        coreTargets: { equity: 0.8, bond: 0.2 },
        bands: { equity: 0.05, bond: 0.05 },
        singleLineCap: 0.07,
        singleLineBand: 0.01,
        cryptoCap: 0.05,
        satelliteCap: 0,
        minActionGainEur: 20,
        approvedBy: 'owner',
      },
      rules: {
        livretARate: null,
        lddsRate: null,
        lepRate: null,
        livretACap: null,
        lddsCap: null,
        lepCap: null,
        peaCap: null,
        pfuRate: { value: 0.314, stale: false, source: 'test' },
        cryptoFlatRate: null,
        deadlines: [],
        regulatedRatesNextRevision: null,
      },
      venues: [],
      tokens: [],
      dataQuality: { holdingsObservedAt: {}, priceMaxAgeDays: 5, issues: [] },
      monthlyContributionEur: null,
    }
    const output = runCoreDecision(input, { estimateSaleTax: createSaleTaxEstimator(emptyContext) })
    const deRisk = output.recommendations.find(rec => rec.id.startsWith('DE_RISK'))
    expect(deRisk?.action).toBe('REVIEW')
    expect(deRisk?.expectedImpact.taxEur).toBeNull()
    expect(deRisk?.why.join(' ')).toContain('Impôt non chiffrable')
    expect(deRisk?.why.join(' ')).toContain('chiffrez l’impôt')
  })
})
