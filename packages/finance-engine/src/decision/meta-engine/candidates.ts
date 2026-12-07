import { ENGINE_ASSUMPTIONS } from '../assumptions'
import type { DecisionAccount, DecisionHolding, Recommendation, Wrapper } from '../types'
import type {
  Candidate,
  CandidateKind,
  MetaDecisionInput,
  PrimitiveAction,
  SatelliteSignal,
} from './types'

/**
 * CandidateSet builder. Every candidate is built before any is selected:
 * the baseline (DO_NOTHING), the Wealth Core's own proposals, and the
 * alternatives the core never compared — keeping the cash, parking it,
 * half or staged plans, another wrapper for the same exposure, holding a
 * line instead of selling it, and satellite ideas (shadow until promoted).
 * Candidates of one resource exclude each other.
 */

export const EURO_FUND_INSTRUMENT = 'synthetic:euro_fund'
const LIQUID_WRAPPERS: readonly Wrapper[] = ['CURRENT', 'LIVRET_A', 'LDDS', 'LEP', 'SAVINGS_OTHER']
const SALE_ACTIONS = new Set(['REDUCE', 'SELL', 'REBALANCE', 'DE_RISK', 'MOVE', 'RAISE_CASH'])
const BUY_ACTIONS = new Set(['CONTRIBUTE', 'BUY', 'ADD'])
/** Virtual accounts the household may open (a LEP it is eligible for). */
export const virtualAccountId = (wrapper: Wrapper) => `virtual:${wrapper}`

const isCash = (holding: DecisionHolding) =>
  holding.assetClass === 'cash' || holding.instrumentId.startsWith('cash:')

export type StatePosition = {
  accountId: string
  instrumentId: string
  valueEur: number
  costBasisEur: number
}

export type PortfolioState = {
  readonly positions: StatePosition[]
  readonly cash: Map<string, number>
}

/** The household as it stands (DO_NOTHING): positions and cash per account. */
export const baselineState = (
  input: MetaDecisionInput,
  accounts: readonly DecisionAccount[]
): { state: PortfolioState; issues: string[] } => {
  const cash = new Map<string, number>(accounts.map(account => [account.id, 0]))
  const positions: StatePosition[] = []
  const issues: string[] = []
  for (const holding of input.core.input.holdings) {
    if (holding.valueEur === null) {
      issues.push(`ligne non valorisée exclue du scénario : ${holding.name}`)
      continue
    }
    if (isCash(holding)) {
      cash.set(holding.accountId, (cash.get(holding.accountId) ?? 0) + holding.valueEur)
      continue
    }
    positions.push({
      accountId: holding.accountId,
      instrumentId:
        holding.assetClass === 'euro_fund' ? EURO_FUND_INSTRUMENT : holding.instrumentId,
      valueEur: holding.valueEur,
      // An unknown cost basis is taken at the current value: no latent gain is invented.
      costBasisEur: holding.costBasisEur ?? holding.valueEur,
    })
  }
  return { state: { positions, cash }, issues }
}

export const cloneState = (state: PortfolioState): PortfolioState => ({
  positions: state.positions.map(position => ({ ...position })),
  cash: new Map(state.cash),
})

const take = (state: PortfolioState, accountId: string, amount: number) => {
  state.cash.set(accountId, (state.cash.get(accountId) ?? 0) - amount)
}

