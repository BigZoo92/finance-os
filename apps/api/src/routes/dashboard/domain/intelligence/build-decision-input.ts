import type { DecisionRepository } from '@finance-os/db/decision'
import type { ClassificationRow, LedgerRepository } from '@finance-os/db/ledger'
import type {
  AssetClass,
  DecisionAccount,
  DecisionGoal,
  DecisionHolding,
  DecisionInput,
  PolicyInput,
  RulesInput,
  RuleValue,
  TokenStatus,
  VenueStatus,
} from '@finance-os/finance-engine/decision'
import {
  FRENCH_TAX_RULES_2026,
  resolveRule,
  TaxRuleResolutionError,
} from '@finance-os/finance-engine/tax'

/**
 * Builds the point-in-time decision snapshot from the ledger: what was held
 * at `asOf` as known at `knownAt`, valued in EUR with the prices and FX
 * rates known then. Unknown values stay null; the engine abstains on them.
 */

export const RULE_KEYS = {
  livretARate: 'fr.savings.livret_a.rate',
  lddsRate: 'fr.savings.ldds.rate',
  lepRate: 'fr.savings.lep.rate',
  livretACap: 'fr.savings.livret_a.cap',
  lddsCap: 'fr.savings.ldds.cap',
  lepCap: 'fr.savings.lep.cap',
  peaCap: 'fr.pea.cap',
  nextRevision: 'fr.savings.regulated_rates.next_revision',
} as const

const TAX_RULES_MAX_AGE_DAYS = 365

/**
 * Tax rates come from the code-versioned French tax rule set (dated, sourced,
 * verified), the same one that prices sales; only savings rates, caps and
 * calendar deadlines live in the rules table. Null when no version is in force.
 */
const flatTaxRate = (
  asOf: string,
  incomeKey: 'pfu.incomeTaxRate' | 'crypto.incomeTaxRate'
): RuleValue<number> | null => {
  try {
    const income = resolveRule(FRENCH_TAX_RULES_2026, incomeKey, asOf)
    const levies = resolveRule(FRENCH_TAX_RULES_2026, 'socialLevies.patrimoine', asOf)
    const verifiedAt = [income.verifiedAt, levies.verifiedAt].sort()[0] ?? asOf
    const ageDays = (Date.parse(asOf) - Date.parse(verifiedAt)) / 86_400_000
    return {
      value: Math.round((income.value + levies.value) * 1e4) / 1e4,
      stale: ageDays > TAX_RULES_MAX_AGE_DAYS,
      source: income.sourceUrl,
    }
  } catch (error) {
    if (error instanceof TaxRuleResolutionError) return null
    throw error
  }
}

/** Owner-default policy used only until the owner approves one (flagged as such). */
export const SEED_POLICY: PolicyInput = {
  id: null,
  coreTargets: { equity: 0.8, bond: 0.2 },
  bands: { equity: 0.05, bond: 0.05 },
  singleLineCap: 0.07,
  singleLineBand: 0.01,
  cryptoCap: 0.05,
  satelliteCap: 0,
  minActionGainEur: 20,
  approvedBy: 'seed',
}

export type BuildDecisionInputDeps = {
  ledger: Pick<
    LedgerRepository,
    | 'listAccounts'
    | 'holdingsAsOf'
    | 'pricesAsOf'
    | 'fxRateAsOf'
    | 'getInstruments'
    | 'classificationsAsOf'
  >
  decision: Pick<
    DecisionRepository,
    'rulesInForce' | 'policyAsOf' | 'householdProfileAsOf' | 'listVenues'
  >
  listGoals: () => Promise<DecisionGoal[]>
  /** Regulatory status of venues and stablecoins from the latest register snapshots. */
  evaluateRegulatoryStatus: (input: {
    knownAt: Date
    venueIds: string[]
    symbols: string[]
  }) => Promise<{
    venues: VenueStatus[]
    tokens: TokenStatus[]
  }>
}

/**
 * Dated owner goals in EUR. The emergency-fund goal is the buffer the engine
 * already computes from essential spending, so it is not reserved twice.
 */
