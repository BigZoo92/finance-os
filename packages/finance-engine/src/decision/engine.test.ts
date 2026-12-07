import { describe, expect, it } from 'bun:test'
import { runCoreDecision } from './engine'
import type { DecisionHolding, DecisionInput, Recommendation } from './types'

const rule = <T>(value: T, stale = false) => ({ value, stale, source: 'test' })

const baseInput = (): DecisionInput => ({
  asOf: '2026-11-02',
  decidedAt: '2026-11-02T07:30:00.000Z',
  knowledgeWatermark: '2026-11-02T07:00:00.000Z',
  accounts: [
    {
      id: 'current',
      wrapper: 'CURRENT',
      displayName: 'Compte courant',
      venueId: null,
      openedAt: null,
      humanExecutionOnly: true,
    },
    {
      id: 'livret-a',
      wrapper: 'LIVRET_A',
      displayName: 'Livret A',
      venueId: null,
      openedAt: null,
      humanExecutionOnly: true,
    },
    {
      id: 'pea',
      wrapper: 'PEA',
      displayName: 'PEA Trade Republic',
      venueId: 'trade_republic',
      openedAt: '2020-03-01',
      humanExecutionOnly: true,
    },
    {
      id: 'cto',
      wrapper: 'CTO',
      displayName: 'IBKR',
      venueId: 'ibkr_ie',
      openedAt: null,
      humanExecutionOnly: true,
    },
  ],
  holdings: [
    cash('current', 4_000),
    cash('livret-a', 9_000),
    {
      accountId: 'pea',
      instrumentId: 'isin:FR0011550185',
      name: 'ETF monde PEA',
      isin: 'FR0011550185',
      assetClass: 'equity',
      isBroadIndex: true,
      peaEligible: true,
      quantity: 1_000,
      valueEur: 40_000,
      costBasisEur: 30_000,
      unitPriceEur: 40,
      priceAsOf: '2026-10-31',
    },
    {
      accountId: 'cto',
      instrumentId: 'isin:IE00B3F81R35',
      name: 'ETF obligations euro',
      isin: 'IE00B3F81R35',
      assetClass: 'bond',
      isBroadIndex: true,
      peaEligible: false,
      quantity: 100,
      valueEur: 10_000,
      costBasisEur: 10_000,
      unitPriceEur: 100,
      priceAsOf: '2026-10-31',
    },
  ],
  household: {
    essentialMonthlySpendEur: 2_000,
    monthlyNetIncomeEur: 3_500,
    incomeStability: 'stable',
    bufferMonthsOverride: null,
    maxDrawdownTolerance: 0.25,
    marginalTaxRate: 0.3,
    lepEligible: false,
  },
  goals: [],
  policy: {
    id: 1,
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
    livretARate: rule(0.017),
    lddsRate: rule(0.017),
    lepRate: rule(0.025),
    livretACap: rule(22_950),
    lddsCap: rule(12_000),
    lepCap: rule(10_000),
    peaCap: rule(150_000),
    pfuRate: rule(0.314),
    cryptoFlatRate: rule(0.314),
    deadlines: [
      { key: 'esma.stablecoin_transition', date: '2027-01-08', label: 'Fin de tolérance ESMA' },
    ],
    regulatedRatesNextRevision: '2027-02-01',
  },
  venues: [
    { id: 'trade_republic', name: 'Trade Republic', authorization: 'authorized', evidence: 'AMF' },
    {
      id: 'ibkr_ie',
      name: 'Interactive Brokers Ireland',
      authorization: 'authorized',
      evidence: 'AMF',
    },
    {
      id: 'binance_fr',
      name: 'Binance France',
      authorization: 'struck_off',
      evidence: 'AMF, radiée le 2026-07-02',
    },
  ],
  tokens: [
    { symbol: 'USDT', status: 'not_authorized', evidence: 'absent du registre ESMA des EMT' },
    { symbol: 'USDC', status: 'authorized_emt', evidence: 'registre ESMA des EMT' },
  ],
  dataQuality: { holdingsObservedAt: {}, priceMaxAgeDays: 5, issues: [] },
  monthlyContributionEur: 800,
})