/** Applies primitives to a state; returns the shortfalls it met (a buy beyond the funding cash). */
export const applyPrimitives = (state: PortfolioState, primitives: readonly PrimitiveAction[]) => {
  const problems: string[] = []
  for (const primitive of primitives) {
    if (BUY_ACTIONS.has(primitive.action) && primitive.instrumentId) {
      if (primitive.fundingAccountId) {
        const available = state.cash.get(primitive.fundingAccountId) ?? 0
        if (available + 1e-6 < primitive.amountEur)
          problems.push(`financement insuffisant sur ${primitive.fundingAccountId}`)
        take(state, primitive.fundingAccountId, primitive.amountEur)
      }
      const existing = state.positions.find(
        position =>
          position.accountId === primitive.accountId &&
          position.instrumentId === primitive.instrumentId
      )
      if (existing) {
        existing.valueEur += primitive.amountEur
        existing.costBasisEur += primitive.amountEur
      } else {
        state.positions.push({
          accountId: primitive.accountId,
          instrumentId: primitive.instrumentId,
          valueEur: primitive.amountEur,
          costBasisEur: primitive.amountEur,
        })
      }
    } else if (primitive.action === 'PARK') {
      if (primitive.fundingAccountId) take(state, primitive.fundingAccountId, primitive.amountEur)
      state.cash.set(
        primitive.accountId,
        (state.cash.get(primitive.accountId) ?? 0) + primitive.amountEur
      )
    } else if (SALE_ACTIONS.has(primitive.action) && primitive.instrumentId) {
      const position = state.positions.find(
        item =>
          item.accountId === primitive.accountId && item.instrumentId === primitive.instrumentId
      )
      if (!position || position.valueEur <= 0) {
        problems.push(`rien à vendre : ${primitive.instrumentId}`)
        continue
      }
      const amount = Math.min(primitive.amountEur, position.valueEur)
      const fraction = amount / position.valueEur
      position.costBasisEur -= position.costBasisEur * fraction
      position.valueEur -= amount
      // Proceeds land where the primitive sends them (fundingAccountId reused as destination for a sale).
      const destination = primitive.fundingAccountId ?? primitive.accountId
      state.cash.set(destination, (state.cash.get(destination) ?? 0) + amount)
    }
  }
  return problems
}

// ---------------------------------------------------------------------------
// Candidate generation
// ---------------------------------------------------------------------------

type Context = {
  readonly input: MetaDecisionInput
  readonly accounts: readonly DecisionAccount[]
  readonly baseline: PortfolioState
}

const accountOf = (context: Context, id: string | null) =>
  context.accounts.find(account => account.id === id) ?? null

/** Liquid accounts in the order money is taken from them: lowest yield first. */
const fundingOrder = (context: Context) => {
  const rate = (wrapper: Wrapper) => {
    const rules = context.input.core.input.rules
    if (wrapper === 'LIVRET_A') return rules.livretARate?.value ?? 0
    if (wrapper === 'LDDS') return rules.lddsRate?.value ?? 0
    if (wrapper === 'LEP') return rules.lepRate?.value ?? 0
    return 0
  }
  return context.accounts
    .filter(account => LIQUID_WRAPPERS.includes(account.wrapper))
    .sort((a, b) => rate(a.wrapper) - rate(b.wrapper) || (a.id < b.id ? -1 : 1))
}

/** Cash the current account keeps for day-to-day spending (the core's operating months). */
const operatingCash = (context: Context) =>
  (context.input.core.input.household.essentialMonthlySpendEur ?? 0) *
  ENGINE_ASSUMPTIONS.operatingCashMonths

/** Splits an amount over liquid accounts (lowest yield first), leaving the operating cash on the current account. */
const fundFromLiquid = (context: Context, amount: number, cash: Map<string, number>) => {
  const sources: Array<{ accountId: string; amount: number }> = []
  let remaining = amount
  for (const account of fundingOrder(context)) {
    if (remaining <= 0.005) break
    const reserve = account.wrapper === 'CURRENT' ? operatingCash(context) : 0
    const available = Math.max(0, (cash.get(account.id) ?? 0) - reserve)
    const used = Math.min(available, remaining)
    if (used > 0.005) {
      sources.push({ accountId: account.id, amount: used })
      cash.set(account.id, (cash.get(account.id) ?? 0) - used)
      remaining -= used
    }
  }
  return { sources, unfunded: Math.max(0, remaining) }
}

const vehicleFor = (context: Context, wrapper: Wrapper, assetClass: string, accountId: string) => {
  // An existing line of the class in the account first, then the catalogue.
  const existing = context.input.core.input.holdings.find(
    holding =>
      holding.accountId === accountId &&
      holding.assetClass === assetClass &&
      holding.valueEur !== null &&
      !isCash(holding)
  )
  if (existing) return { instrumentId: existing.instrumentId, name: existing.name }
  const vehicle = context.input.vehicles.find(
    item =>
      item.assetClass === assetClass &&
      item.wrappers.includes(wrapper) &&
      (wrapper !== 'PEA' || item.peaEligible)
  )
  return vehicle ? { instrumentId: vehicle.instrumentId, name: vehicle.name } : null
}