export const toDecisionGoals = (
  rows: Array<{
    id: number
    name: string
    goalType: string
    currency: string
    targetAmount: string
    currentAmount: string
    targetDate: string | null
    archivedAt: Date | null
  }>
): DecisionGoal[] =>
  rows
    .filter(
      row =>
        row.archivedAt === null &&
        row.goalType !== 'emergency_fund' &&
        row.currency.toUpperCase() === 'EUR'
    )
    .map(row => ({
      id: String(row.id),
      name: row.name,
      targetAmountEur: Number(row.targetAmount),
      currentAmountEur: Number(row.currentAmount),
      targetDate: row.targetDate,
    }))

const KIND_TO_CLASS: Record<string, AssetClass> = {
  equity: 'equity',
  bond: 'bond',
  crypto: 'crypto',
  stablecoin: 'stablecoin',
  cash: 'cash',
  euro_fund: 'euro_fund',
}

export type ResolvedClassification = {
  assetClass: AssetClass
  isBroadIndex: boolean
  peaEligible: boolean | null
  source: 'owner' | 'provider' | 'seed' | 'inferred'
}

/**
 * Classification the engine uses for an instrument: a declaration in force
 * (owner first) over provider metadata over the instrument kind. An ETF or a
 * fund without a declared class stays `unclassified`: it could hold bonds.
 */
export const resolveInstrumentClassification = (input: {
  kind: string
  metadata: Record<string, unknown> | null
  peaEligible: boolean | null
  classification: ClassificationRow | undefined
}): ResolvedClassification => {
  const { kind, metadata, classification } = input
  const declaredClass = metadata?.assetClass
  const declaredBroad = metadata?.isBroadIndex
  const metadataClass =
    typeof declaredClass === 'string' && declaredClass.length > 0
      ? (declaredClass as AssetClass)
      : null
  // Funds and ETFs are diversified by default; a single stock is not.
  const inferredBroad = kind === 'etf' || kind === 'fund' || kind === 'euro_fund'
  return {
    assetClass:
      classification?.assetClass ?? metadataClass ?? KIND_TO_CLASS[kind] ?? 'unclassified',
    isBroadIndex:
      classification?.isBroadIndex ??
      (typeof declaredBroad === 'boolean' ? declaredBroad : inferredBroad),
    peaEligible: classification?.peaEligible ?? input.peaEligible,
    source: classification?.source ?? (metadataClass ? 'provider' : 'inferred'),
  }
}

const ruleNumber = (value: unknown, field: 'rate' | 'amount'): number | null => {
  if (typeof value === 'number') return value
  if (value && typeof value === 'object' && field in value) {
    const candidate = (value as Record<string, unknown>)[field]
    return typeof candidate === 'number' ? candidate : null
  }
  return null
}