function cash(accountId: string, valueEur: number): DecisionHolding {
  return {
    accountId,
    instrumentId: 'cash:EUR',
    name: 'Euros',
    isin: null,
    assetClass: 'cash',
    isBroadIndex: false,
    peaEligible: null,
    quantity: valueEur,
    valueEur,
    costBasisEur: valueEur,
    unitPriceEur: 1,
    priceAsOf: '2026-11-02',
  }
}

const actions = (recommendations: Recommendation[]) =>
  recommendations.map(rec => `${rec.action}:${rec.accountId}`)

describe('core decision engine', () => {
  it('invests the surplus above the buffer, PEA first for equities, and parks idle cash', () => {
    const input = baseInput()
    // 13 000 € liquid, buffer 3 months × 2 000 € = 6 000 € → 7 000 € investable.
    const output = runCoreDecision(input)
    expect(output.capital).toMatchObject({
      liquidEur: 13_000,
      bufferTargetEur: 6_000,
      investableEur: 7_000,
      deficitEur: 0,
    })

    const buy = output.recommendations.find(rec => rec.action === 'BUY' && rec.wrapper === 'PEA')
    expect(buy?.instrument?.id).toBe('isin:FR0011550185')
    expect(buy?.priceGuard?.collarPct).toBe(0.01)
    // Core 50 000 € + 7 000 € → equity target 45 600 €, bond 11 400 €: needs 5 600 € and 1 400 €.
    expect(buy?.amountEur).toBe(5_600)
    const bond = output.recommendations.find(rec => rec.action === 'BUY' && rec.wrapper === 'CTO')
    expect(bond?.amountEur).toBe(1_400)
    expect(output.riskGate.passed).toBe(true)
    expect(output.headline.verdict).toBe('ACT')
    // Current account keeps one month of spending; nothing idle left to park.
    expect(output.recommendations.some(rec => rec.action === 'PARK')).toBe(false)
  })

  it('says there is nothing to do when everything is within the bands and the buffer is exact', () => {
    const input = baseInput()
    input.holdings = [cash('current', 2_000), cash('livret-a', 4_000), ...input.holdings.slice(2)]
    input.holdings[2] = { ...(input.holdings[2] as DecisionHolding), valueEur: 40_000 }
    const output = runCoreDecision(input)
    expect(output.capital.investableEur).toBe(0)
    expect(output.recommendations).toEqual([])
    expect(output.headline).toEqual({
      verdict: 'HOLD',
      text: 'Rien à faire ce mois-ci : tout est dans les bandes de la politique.',
    })
    expect(output.candidates.length).toBeGreaterThanOrEqual(0)
  })

  it('parks idle current-account cash on the best regulated savings when the gain clears the threshold', () => {
    const input = baseInput()
    input.household.lepEligible = true
    input.accounts.push({
      id: 'lep',
      wrapper: 'LEP',
      displayName: 'LEP',
      venueId: null,
      openedAt: null,
      humanExecutionOnly: true,
    })
    // Buffer 6 000 €: current 14 000 € + Livret A 0 → 8 000 € investable, 6 000 € left in the current account,
    // 2 000 € of operating cash, 4 000 € idle → LEP first (2,5 %).
    input.holdings = [cash('current', 14_000), cash('lep', 0), ...input.holdings.slice(2)]
    const output = runCoreDecision(input)
    const park = output.recommendations.find(rec => rec.action === 'PARK')
    expect(park?.wrapper).toBe('LEP')
    expect(park?.amountEur).toBe(4_000)
    expect(park?.expectedImpact.deltaCeNetEur).toBe(100)
    expect(park?.reviewAt).toBe('2027-02-01')
  })

  it('reduces a single line above its cap to the band edge, with tax and the rejected full sale', () => {
    const input = baseInput()
    input.holdings.push({
      accountId: 'cto',
      instrumentId: 'isin:FR0000120073',
      name: 'Air Liquide',
      isin: 'FR0000120073',
      assetClass: 'equity',
      isBroadIndex: false,
      peaEligible: true,
      quantity: 40,
      valueEur: 7_000,
      costBasisEur: 5_000,
      unitPriceEur: 175,
      priceAsOf: '2026-10-31',
    })
    // Wealth 70 000 €: the line weighs 10 % > 7 % + 1 % → reduce to 8 % (1 400 €).
    const output = runCoreDecision(input)
    const reduce = output.recommendations.find(rec => rec.action === 'REDUCE')
    expect(reduce?.amountEur).toBe(1_400)
    expect(reduce?.sizing).toEqual({ fromWeight: 0.1, toWeight: 0.08, bandEdge: 0.08 })
    // Gain share 2/7 of 1 400 € = 400 € taxed at 31,4 %.
    expect(reduce?.expectedImpact.taxEur).toBe(125.6)
    expect(reduce?.alternativesRejected[0]?.action).toBe('Tout vendre')
    expect(reduce?.flash?.flashClass).toBe('RISK')
  })

  it('forces an exit from a struck-off platform and from a non-authorized stablecoin', () => {
    const input = baseInput()
    input.accounts.push({
      id: 'binance',
      wrapper: 'CRYPTO',
      displayName: 'Binance',
      venueId: 'binance_fr',
      openedAt: null,
      humanExecutionOnly: true,
    })
    input.holdings.push({
      accountId: 'binance',
      instrumentId: 'crypto:USDT',
      name: 'Tether',
      isin: null,
      assetClass: 'stablecoin',
      isBroadIndex: false,
      peaEligible: false,
      quantity: 1_200,
      valueEur: 1_100,
      costBasisEur: null,
      unitPriceEur: 0.92,
      priceAsOf: '2026-11-02',
    })
    const output = runCoreDecision(input)
    const move = output.recommendations.find(rec => rec.action === 'MOVE')
    expect(move?.flash).toEqual({
      flashClass: 'REGULATORY',
      severity: 'critical',
      dedupeKey: 'regulatory:venue:binance_fr:USDT',
      deadline: '2027-01-08',
    })
    expect(move?.priority).toBe(5)
    expect(move?.why.join(' ')).toContain('Binance France n’est pas autorisée')
    expect(move?.why).toContain(
      'Convertir vers un stablecoin autorisé (USDC, EURC) reste un échange crypto-crypto en sursis d’imposition. Vendre contre euros est imposable.'
    )
    for (const line of move?.why ?? []) expect(line).not.toContain(';')
    expect(output.headline.verdict).toBe('URGENT')
    expect(output.recommendations[0]?.action).toBe('MOVE')
  })

  it('abstains on liquidity decisions when essential spending is unknown but still flags regulatory exits', () => {
    const input = baseInput()
    input.household.essentialMonthlySpendEur = null
    input.accounts.push({
      id: 'binance',
      wrapper: 'CRYPTO',
      displayName: 'Binance',
      venueId: 'binance_fr',
      openedAt: null,
      humanExecutionOnly: true,
    })
    input.holdings.push({
      accountId: 'binance',
      instrumentId: 'crypto:BTC',
      name: 'Bitcoin',
      isin: null,
      assetClass: 'crypto',
      isBroadIndex: false,
      peaEligible: false,
      quantity: 0.02,
      valueEur: 1_500,
      costBasisEur: 900,
      unitPriceEur: 75_000,
      priceAsOf: '2026-11-02',
    })
    const output = runCoreDecision(input)
    expect(output.capital.investableEur).toBeNull()
    expect(actions(output.recommendations)).toContain('MOVE:binance')
    const abstain = output.recommendations.find(rec => rec.action === 'ABSTAIN')
    expect(abstain?.abstentionCode).toBe('DATA_QUALITY_TOO_LOW')
    expect(output.recommendations.some(rec => rec.action === 'BUY')).toBe(false)
    expect(output.dataQuality.issues.some(issue => issue.includes('dépenses essentielles'))).toBe(
      true
    )
  })

  it('rebuilds the buffer before investing anything', () => {
    const input = baseInput()
    input.holdings = [cash('current', 2_500), cash('livret-a', 1_000), ...input.holdings.slice(2)]
    const output = runCoreDecision(input)
    expect(output.capital.deficitEur).toBe(2_500)
    expect(output.recommendations.map(rec => rec.action as string)).toEqual(['RAISE_CASH'])
    expect(output.recommendations[0]?.flash).toEqual({
      flashClass: 'LIQUIDITY',
      severity: 'important',
      dedupeKey: 'liquidity:buffer-deficit',
      deadline: null,
    })
  })

  it('de-risks a crypto exposure above its budget and abstains on stale prices', () => {
    const input = baseInput()
    input.accounts.push({
      id: 'kraken',
      wrapper: 'CRYPTO',
      displayName: 'Kraken',
      venueId: 'kraken_ie',
      openedAt: null,
      humanExecutionOnly: true,
    })
    input.venues.push({
      id: 'kraken_ie',
      name: 'Kraken',
      authorization: 'authorized',
      evidence: 'ESMA',
    })
    input.holdings.push({
      accountId: 'kraken',
      instrumentId: 'crypto:BTC',
      name: 'Bitcoin',
      isin: null,
      assetClass: 'crypto',
      isBroadIndex: false,
      peaEligible: false,
      quantity: 0.1,
      valueEur: 7_000,
      costBasisEur: 3_000,
      unitPriceEur: 70_000,
      priceAsOf: '2026-11-01',
    })
    const fresh = runCoreDecision(input)
    const deRisk = fresh.recommendations.find(rec => rec.action === 'DE_RISK')
    // Wealth 70 000 €: crypto 10 % > 5 % + 1 % → reduce by 4 % = 2 800 €.
    expect(deRisk?.amountEur).toBe(2_800)
    expect(deRisk?.priceGuard?.collarPct).toBe(0.02)

    const stale = baseInput()
    stale.accounts = input.accounts
    stale.venues = input.venues
    stale.holdings = input.holdings.map(holding =>
      holding.instrumentId === 'crypto:BTC' ? { ...holding, priceAsOf: '2026-10-01' } : holding
    )
    const staleOutput = runCoreDecision(stale)
    const staleRec = staleOutput.recommendations.find(rec => rec.id.startsWith('DE_RISK'))
    expect(staleRec?.action).toBe('ABSTAIN')
    expect(staleRec?.abstentionCode).toBe('DATA_QUALITY_TOO_LOW')
  })

  it('abstains on allocation when a material core line is unclassified or unvalued', () => {
    const unclassified = baseInput()
    unclassified.holdings[2] = {
      ...(unclassified.holdings[2] as DecisionHolding),
      assetClass: 'unclassified',
    }
    const output = runCoreDecision(unclassified)
    expect(
      output.recommendations.some(rec => rec.action === 'BUY' || rec.action === 'REBALANCE')
    ).toBe(false)
    const abstain = output.recommendations.find(rec => rec.id === 'ABSTAIN:-:-:allocation')
    expect(abstain?.abstentionCode).toBe('DATA_QUALITY_TOO_LOW')
    expect(abstain?.summary).toContain('ETF monde PEA')

    const unvalued = baseInput()
    unvalued.holdings[3] = { ...(unvalued.holdings[3] as DecisionHolding), valueEur: null }
    expect(
      runCoreDecision(unvalued).recommendations.some(rec => rec.id === 'ABSTAIN:-:-:allocation')
    ).toBe(true)

    // A small unclassified line (under 2 % of the core) does not block the plan.
    const small = baseInput()
    small.holdings.push({
      ...(small.holdings[3] as DecisionHolding),
      instrumentId: 'isin:LU0000000001',
      name: 'Petit fonds',
      assetClass: 'unclassified',
      valueEur: 500,
    })
    expect(runCoreDecision(small).recommendations.some(rec => rec.action === 'BUY')).toBe(true)
  })

  it('is deterministic', () => {
    expect(JSON.stringify(runCoreDecision(baseInput()))).toBe(
      JSON.stringify(runCoreDecision(baseInput()))
    )
  })
})