const buyPrimitives = (
  context: Context,
  cash: Map<string, number>,
  target: { accountId: string; wrapper: Wrapper; instrumentId: string; name: string },
  amount: number,
  book: 'core' | 'satellite',
  timing: PrimitiveAction['timing']
): { primitives: PrimitiveAction[]; unfunded: number } => {
  const { sources, unfunded } = fundFromLiquid(context, amount, cash)
  return {
    primitives: sources.map(source => ({
      action: 'BUY',
      book,
      instrumentId: target.instrumentId,
      instrumentName: target.name,
      accountId: target.accountId,
      wrapper: target.wrapper,
      fundingAccountId: source.accountId,
      amountEur: source.amount,
      timing,
      opensAccount: false,
    })),
    unfunded,
  }
}

/** The defensive ladder for an amount: LEP (if eligible), Livret A, LDDS up to their caps. */
const parkPrimitives = (
  context: Context,
  cash: Map<string, number>,
  amount: number
): PrimitiveAction[] => {
  const { rules, household } = context.input.core.input
  const rungs: Array<{ wrapper: Wrapper; cap: number | null; eligible: boolean }> = [
    { wrapper: 'LEP', cap: rules.lepCap?.value ?? null, eligible: household.lepEligible === true },
    { wrapper: 'LIVRET_A', cap: rules.livretACap?.value ?? null, eligible: true },
    { wrapper: 'LDDS', cap: rules.lddsCap?.value ?? null, eligible: true },
  ]
  const primitives: PrimitiveAction[] = []
  let remaining = amount
  for (const rung of rungs) {
    if (remaining < 50 || !rung.eligible || rung.cap === null) continue
    const account = context.accounts.find(item => item.wrapper === rung.wrapper) ?? null
    const accountId = account?.id ?? virtualAccountId(rung.wrapper)
    const balance = cash.get(accountId) ?? 0
    const room = Math.max(0, rung.cap - balance)
    const amountHere = Math.min(room, remaining)
    if (amountHere < 50) continue
    // Fund from the current account only (moving between livrets earns nothing).
    const current = context.accounts.find(item => item.wrapper === 'CURRENT')
    const available = current
      ? Math.max(0, (cash.get(current.id) ?? 0) - operatingCash(context))
      : 0
    const funded = Math.min(available, amountHere)
    if (!current || funded < 50) break
    cash.set(current.id, (cash.get(current.id) ?? 0) - funded)
    cash.set(accountId, balance + funded)
    primitives.push({
      action: 'PARK',
      book: 'core',
      instrumentId: null,
      instrumentName: null,
      accountId,
      wrapper: rung.wrapper,
      fundingAccountId: current.id,
      amountEur: funded,
      timing: 'now',
      opensAccount: account === null,
    })
    remaining -= funded
  }
  return primitives
}