export const buildDecisionInput = async (
  deps: BuildDecisionInputDeps,
  input: { asOf: Date; knownAt: Date; decidedAt: Date; monthlyContributionEur?: number | null }
): Promise<DecisionInput> => {
  const asOfDate = input.asOf.toISOString().slice(0, 10)
  const [ledgerAccounts, holdings, rules, policyRow, profile, venueRows, goals] = await Promise.all(
    [
      deps.ledger.listAccounts(),
      deps.ledger.holdingsAsOf({ asOf: input.asOf, knownAt: input.knownAt }),
      deps.decision.rulesInForce({
        date: asOfDate,
        knownAt: input.knownAt,
        includeProposed: false,
      }),
      deps.decision.policyAsOf({ date: asOfDate, knownAt: input.knownAt }),
      deps.decision.householdProfileAsOf({ date: asOfDate, knownAt: input.knownAt }),
      deps.decision.listVenues(),
      deps.listGoals(),
    ]
  )

  // An account closed on or before `asOf` is gone (a retired manual asset
  // must not stay a parking target); a later closing keeps it for replays.
  const accounts: DecisionAccount[] = ledgerAccounts
    .filter(account => account.closedAt === null || account.closedAt > asOfDate)
    .map(account => ({
      id: account.id,
      wrapper: account.wrapper,
      displayName: account.displayName,
      venueId: account.venueId,
      openedAt: account.openedAt,
      // No automated execution exists: every order is placed by the owner.
      humanExecutionOnly: true,
    }))
  const openAccountIds = new Set(accounts.map(account => account.id))

  const lines = holdings
    .filter(holding => openAccountIds.has(holding.accountId))
    .flatMap(holding =>
      holding.lines.map(line => ({
        ...line,
        accountId: holding.accountId,
        observedAt: holding.observedAt,
      }))
    )
  const instrumentIds = [...new Set(lines.map(line => line.instrumentId))]
  const [instruments, prices, classifications] = await Promise.all([
    deps.ledger.getInstruments(instrumentIds),
    deps.ledger.pricesAsOf({ asOf: input.asOf, knownAt: input.knownAt, instrumentIds }),
    deps.ledger.classificationsAsOf({ asOf: input.asOf, knownAt: input.knownAt, instrumentIds }),
  ])
  const instrumentsById = new Map(instruments.map(instrument => [instrument.id, instrument]))

  const fxCache = new Map<string, number | null>()
  const toEur = async (amount: number, currency: string): Promise<number | null> => {
    const upper = currency.toUpperCase()
    if (upper === 'EUR') return amount
    if (!fxCache.has(upper)) {
      const fx = await deps.ledger.fxRateAsOf({
        baseCurrency: 'EUR',
        quoteCurrency: upper,
        date: asOfDate,
        knownAt: input.knownAt,
      })
      fxCache.set(upper, fx ? Number(fx.rate) : null)
    }
    const rate = fxCache.get(upper)
    return rate && rate > 0 ? amount / rate : null
  }

  const decisionHoldings: DecisionHolding[] = []
  for (const line of lines) {
    const instrument = instrumentsById.get(line.instrumentId)
    const kind = instrument?.kind ?? 'other'
    const metadata = instrument?.metadata ?? null
    const resolved = resolveInstrumentClassification({
      kind,
      metadata,
      peaEligible: instrument?.peaEligible ?? null,
      classification: classifications.get(line.instrumentId),
    })
    const quantity = Number(line.quantity)
    let valueEur: number | null = null
    let unitPriceEur: number | null = null
    let priceAsOf: string | null = null
    if (kind === 'cash') {
      const currency = line.instrumentId.startsWith('cash:')
        ? line.instrumentId.slice(5)
        : (instrument?.currency ?? 'EUR')
      valueEur = await toEur(quantity, currency)
      unitPriceEur = valueEur === null || quantity === 0 ? null : valueEur / quantity
      priceAsOf = line.observedAt.toISOString().slice(0, 10)
    } else {
      const price = prices.get(line.instrumentId)
      if (price) {
        const priceEur = await toEur(Number(price.value), price.currency)
        if (priceEur !== null) {
          unitPriceEur = priceEur
          valueEur = priceEur * quantity
          priceAsOf = price.priceAt.toISOString().slice(0, 10)
        }
      }
      if (valueEur === null && line.marketValue !== null && line.marketValueCurrency) {
        valueEur = await toEur(Number(line.marketValue), line.marketValueCurrency)
        unitPriceEur = valueEur === null || quantity === 0 ? null : valueEur / quantity
        priceAsOf = line.observedAt.toISOString().slice(0, 10)
      }
    }
    const costBasisEur =
      line.costBasis !== null && line.costBasisCurrency
        ? await toEur(Number(line.costBasis), line.costBasisCurrency)
        : null
    decisionHoldings.push({
      accountId: line.accountId,
      instrumentId: line.instrumentId,
      name: instrument?.name ?? line.instrumentId,
      isin: instrument?.isin ?? null,
      assetClass: resolved.assetClass,
      isBroadIndex: resolved.isBroadIndex,
      peaEligible: resolved.peaEligible,
      classificationSource: resolved.source,
      quantity,
      valueEur: valueEur === null ? null : Math.round(valueEur * 100) / 100,
      costBasisEur: costBasisEur === null ? null : Math.round(costBasisEur * 100) / 100,
      unitPriceEur,
      priceAsOf,
    })
  }

  const ruleByKey = new Map(rules.map(rule => [rule.ruleKey, rule]))
  const pick = (key: string, field: 'rate' | 'amount'): RuleValue<number> | null => {
    const rule = ruleByKey.get(key)
    if (!rule) return null
    const value = ruleNumber(rule.value, field)
    return value === null ? null : { value, stale: rule.stale, source: rule.sourceUrl }
  }
  const nextRevision = ruleByKey.get(RULE_KEYS.nextRevision)
  const deadlines = rules
    .filter(rule => rule.domain === 'calendar' && rule.ruleKey !== RULE_KEYS.nextRevision)
    .flatMap(rule => {
      const date =
        rule.value && typeof rule.value === 'object'
          ? (rule.value as Record<string, unknown>).date
          : null
      return typeof date === 'string' ? [{ key: rule.ruleKey, date, label: rule.ruleKey }] : []
    })
  const rulesInput: RulesInput = {
    livretARate: pick(RULE_KEYS.livretARate, 'rate'),
    lddsRate: pick(RULE_KEYS.lddsRate, 'rate'),
    lepRate: pick(RULE_KEYS.lepRate, 'rate'),
    livretACap: pick(RULE_KEYS.livretACap, 'amount'),
    lddsCap: pick(RULE_KEYS.lddsCap, 'amount'),
    lepCap: pick(RULE_KEYS.lepCap, 'amount'),
    peaCap: pick(RULE_KEYS.peaCap, 'amount'),
    pfuRate: flatTaxRate(asOfDate, 'pfu.incomeTaxRate'),
    cryptoFlatRate: flatTaxRate(asOfDate, 'crypto.incomeTaxRate'),
    deadlines,
    regulatedRatesNextRevision:
      nextRevision && nextRevision.value && typeof nextRevision.value === 'object'
        ? (((nextRevision.value as Record<string, unknown>).date as string | undefined) ?? null)
        : null,
  }

  const policy: PolicyInput = policyRow
    ? { id: policyRow.id, ...policyRow.definition, approvedBy: policyRow.approvedBy }
    : SEED_POLICY

  const symbols = decisionHoldings
    .filter(holding => holding.instrumentId.startsWith('crypto:'))
    .map(holding => holding.instrumentId.slice('crypto:'.length))
  const venueIds = [
    ...new Set(accounts.flatMap(account => (account.venueId ? [account.venueId] : []))),
  ]
  const regulatory = await deps.evaluateRegulatoryStatus({
    knownAt: input.knownAt,
    venueIds,
    symbols,
  })
  const knownVenueIds = new Set(regulatory.venues.map(venue => venue.id))
  const venues: VenueStatus[] = [
    ...regulatory.venues,
    ...venueRows
      .filter(venue => venueIds.includes(venue.id) && !knownVenueIds.has(venue.id))
      .map(venue => ({
        id: venue.id,
        name: venue.name,
        authorization: 'unknown' as const,
        evidence: null,
      })),
  ]

  const holdingsObservedAt = Object.fromEntries(
    holdings.map(holding => [holding.accountId, holding.observedAt.toISOString().slice(0, 10)])
  )
  const issues: string[] = []
  for (const account of accounts) {
    if (!(account.id in holdingsObservedAt))
      issues.push(`aucun relevé complet pour ${account.displayName}`)
  }

  return {
    asOf: asOfDate,
    decidedAt: input.decidedAt.toISOString(),
    knowledgeWatermark: input.knownAt.toISOString(),
    accounts,
    holdings: decisionHoldings.sort(
      (left, right) =>
        left.accountId.localeCompare(right.accountId) ||
        left.instrumentId.localeCompare(right.instrumentId)
    ),
    household: {
      essentialMonthlySpendEur: profile?.essentialMonthlySpend
        ? Number(profile.essentialMonthlySpend)
        : null,
      monthlyNetIncomeEur: profile?.monthlyNetIncome ? Number(profile.monthlyNetIncome) : null,
      incomeStability: profile?.incomeStability ?? null,
      bufferMonthsOverride: profile?.bufferMonthsOverride
        ? Number(profile.bufferMonthsOverride)
        : null,
      maxDrawdownTolerance: profile?.maxDrawdownTolerance
        ? Number(profile.maxDrawdownTolerance)
        : null,
      marginalTaxRate: profile?.marginalTaxRate ? Number(profile.marginalTaxRate) : null,
      lepEligible: profile?.lepEligible ?? null,
    },
    goals,
    policy,
    rules: rulesInput,
    venues: venues.sort((left, right) => left.id.localeCompare(right.id)),
    tokens: regulatory.tokens,
    dataQuality: { holdingsObservedAt, priceMaxAgeDays: 5, issues },
    monthlyContributionEur: input.monthlyContributionEur ?? null,
  }
}