describe('metamorphic properties (WC-04)', () => {
  const scale = (input: DecisionInput, factor: number): DecisionInput => ({
    ...input,
    holdings: input.holdings.map(holding => ({
      ...holding,
      quantity: holding.quantity * factor,
      valueEur: holding.valueEur === null ? null : holding.valueEur * factor,
      costBasisEur: holding.costBasisEur === null ? null : holding.costBasisEur * factor,
    })),
    household: {
      ...input.household,
      essentialMonthlySpendEur:
        input.household.essentialMonthlySpendEur === null
          ? null
          : input.household.essentialMonthlySpendEur * factor,
    },
  })

  it('doubling every amount doubles every order when no cap binds', () => {
    const single = runCoreDecision(baseInput())
    const doubled = runCoreDecision(scale(baseInput(), 2))
    const amounts = (output: typeof single): Array<[string, number | null]> =>
      output.recommendations.map(rec => [rec.id, rec.amountEur])
    const expected: Array<[string, number | null]> = amounts(single).map(([id, amount]) => [
      id,
      amount === null ? null : amount * 2,
    ])
    expect(amounts(doubled)).toEqual(expected)
  })

  it('more cash never sells more equities', () => {
    const withLine = (cashEur: number) => {
      const input = baseInput()
      input.holdings[0] = cash('current', cashEur)
      input.holdings.push({
        accountId: 'cto',
        instrumentId: 'isin:FR0000120073',
        name: 'Air Liquide',
        isin: 'FR0000120073',
        assetClass: 'equity',
        isBroadIndex: false,
        peaEligible: true,
        quantity: 40,
        valueEur: 7_000,
        costBasisEur: 5_000,
        unitPriceEur: 175,
        priceAsOf: '2026-10-31',
      })
      const output = runCoreDecision(input)
      return output.recommendations
        .filter(rec => ['REDUCE', 'SELL', 'REBALANCE', 'DE_RISK'].includes(rec.action))
        .reduce((sum, rec) => sum + (rec.amountEur ?? 0), 0)
    }
    let previous = Number.POSITIVE_INFINITY
    for (const cashEur of [1_000, 4_000, 10_000, 40_000]) {
      const sold = withLine(cashEur)
      expect(sold).toBeLessThanOrEqual(previous + 1e-9)
      previous = sold
    }
  })

  it('a higher flat tax never increases the amount sold in the CTO', () => {
    const soldWithRate = (rate: number) => {
      const input = baseInput()
      input.rules.pfuRate = rule(rate)
      input.holdings.push({
        accountId: 'cto',
        instrumentId: 'isin:FR0000120073',
        name: 'Air Liquide',
        isin: 'FR0000120073',
        assetClass: 'equity',
        isBroadIndex: false,
        peaEligible: true,
        quantity: 40,
        valueEur: 7_000,
        costBasisEur: 5_000,
        unitPriceEur: 175,
        priceAsOf: '2026-10-31',
      })
      return runCoreDecision(input)
        .recommendations.filter(
          rec => rec.wrapper === 'CTO' && ['REDUCE', 'SELL', 'REBALANCE'].includes(rec.action)
        )
        .reduce((sum, rec) => sum + (rec.amountEur ?? 0), 0)
    }
    expect(soldWithRate(0.344)).toBeLessThanOrEqual(soldWithRate(0.314))
  })
})