const recommendationToPrimitives = (
  context: Context,
  cash: Map<string, number>,
  recommendation: Recommendation,
  share = 1
) => {
  const amount = (recommendation.amountEur ?? 0) * share
  const account = accountOf(context, recommendation.accountId)
  if (!account || amount <= 0)
    return { primitives: [] as PrimitiveAction[], violations: [] as string[] }
  if (recommendation.action === 'PARK') {
    const current = context.accounts.find(item => item.wrapper === 'CURRENT')
    const available = current
      ? Math.max(0, (cash.get(current.id) ?? 0) - operatingCash(context))
      : 0
    const funded = Math.min(available, amount)
    if (current) cash.set(current.id, (cash.get(current.id) ?? 0) - funded)
    return {
      primitives: [
        {
          action: 'PARK' as const,
          book: 'core' as const,
          instrumentId: null,
          instrumentName: null,
          accountId: account.id,
          wrapper: account.wrapper,
          fundingAccountId: current?.id ?? null,
          amountEur: funded,
          timing: 'now' as const,
          opensAccount: false,
        },
      ],
      violations: funded + 0.01 < amount ? ['financement insuffisant'] : [],
    }
  }
  if (BUY_ACTIONS.has(recommendation.action)) {
    const instrument = recommendation.instrument
      ? { instrumentId: recommendation.instrument.id, name: recommendation.instrument.name }
      : recommendation.assetClass
        ? vehicleFor(context, account.wrapper, recommendation.assetClass, account.id)
        : null
    if (!instrument)
      return { primitives: [], violations: ['aucun véhicule pour cette classe dans ce compte'] }
    const result = buyPrimitives(
      context,
      cash,
      { accountId: account.id, wrapper: account.wrapper, ...instrument },
      amount,
      recommendation.book,
      recommendation.timing.mode === 'staged' ? 'staged_3_months' : 'now'
    )
    return {
      primitives: result.primitives,
      violations: result.unfunded > 1 ? ['financement insuffisant'] : [],
    }
  }
  if (SALE_ACTIONS.has(recommendation.action) && recommendation.instrument) {
    const current = context.accounts.find(item => item.wrapper === 'CURRENT')
    // A regulatory exit or a cash raise withdraws to the current account; other sales stay in the account.
    const destination =
      recommendation.action === 'MOVE' || recommendation.action === 'RAISE_CASH'
        ? (current?.id ?? account.id)
        : account.id
    return {
      primitives: [
        {
          action: recommendation.action,
          book: recommendation.book,
          instrumentId: recommendation.instrument.id,
          instrumentName: recommendation.instrument.name,
          accountId: account.id,
          wrapper: account.wrapper,
          fundingAccountId: destination,
          amountEur: amount,
          timing:
            recommendation.timing.notAfter && recommendation.flash?.deadline
              ? 'before_deadline'
              : 'now',
          opensAccount: false,
        } satisfies PrimitiveAction,
      ],
      violations: [],
    }
  }
  return { primitives: [], violations: [] }
}

const candidate = (
  resource: string,
  kind: CandidateKind,
  origin: Candidate['origin'],
  label: string,
  primitives: readonly PrimitiveAction[],
  extras: Partial<Pick<Candidate, 'violations' | 'mandatory' | 'coreRecommendationIds'>> = {}
): Candidate => ({
  id: `${resource}:${kind}${extras.coreRecommendationIds?.length ? `:${extras.coreRecommendationIds.join('+')}` : ''}:${label}`.slice(
    0,
    200
  ),
  resource,
  kind,
  origin,
  label,
  primitives,
  violations: extras.violations ?? [],
  mandatory: extras.mandatory ?? false,
  coreRecommendationIds: extras.coreRecommendationIds ?? [],
})

export type CandidateSetResult = {
  readonly baseline: PortfolioState
  readonly accounts: readonly DecisionAccount[]
  readonly candidates: readonly Candidate[]
  readonly issues: readonly string[]
}

/** Builds the complete CandidateSet from the Wealth Core decision and the household state. */
export const buildCandidateSet = (input: MetaDecisionInput): CandidateSetResult => {
  const coreInput = input.core.input
  const coreOutput = input.core.output
  // Accounts the household may open are added as virtual accounts.
  const accounts: DecisionAccount[] = [...coreInput.accounts]
  if (
    coreInput.household.lepEligible === true &&
    !accounts.some(account => account.wrapper === 'LEP')
  ) {
    accounts.push({
      id: virtualAccountId('LEP'),
      wrapper: 'LEP',
      displayName: 'LEP (à ouvrir)',
      venueId: null,
      openedAt: null,
      humanExecutionOnly: true,
    })
  }
  for (const wrapper of ['LIVRET_A', 'LDDS'] as const) {
    if (!accounts.some(account => account.wrapper === wrapper)) {
      accounts.push({
        id: virtualAccountId(wrapper),
        wrapper,
        displayName: `${wrapper === 'LIVRET_A' ? 'Livret A' : 'LDDS'} (à ouvrir)`,
        venueId: null,
        openedAt: null,
        humanExecutionOnly: true,
      })
    }
  }
  const { state: baseline, issues } = baselineState(input, accounts)
  const context: Context = { input, accounts, baseline }
  const candidates: Candidate[] = [
    candidate('portfolio', 'DO_NOTHING', 'baseline', 'Ne rien faire', []),
  ]

  const recommendations = coreOutput.recommendations
  const surplusRecs = recommendations.filter(
    rec => BUY_ACTIONS.has(rec.action) || rec.action === 'PARK'
  )
  const saleRecs = recommendations.filter(rec => SALE_ACTIONS.has(rec.action))
  const reviewRecs = recommendations.filter(rec => rec.action === 'REVIEW' && rec.instrument)

  // --- The investable surplus --------------------------------------------
  const investable = coreOutput.capital.investableEur ?? 0
  const planned = surplusRecs.reduce((sum, rec) => sum + (rec.amountEur ?? 0), 0)
  const pool = Math.max(investable, planned)
  if (pool >= 50) {
    const resource = 'surplus'
    candidates.push(candidate(resource, 'KEEP_CASH', 'meta', 'Garder l’excédent en liquidités', []))
    const parkCash = new Map(baseline.cash)
    const parked = parkPrimitives(context, parkCash, pool)
    if (parked.length > 0)
      candidates.push(
        candidate(
          resource,
          'PARK_DEFENSIVE',
          'meta',
          'Placer l’excédent sur l’épargne réglementée',
          parked
        )
      )
    if (surplusRecs.length > 0) {
      const ids = surplusRecs.map(rec => rec.id)
      const build = (share: number) => {
        const cash = new Map(baseline.cash)
        const primitives: PrimitiveAction[] = []
        const violations: string[] = []
        for (const rec of surplusRecs) {
          const result = recommendationToPrimitives(context, cash, rec, share)
          primitives.push(...result.primitives)
          violations.push(...result.violations)
        }
        return { primitives, violations, cash }
      }
      const full = build(1)
      candidates.push(
        candidate(resource, 'CORE_PLAN', 'wealth_core', 'Plan du cœur', full.primitives, {
          violations: full.violations,
          coreRecommendationIds: ids,
        })
      )
      const half = build(0.5)
      const halfParked = parkPrimitives(context, half.cash, pool * 0.5)
      candidates.push(
        candidate(
          resource,
          'CORE_PLAN_HALF',
          'meta',
          'Moitié du plan, le reste à l’abri',
          [...half.primitives, ...halfParked],
          { violations: half.violations, coreRecommendationIds: ids }
        )
      )
      // Staged: a third now; the cube is static, so the rest is valued parked (conservative).
      const third = build(1 / 3)
      const thirdParked = parkPrimitives(context, third.cash, (pool * 2) / 3)
      candidates.push(
        candidate(
          resource,
          'STAGED_PLAN',
          'meta',
          'Plan étalé sur 3 mois',
          [
            ...third.primitives.map(primitive => ({
              ...primitive,
              timing: 'staged_3_months' as const,
            })),
            ...thirdParked,
          ],
          {
            violations: third.violations,
            coreRecommendationIds: ids,
          }
        )
      )
      // Another wrapper for each risky contribution.
      for (const rec of surplusRecs.filter(item => BUY_ACTIONS.has(item.action))) {
        const classOf =
          rec.assetClass ??
          coreInput.holdings.find(holding => holding.instrumentId === rec.instrument?.id)
            ?.assetClass ??
          input.vehicles.find(vehicle => vehicle.instrumentId === rec.instrument?.id)?.assetClass ??
          null
        if (!classOf) continue
        for (const account of accounts.filter(
          item =>
            ['PEA', 'CTO', 'ASSURANCE_VIE'].includes(item.wrapper) && item.id !== rec.accountId
        )) {
          const vehicle = vehicleFor(context, account.wrapper, classOf, account.id)
          if (!vehicle) continue
          const cash = new Map(baseline.cash)
          const others = surplusRecs
            .filter(item => item !== rec)
            .flatMap(item => recommendationToPrimitives(context, cash, item).primitives)
          const moved = buyPrimitives(
            context,
            cash,
            { accountId: account.id, wrapper: account.wrapper, ...vehicle },
            rec.amountEur ?? 0,
            'core',
            'now'
          )
          candidates.push(
            candidate(
              resource,
              'ALT_WRAPPER',
              'meta',
              `${rec.instrument?.name ?? classOf} via ${account.displayName}`,
              [...others, ...moved.primitives],
              {
                violations: moved.unfunded > 1 ? ['financement insuffisant'] : [],
                coreRecommendationIds: surplusRecs
                  .filter(item => item !== rec)
                  .map(item => item.id),
              }
            )
          )
        }
      }
    }
  }

  // --- Lines the core wants to sell ---------------------------------------
  for (const rec of saleRecs) {
    const resource = `line:${rec.accountId}:${rec.instrument?.id ?? 'unknown'}`
    const mandatory = rec.action === 'MOVE' || rec.action === 'RAISE_CASH'
    const hold = candidate(
      resource,
      'HOLD',
      'meta',
      `Conserver ${rec.instrument?.name ?? 'la ligne'}`,
      [],
      {
        violations: mandatory
          ? [
              rec.action === 'MOVE'
                ? 'sortie réglementaire obligatoire'
                : 'tampon de sécurité incomplet',
            ]
          : [],
      }
    )
    candidates.push(hold)
    const full = recommendationToPrimitives(context, new Map(baseline.cash), rec)
    candidates.push(
      candidate(resource, 'CORE_ACTION', 'wealth_core', rec.summary, full.primitives, {
        violations: full.violations,
        mandatory,
        coreRecommendationIds: [rec.id],
      })
    )
    if (!mandatory) {
      const half = recommendationToPrimitives(context, new Map(baseline.cash), rec, 0.5)
      candidates.push(
        candidate(resource, 'HALF_ACTION', 'meta', `Moitié : ${rec.summary}`, half.primitives, {
          violations: half.violations,
          coreRecommendationIds: [rec.id],
        })
      )
    }
  }

  // --- Sales the core could not price (tax unknown): kept as shadow --------
  for (const rec of reviewRecs) {
    const resource = `line:${rec.accountId}:${rec.instrument?.id ?? 'unknown'}`
    const primitives = recommendationToPrimitives(context, new Map(baseline.cash), {
      ...rec,
      action: 'REDUCE',
    }).primitives
    candidates.push(
      candidate(resource, 'CORE_ACTION', 'wealth_core', rec.summary, primitives, {
        violations: ['fiscalité de la vente inconnue'],
        coreRecommendationIds: [rec.id],
      })
    )
  }

  // --- Satellite ideas -----------------------------------------------------
  const satelliteBudget = coreInput.policy.satelliteCap * coreOutput.capital.financialWealthEur
  const satellite = (signal: SatelliteSignal, promoted: boolean) => {
    const target = accounts.find(account => account.wrapper === 'CTO')
    const vehicle = input.vehicles.find(item => item.instrumentId === signal.instrumentId)
    const violations = [
      ...(promoted ? [] : ['stratégie non promue']),
      ...(signal.expectedExcess <= 0 ? ['signal vendeur : pas de vente à découvert'] : []),
      ...(satelliteBudget <= 0 ? ['budget satellite nul'] : []),
      ...(target ? [] : ['aucun compte-titres']),
    ]
    const amount = Math.max(0, satelliteBudget * (promoted ? signal.weight : 0.25))
    const built =
      target && vehicle && amount >= 50
        ? buyPrimitives(
            context,
            new Map(baseline.cash),
            {
              accountId: target.id,
              wrapper: target.wrapper,
              instrumentId: vehicle.instrumentId,
              name: vehicle.name,
            },
            amount,
            'satellite',
            'now'
          ).primitives
        : []
    candidates.push(
      candidate(
        `satellite:${signal.strategyId}:${signal.instrumentId}`,
        'SATELLITE',
        promoted ? 'satellite_promoted' : 'satellite_shadow',
        `${signal.strategyId} → ${vehicle?.name ?? signal.instrumentId}`,
        built,
        {
          violations:
            built.length === 0 && violations.length === 0
              ? ['montant sous le minimum']
              : violations,
        }
      )
    )
  }
  for (const signal of input.satellite.promoted) satellite(signal, true)
  for (const signal of input.satellite.shadow) satellite(signal, false)

  return { baseline, accounts, candidates, issues }
}
