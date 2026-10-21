import {
  CORE_CLASSES,
  CORE_ENGINE_VERSION,
  ENGINE_ASSUMPTIONS,
  INVESTMENT_WRAPPERS,
  LIQUID_WRAPPERS,
  type EngineAssumptions,
} from './assumptions'
import {
  addDays,
  ASSET_CLASS_LABELS,
  daysBetween,
  formatEur,
  formatPct,
  monthsUntil,
  round2,
  WRAPPER_LABELS,
} from './format'
import type {
  AssetClass,
  Candidate,
  DecisionAccount,
  DecisionHolding,
  DecisionInput,
  DecisionOutput,
  GateCheck,
  Recommendation,
  SaleTaxEstimate,
  SaleTaxEstimator,
  Wrapper,
} from './types'

export type CoreDecisionDeps = {
  estimateSaleTax?: SaleTaxEstimator
  assumptions?: EngineAssumptions
}

const isLiquidWrapper = (wrapper: Wrapper) =>
  (LIQUID_WRAPPERS as readonly string[]).includes(wrapper)
const isInvestmentWrapper = (wrapper: Wrapper) =>
  (INVESTMENT_WRAPPERS as readonly string[]).includes(wrapper)

/**
 * Default sale-tax estimate from the line's cost basis. Precise rules (PMP
 * across accounts, crypto global portfolio) come from the tax module through
 * `deps.estimateSaleTax`.
 */
export const createDefaultSaleTaxEstimate =
  (flatTaxRate: number): SaleTaxEstimator =>
  ({ account, holding, saleValueEur }) => {
    if (account.wrapper === 'PEA' || account.wrapper === 'PEA_PME') {
      return {
        status: 'ok',
        taxEur: 0,
        lines: ['Vente interne au PEA : aucune imposition tant que rien n’est retiré.'],
      }
    }
    if (account.wrapper === 'CTO' || account.wrapper === 'CRYPTO') {
      if (holding.costBasisEur === null || holding.valueEur === null || holding.valueEur <= 0) {
        return { status: 'insufficient_data', reason: 'coût d’acquisition inconnu' }
      }
      const gainShare = Math.max(0, 1 - holding.costBasisEur / holding.valueEur)
      const gain = saleValueEur * gainShare
      const rate = flatTaxRate
      return {
        status: 'ok',
        taxEur: round2(gain * rate),
        lines: [`Plus-value estimée ${formatEur(gain)} imposée à ${formatPct(rate)} (PFU).`],
      }
    }
    return { status: 'insufficient_data', reason: 'fiscalité de cette enveloppe non modélisée' }
  }

/** Default estimate at the 2026 flat tax (PFU 31,4 %). */
export const defaultSaleTaxEstimate = createDefaultSaleTaxEstimate(0.314)

type Context = {
  input: DecisionInput
  assumptions: EngineAssumptions
  estimateSaleTax: SaleTaxEstimator
  accountsById: Map<string, DecisionAccount>
  recommendations: Recommendation[]
  candidates: Candidate[]
  issues: string[]
}

const valueOf = (holding: DecisionHolding) => holding.valueEur ?? 0

const recommendationId = (
  action: string,
  accountId: string | null,
  instrumentId: string | null,
  suffix = ''
) => `${action}:${accountId ?? '-'}:${instrumentId ?? '-'}${suffix ? `:${suffix}` : ''}`

const executionModeOf = (_account: DecisionAccount | undefined) => 'human' as const

const priceIsFresh = (ctx: Context, holding: DecisionHolding) => {
  if (!holding.priceAsOf) return false
  return daysBetween(holding.priceAsOf, ctx.input.asOf) <= ctx.input.dataQuality.priceMaxAgeDays
}

// ---------------------------------------------------------------------------
// Liquidity
// ---------------------------------------------------------------------------

const computeBuffer = (ctx: Context) => {
  const { household, goals, asOf } = ctx.input
  const spend = household.essentialMonthlySpendEur
  if (spend === null || !Number.isFinite(spend) || spend <= 0) {
    return null
  }
  const stability = household.incomeStability ?? 'variable'
  const months =
    household.bufferMonthsOverride ?? ctx.assumptions.bufferMonthsByStability[stability]
  let goalReserve = 0
  for (const goal of goals) {
    if (!goal.targetDate) continue
    const remaining = Math.max(0, goal.targetAmountEur - goal.currentAmountEur)
    const monthsLeft = monthsUntil(asOf, goal.targetDate)
    if (monthsLeft <= ctx.assumptions.goalFullReserveMonths) {
      goalReserve += remaining
    } else if (monthsLeft <= ctx.assumptions.goalPartialReserveMonths) {
      goalReserve += remaining * ctx.assumptions.goalPartialReserveShare
    }
  }
  return {
    months,
    spend,
    target: round2(months * spend + goalReserve),
    operating: round2(ctx.assumptions.operatingCashMonths * spend),
    goalReserve: round2(goalReserve),
  }
}

const liquidByWrapper = (ctx: Context) => {
  const totals = new Map<Wrapper, number>()
  for (const holding of ctx.input.holdings) {
    const account = ctx.accountsById.get(holding.accountId)
    if (!account || !isLiquidWrapper(account.wrapper)) continue
    if (holding.assetClass !== 'cash' && holding.assetClass !== 'money_market') continue
    totals.set(account.wrapper, (totals.get(account.wrapper) ?? 0) + valueOf(holding))
  }
  return totals
}

const accountsOf = (ctx: Context, wrapper: Wrapper) =>
  ctx.input.accounts
    .filter(account => account.wrapper === wrapper)
    .sort((left, right) => left.id.localeCompare(right.id))

const accountValue = (ctx: Context, accountId: string) =>
  ctx.input.holdings
    .filter(holding => holding.accountId === accountId)
    .reduce((sum, holding) => sum + valueOf(holding), 0)

/**
 * Defensive ladder: idle current-account cash above the operating reserve
 * goes to the best regulated savings with room left, when the yearly gain
 * clears the policy threshold.
 */
const planDefensiveLadder = (ctx: Context, idleCurrentEur: number) => {
  const { rules, household, policy } = ctx.input
  const ladder: Array<{
    wrapper: Wrapper
    rate: typeof rules.livretARate
    cap: typeof rules.livretACap
    eligible: boolean
  }> = [
    {
      wrapper: 'LEP',
      rate: rules.lepRate,
      cap: rules.lepCap,
      eligible: household.lepEligible === true,
    },
    { wrapper: 'LIVRET_A', rate: rules.livretARate, cap: rules.livretACap, eligible: true },
    { wrapper: 'LDDS', rate: rules.lddsRate, cap: rules.lddsCap, eligible: true },
  ]
  let remaining = idleCurrentEur
  for (const rung of ladder) {
    if (remaining < ctx.assumptions.minimumOrderEur) break
    const account = accountsOf(ctx, rung.wrapper)[0]
    const label = WRAPPER_LABELS[rung.wrapper] ?? rung.wrapper
    if (!rung.eligible) {
      ctx.candidates.push({
        action: 'PARK',
        subject: label,
        deltaCeNetEur: null,
        thresholdEur: policy.minActionGainEur,
        accepted: false,
        reason: rung.wrapper === 'LEP' ? 'éligibilité au LEP non confirmée' : 'non éligible',
      })
      continue
    }
    if (!account || !rung.rate || !rung.cap) {
      ctx.candidates.push({
        action: 'PARK',
        subject: label,
        deltaCeNetEur: null,
        thresholdEur: policy.minActionGainEur,
        accepted: false,
        reason: !account ? `aucun ${label} connu` : 'taux ou plafond inconnu',
      })
      continue
    }
    const headroom = Math.max(0, rung.cap.value - accountValue(ctx, account.id))
    const amount = Math.min(remaining, headroom)
    if (amount < ctx.assumptions.minimumOrderEur) {
      ctx.candidates.push({
        action: 'PARK',
        subject: label,
        deltaCeNetEur: 0,
        thresholdEur: policy.minActionGainEur,
        accepted: false,
        reason: 'plafond atteint',
      })
      continue
    }
    const gain = round2(amount * rung.rate.value)
    const accepted = gain >= policy.minActionGainEur
    ctx.candidates.push({
      action: 'PARK',
      subject: label,
      deltaCeNetEur: gain,
      thresholdEur: policy.minActionGainEur,
      accepted,
      reason: accepted ? 'gain annuel au-dessus du seuil' : 'gain annuel sous le seuil',
    })
    if (!accepted) continue
    const stale = rung.rate.stale || rung.cap.stale
    const nextRevision = ctx.input.rules.regulatedRatesNextRevision
    ctx.recommendations.push({
      id: recommendationId('PARK', account.id, null),
      book: 'core',
      action: stale ? 'REVIEW' : 'PARK',
      priority: 30,
      accountId: account.id,
      wrapper: rung.wrapper,
      instrument: null,
      amountEur: round2(amount),
      sizing: null,
      timing: {
        mode: 'now',
        notAfter: addDays(ctx.input.asOf, ctx.assumptions.executionWindowDays),
        condition: null,
      },
      priceGuard: null,
      executionMode: executionModeOf(account),
      summary: `Verser ${formatEur(amount)} sur le ${label}.`,
      why: [
        `Liquidités au-delà de la réserve courante : ${formatEur(idleCurrentEur)}.`,
        `Le ${label} rapporte ${formatPct(rung.rate.value)} net, contre 0 % sur le compte courant.`,
        `Gain estimé : ${formatEur(gain)} par an.`,
        ...(stale ? ['Taux à re-vérifier avant d’agir : la règle n’est plus fraîche.'] : []),
      ],
      attribution: [{ driver: 'liquidity', deltaCeEur: gain }],
      expectedImpact: { deltaCeNetEur: gain, deltaCeSeEur: 0, taxEur: 0, feesEur: 0 },
      confidence: { kind: 'not_applicable' },
      risks: ['Taux réglementé révisable deux fois par an.'],
      invalidation: [
        { predicate: `rate(${rung.wrapper}) changes`, description: 'Révision du taux réglementé.' },
      ],
      alternativesRejected: [
        { action: 'Garder sur le compte courant', deltaCeNetEur: 0, reason: 'rendement nul' },
      ],
      abstentionCode: null,
      reviewAt: nextRevision ?? addDays(ctx.input.asOf, 90),
      flash: null,
    })
    remaining -= amount
  }
}

// ---------------------------------------------------------------------------
// Core allocation: contributions, drift, rebalancing
// ---------------------------------------------------------------------------

const coreHoldings = (ctx: Context) =>
  ctx.input.holdings.filter(holding => {
    const account = ctx.accountsById.get(holding.accountId)
    return (
      account !== undefined &&
      isInvestmentWrapper(account.wrapper) &&
      (CORE_CLASSES as readonly string[]).includes(holding.assetClass)
    )
  })

const coreByClass = (ctx: Context) => {
  const totals = new Map<AssetClass, number>()
  for (const holding of coreHoldings(ctx)) {
    totals.set(holding.assetClass, (totals.get(holding.assetClass) ?? 0) + valueOf(holding))
  }
  return totals
}

/** Wrapper preference per class: the least taxed one that can hold it (05 §10.3). */
const routeClass = (
  ctx: Context,
  assetClass: AssetClass
): { account: DecisionAccount; reason: string } | null => {
  const peaCap = ctx.input.rules.peaCap?.value ?? 150_000
  const pea = accountsOf(ctx, 'PEA')[0]
  const av = accountsOf(ctx, 'ASSURANCE_VIE')[0]
  const cto = accountsOf(ctx, 'CTO')[0]
  if (assetClass === 'equity' && pea) {
    // The cap applies to contributions; cost basis (or value) is the closest proxy.
    const peaContributed = ctx.input.holdings
      .filter(holding => holding.accountId === pea.id)
      .reduce((sum, holding) => sum + (holding.costBasisEur ?? valueOf(holding)), 0)
    if (peaContributed < peaCap) {
      return {
        account: pea,
        reason: 'PEA : enveloppe la moins imposée pour les actions de long terme',
      }
    }
  }
  if ((assetClass === 'bond' || assetClass === 'euro_fund') && av) {
    return {
      account: av,
      reason: 'assurance-vie : prélèvements sociaux à 17,2 % et pas d’obligations dans le PEA',
    }
  }
  if (cto) return { account: cto, reason: 'CTO : seule enveloppe disponible pour cette classe' }
  if (av) return { account: av, reason: 'assurance-vie : enveloppe disponible' }
  return null
}

const bestExistingInstrument = (
  ctx: Context,
  accountId: string,
  assetClass: AssetClass,
  requirePea: boolean
) =>
  ctx.input.holdings
    .filter(
      holding =>
        holding.accountId === accountId &&
        holding.assetClass === assetClass &&
        holding.isBroadIndex &&
        (!requirePea || holding.peaEligible === true)
    )
    .sort(
      (left, right) =>
        valueOf(right) - valueOf(left) || left.instrumentId.localeCompare(right.instrumentId)
    )[0]

/**
 * Allocation decisions (contributions split by class, rebalancing sales) need
 * every core line classified and valued. Material unclassified value, or any
 * core line without a value, blocks them: the engine abstains and names the
 * lines to fix instead of sizing orders on a partial picture.
 */
const allocationBlocker = (ctx: Context) => {
  const core = coreHoldings(ctx)
  const unvalued = core.filter(holding => holding.valueEur === null)
  const unclassified = core.filter(
    holding => holding.assetClass === 'unclassified' && holding.valueEur !== null
  )
  const coreTotal = core.reduce((sum, holding) => sum + valueOf(holding), 0)
  const unclassifiedValue = unclassified.reduce((sum, holding) => sum + valueOf(holding), 0)
  const material = unclassifiedValue > Math.max(ctx.assumptions.minimumOrderEur, 0.02 * coreTotal)
  if (unvalued.length === 0 && !material) return null
  return [...unvalued, ...(material ? unclassified : [])]
    .map(holding => holding.name)
    .sort((left, right) => left.localeCompare(right))
}

const abstainOnAllocation = (ctx: Context, lines: string[]) => {
  ctx.candidates.push({
    action: 'CONTRIBUTE',
    subject: 'répartition du cœur',
    deltaCeNetEur: null,
    thresholdEur: 0,
    accepted: false,
    reason: `DATA_QUALITY_TOO_LOW : lignes non classées ou sans valeur (${lines.join(', ')})`,
  })
  ctx.recommendations.push({
    id: recommendationId('ABSTAIN', null, null, 'allocation'),
    book: 'core',
    action: 'ABSTAIN',
    priority: 45,
    accountId: null,
    wrapper: null,
    instrument: null,
    amountEur: null,
    sizing: null,
    timing: { mode: 'on_condition', notAfter: null, condition: 'lignes classées et valorisées' },
    priceGuard: null,
    executionMode: 'human',
    summary: `Pas d’apport ni de rééquilibrage tant que ces lignes ne sont pas classées et valorisées : ${lines.join(', ')}.`,
    why: [
      'La répartition actions / obligations du cœur serait calculée sur une image incomplète : les montants pourraient être faux.',
      'Les limites de risque (concentration, crypto) et les sorties réglementaires restent appliquées.',
    ],
    attribution: [],
    expectedImpact: { deltaCeNetEur: 0, deltaCeSeEur: 0, taxEur: null, feesEur: 0 },
    confidence: { kind: 'not_applicable' },
    risks: [],
    invalidation: [],
    alternativesRejected: [],
    abstentionCode: 'DATA_QUALITY_TOO_LOW',
    reviewAt: addDays(ctx.input.asOf, 7),
    flash: null,
  })
}

const planContributions = (ctx: Context, investableEur: number) => {
  const { policy } = ctx.input
  if (investableEur < ctx.assumptions.minimumOrderEur) return
  const current = coreByClass(ctx)
  const coreTotal = [...current.values()].reduce((sum, value) => sum + value, 0)
  const targets = Object.entries(policy.coreTargets).filter(
    ([, weight]) => (weight ?? 0) > 0
  ) as Array<[AssetClass, number]>
  if (targets.length === 0) {
    ctx.candidates.push({
      action: 'CONTRIBUTE',
      subject: 'cœur',
      deltaCeNetEur: null,
      thresholdEur: 0,
      accepted: false,
      reason: 'aucune cible de politique définie',
    })
    return
  }
  const totalAfter = coreTotal + investableEur
  const needs = targets.map(([assetClass, weight]) => ({
    assetClass,
    weight,
    need: Math.max(0, weight * totalAfter - (current.get(assetClass) ?? 0)),
  }))
  const totalNeed = needs.reduce((sum, item) => sum + item.need, 0)
  const allocations = needs.map(item => ({
    assetClass: item.assetClass,
    amount: totalNeed > 0 ? (investableEur * item.need) / totalNeed : investableEur * item.weight,
  }))

  allocations
    .filter(allocation => allocation.amount >= ctx.assumptions.minimumOrderEur)
    .sort(
      (left, right) => right.amount - left.amount || left.assetClass.localeCompare(right.assetClass)
    )
    .forEach((allocation, index) => {
      const route = routeClass(ctx, allocation.assetClass)
      const classLabel = ASSET_CLASS_LABELS[allocation.assetClass] ?? allocation.assetClass
      if (!route) {
        ctx.candidates.push({
          action: 'CONTRIBUTE',
          subject: classLabel,
          deltaCeNetEur: null,
          thresholdEur: 0,
          accepted: false,
          reason: 'aucun compte d’investissement disponible',
        })
        return
      }
      const { account } = route
      const requirePea = account.wrapper === 'PEA'
      const instrument = bestExistingInstrument(ctx, account.id, allocation.assetClass, requirePea)
      const classAssumption = ctx.assumptions.classes[allocation.assetClass]
      const premiumGain = round2(
        allocation.amount *
          (classAssumption.excessReturn -
            0.5 * ctx.assumptions.riskAversion * classAssumption.volatility ** 2)
      )
      const locationGain =
        account.wrapper === 'PEA' && allocation.assetClass === 'equity'
          ? round2(allocation.amount * ctx.assumptions.peaLocationAdvantage)
          : 0
      const amount = round2(allocation.amount)
      const label = WRAPPER_LABELS[account.wrapper] ?? account.wrapper
      const weightBefore = coreTotal > 0 ? (current.get(allocation.assetClass) ?? 0) / coreTotal : 0
      const weightAfter =
        ((current.get(allocation.assetClass) ?? 0) + allocation.amount) / totalAfter
      const fresh = instrument ? priceIsFresh(ctx, instrument) : true
      ctx.candidates.push({
        action: 'CONTRIBUTE',
        subject: `${classLabel} · ${label}`,
        deltaCeNetEur: round2(premiumGain + locationGain),
        thresholdEur: 0,
        accepted: true,
        reason:
          'mise en œuvre de la politique : un excédent investi bat l’attente en moyenne (HH-21)',
      })
      ctx.recommendations.push({
        id: recommendationId(
          'CONTRIBUTE',
          account.id,
          instrument?.instrumentId ?? null,
          allocation.assetClass
        ),
        book: 'core',
        action: !fresh ? 'ABSTAIN' : instrument ? 'BUY' : 'CONTRIBUTE',
        priority: 40 + index,
        accountId: account.id,
        wrapper: account.wrapper,
        instrument: instrument
          ? { id: instrument.instrumentId, name: instrument.name, isin: instrument.isin }
          : null,
        assetClass: allocation.assetClass,
        amountEur: amount,
        sizing: {
          fromWeight: round2(weightBefore * 1e4) / 1e4,
          toWeight: round2(weightAfter * 1e4) / 1e4,
          bandEdge: policyBand(ctx, allocation.assetClass),
        },
        timing: {
          mode: 'now',
          notAfter: addDays(ctx.input.asOf, ctx.assumptions.executionWindowDays),
          condition: null,
        },
        priceGuard:
          instrument && instrument.unitPriceEur !== null && instrument.priceAsOf
            ? {
                referenceEur: instrument.unitPriceEur,
                collarPct: ctx.assumptions.collarPct.default,
                asOf: instrument.priceAsOf,
              }
            : null,
        executionMode: executionModeOf(account),
        summary: instrument
          ? `Acheter pour ${formatEur(amount)} de ${instrument.name} (${label}).`
          : `Investir ${formatEur(amount)} en ${classLabel} dans le ${label} : choisir un fonds indiciel large${requirePea ? ' éligible au PEA' : ''}.`,
        why: [
          `Excédent au-delà du tampon de sécurité : ${formatEur(investableEur)}.`,
          `La poche ${classLabel} passe de ${formatPct(weightBefore)} à ${formatPct(weightAfter)} pour une cible de ${formatPct(policyTarget(ctx, allocation.assetClass))}.`,
          route.reason + '.',
          ...(locationGain > 0
            ? [`Avantage du PEA sur le CTO : environ ${formatEur(locationGain)} par an.`]
            : []),
          ...(!fresh ? ['Cours périmé : ordre suspendu jusqu’à une cotation fraîche.'] : []),
        ],
        attribution: [
          { driver: 'policy_drift', deltaCeEur: premiumGain },
          ...(locationGain > 0
            ? [{ driver: 'location_tax' as const, deltaCeEur: locationGain }]
            : []),
        ],
        expectedImpact: {
          deltaCeNetEur: round2(premiumGain + locationGain),
          deltaCeSeEur: round2(Math.abs(premiumGain) * 0.5),
          taxEur: 0,
          feesEur: 0,
        },
        confidence: { kind: 'not_applicable' },
        risks: [
          'Le marché peut baisser après l’achat : la décision ne repose sur aucune prévision de rendement.',
          ...(account.wrapper === 'PEA'
            ? ['Un retrait du PEA avant 5 ans entraîne sa clôture.']
            : []),
        ],
        invalidation: [
          {
            predicate: 'buffer_need_increases',
            description: 'Un besoin de liquidité imprévu avant l’exécution.',
          },
        ],
        alternativesRejected: [
          {
            action: 'Laisser l’excédent en liquidités',
            deltaCeNetEur: 0,
            reason:
              'coût d’opportunité : investir immédiatement bat l’étalement environ deux fois sur trois',
          },
          {
            action: 'Étaler sur 6 mois',
            deltaCeNetEur: null,
            reason: 'réduit le regret mais coûte en espérance',
          },
        ],
        abstentionCode: fresh ? null : 'DATA_QUALITY_TOO_LOW',
        reviewAt: addDays(ctx.input.asOf, 30),
        flash: null,
      })
    })
}

const policyTarget = (ctx: Context, assetClass: AssetClass) =>
  ctx.input.policy.coreTargets[assetClass] ?? 0
const policyBand = (ctx: Context, assetClass: AssetClass) =>
  ctx.input.policy.bands[assetClass] ?? 0.05

/**
 * A class outside its band that contributions cannot bring back within the
 * absorption window is rebalanced from the least taxed wrapper (05 §10.4).
 */
const planRebalancing = (ctx: Context, investableEur: number) => {
  const current = coreByClass(ctx)
  const coreTotal = [...current.values()].reduce((sum, value) => sum + value, 0)
  if (coreTotal <= 0) return
  const monthly = ctx.input.monthlyContributionEur ?? 0
  const absorbable = monthly * ctx.assumptions.driftAbsorptionMonths + investableEur
  for (const [assetClass, target] of Object.entries(ctx.input.policy.coreTargets) as Array<
    [AssetClass, number]
  >) {
    const weight = (current.get(assetClass) ?? 0) / coreTotal
    const band = policyBand(ctx, assetClass)
    const excess = weight - (target + band)
    if (excess <= 0) continue
    const excessEur = excess * coreTotal
    const classLabel = ASSET_CLASS_LABELS[assetClass] ?? assetClass
    if (absorbable * target >= excessEur) {
      ctx.candidates.push({
        action: 'REBALANCE',
        subject: classLabel,
        deltaCeNetEur: null,
        thresholdEur: 0,
        accepted: false,
        reason: 'les apports prévus résorbent la dérive sans vente',
      })
      continue
    }
    // Sell from the PEA first (no tax), then the CTO.
    const sources = coreHoldings(ctx)
      .filter(holding => holding.assetClass === assetClass)
      .map(holding => ({
        holding,
        account: ctx.accountsById.get(holding.accountId) as DecisionAccount,
      }))
      .sort(
        (left, right) =>
          wrapperSellRank(left.account.wrapper) - wrapperSellRank(right.account.wrapper) ||
          valueOf(right.holding) - valueOf(left.holding)
      )
    const source = sources[0]
    if (!source) continue
    const amount = round2(Math.min(excessEur, valueOf(source.holding)))
    const tax = ctx.estimateSaleTax({
      account: source.account,
      holding: source.holding,
      saleValueEur: amount,
      date: ctx.input.asOf,
    })
    const label = WRAPPER_LABELS[source.account.wrapper] ?? source.account.wrapper
    ctx.candidates.push({
      action: 'REBALANCE',
      subject: classLabel,
      deltaCeNetEur: null,
      thresholdEur: 0,
      accepted: true,
      reason: 'dérive au-delà de la bande, non résorbable par les apports',
    })
    ctx.recommendations.push(
      saleRecommendation(ctx, {
        action: 'REBALANCE',
        priority: 25,
        account: source.account,
        holding: source.holding,
        amount,
        tax,
        summary: `Rééquilibrer : réduire de ${formatEur(amount)} la poche ${classLabel} (${label}) et réinvestir vers la cible.`,
        why: [
          `La poche ${classLabel} pèse ${formatPct(weight)} du cœur, au-delà de sa bande (${formatPct(target)} ± ${formatPct(band)}).`,
          'Les apports prévus ne suffisent pas à la ramener dans la bande sous 6 mois.',
          source.account.wrapper === 'PEA'
            ? 'La vente se fait dans le PEA, sans impôt.'
            : 'Le PEA ne permet pas ce rééquilibrage : la vente se fait en CTO.',
        ],
        driver: 'policy_drift',
        sizing: { fromWeight: weight, toWeight: target + band, bandEdge: target + band },
        flash: null,
        reasonRejectedFullSale:
          'revenir à la cible exacte vendrait plus que nécessaire (zone de non-transaction)',
      })
    )
  }
}

const wrapperSellRank = (wrapper: Wrapper) =>
  wrapper === 'PEA' || wrapper === 'PEA_PME'
    ? 0
    : wrapper === 'ASSURANCE_VIE'
      ? 1
      : wrapper === 'CTO'
        ? 2
        : 3

const saleRecommendation = (
  ctx: Context,
  input: {
    action: 'REDUCE' | 'SELL' | 'REBALANCE' | 'DE_RISK' | 'MOVE'
    priority: number
    account: DecisionAccount
    holding: DecisionHolding
    amount: number
    tax: SaleTaxEstimate
    summary: string
    why: string[]
    driver: 'risk_budget' | 'policy_drift' | 'regulatory'
    sizing: { fromWeight: number; toWeight: number; bandEdge: number } | null
    flash: Recommendation['flash']
    reasonRejectedFullSale: string
    riskGainEur?: number
  }
): Recommendation => {
  const fresh = priceIsFresh(ctx, input.holding)
  const taxEur = input.tax.status === 'ok' ? input.tax.taxEur : null
  // A sale is never ordered on an unknown tax bill: it becomes a review that
  // names the missing data. Regulatory exits are imposed whatever the tax.
  const taxUnknown = input.tax.status !== 'ok' && input.action !== 'MOVE'
  const action: Recommendation['action'] =
    !fresh && input.action !== 'MOVE' ? 'ABSTAIN' : taxUnknown ? 'REVIEW' : input.action
  const amortizedCost = (taxEur ?? 0) / ctx.assumptions.costAmortizationYears
  const riskGain = input.riskGainEur ?? 0
  const fullSaleTax =
    input.action === 'MOVE'
      ? null
      : ctx.estimateSaleTax({
          account: input.account,
          holding: input.holding,
          saleValueEur: valueOf(input.holding),
          date: ctx.input.asOf,
        })
  const isCrypto =
    input.holding.assetClass === 'crypto' || input.holding.assetClass === 'stablecoin'
  return {
    id: recommendationId(input.action, input.account.id, input.holding.instrumentId),
    book: 'core',
    action,
    priority: input.priority,
    accountId: input.account.id,
    wrapper: input.account.wrapper,
    instrument: {
      id: input.holding.instrumentId,
      name: input.holding.name,
      isin: input.holding.isin,
    },
    amountEur: input.amount,
    sizing: input.sizing
      ? {
          fromWeight: round2(input.sizing.fromWeight * 1e4) / 1e4,
          toWeight: round2(input.sizing.toWeight * 1e4) / 1e4,
          bandEdge: round2(input.sizing.bandEdge * 1e4) / 1e4,
        }
      : null,
    timing: {
      mode: 'now',
      notAfter:
        input.flash?.deadline ?? addDays(ctx.input.asOf, ctx.assumptions.executionWindowDays),
      condition: null,
    },
    priceGuard:
      input.holding.unitPriceEur !== null && input.holding.priceAsOf
        ? {
            referenceEur: input.holding.unitPriceEur,
            collarPct: isCrypto
              ? ctx.assumptions.collarPct.crypto
              : ctx.assumptions.collarPct.default,
            asOf: input.holding.priceAsOf,
          }
        : null,
    executionMode: executionModeOf(input.account),
    summary: input.summary,
    why: [
      ...input.why,
      // A regulatory exit explains its own tax paths (conversion vs sale) in `why`.
      ...(input.action === 'MOVE'
        ? []
        : input.tax.status === 'ok'
          ? [
              input.tax.taxEur < 0
                ? `Économie d’impôt estimée : ${formatEur(-input.tax.taxEur)}.`
                : `Impôt estimé : ${formatEur(input.tax.taxEur)}.`,
              ...input.tax.lines,
            ]
          : [`Impôt non chiffrable : ${input.tax.reason.replace(/\.?$/, '.')}`]),
      ...(taxUnknown && fresh
        ? ['Vente à confirmer : chiffrez l’impôt avant de passer l’ordre.']
        : []),
      ...(!fresh && input.action !== 'MOVE'
        ? ['Cours périmé : vente suspendue jusqu’à une cotation fraîche.']
        : []),
    ],
    attribution: [{ driver: input.driver, deltaCeEur: round2(riskGain) }],
    expectedImpact: {
      deltaCeNetEur: round2(riskGain - amortizedCost),
      deltaCeSeEur: round2(Math.abs(riskGain) * 0.3),
      taxEur,
      feesEur: 0,
    },
    confidence: { kind: 'not_applicable' },
    risks: [
      'La ligne peut monter après la vente : la décision repose sur une règle de risque, pas sur une prévision.',
    ],
    invalidation: [
      {
        predicate: 'weight_back_in_band',
        description: 'La ligne revient dans sa bande avant l’exécution.',
      },
    ],
    alternativesRejected:
      fullSaleTax && input.action !== 'MOVE'
        ? [
            {
              action: 'Tout vendre',
              deltaCeNetEur: null,
              reason:
                fullSaleTax.status === 'ok'
                  ? `impôt ≈ ${formatEur(fullSaleTax.taxEur)} ; ${input.reasonRejectedFullSale}`
                  : input.reasonRejectedFullSale,
            },
            {
              action: 'Ne rien faire',
              deltaCeNetEur: 0,
              reason: 'la limite de risque de la politique reste dépassée',
            },
          ]
        : [{ action: 'Ne rien faire', deltaCeNetEur: 0, reason: input.reasonRejectedFullSale }],
    abstentionCode: !fresh && input.action !== 'MOVE' ? 'DATA_QUALITY_TOO_LOW' : null,
    reviewAt: addDays(ctx.input.asOf, 30),
    flash: input.flash,
  }
}

// ---------------------------------------------------------------------------
// Risk limits: single lines and the crypto budget
// ---------------------------------------------------------------------------

const planConcentration = (ctx: Context, financialWealth: number) => {
  const { policy } = ctx.input
  if (financialWealth <= 0) return
  const edge = policy.singleLineCap + policy.singleLineBand
  for (const holding of [...ctx.input.holdings].sort((left, right) =>
    left.instrumentId.localeCompare(right.instrumentId)
  )) {
    if (holding.isBroadIndex || holding.assetClass !== 'equity') continue
    const account = ctx.accountsById.get(holding.accountId)
    if (!account || holding.valueEur === null) continue
    const weight = holding.valueEur / financialWealth
    if (weight <= edge) continue
    const amount = round2((weight - edge) * financialWealth)
    const tax = ctx.estimateSaleTax({
      account,
      holding,
      saleValueEur: amount,
      date: ctx.input.asOf,
    })
    const idio = ctx.assumptions.singleLineIdiosyncraticVolatility
    const riskGain =
      financialWealth * 0.5 * ctx.assumptions.riskAversion * idio ** 2 * (weight ** 2 - edge ** 2)
    ctx.candidates.push({
      action: 'REDUCE',
      subject: holding.name,
      deltaCeNetEur: round2(riskGain),
      thresholdEur: 0,
      accepted: true,
      reason: 'plafond de concentration dépassé au-delà de la bande',
    })
    ctx.recommendations.push(
      saleRecommendation(ctx, {
        action: 'REDUCE',
        priority: 20,
        account,
        holding,
        amount,
        tax,
        summary: `Réduire de ${formatEur(amount)} la ligne ${holding.name} (${WRAPPER_LABELS[account.wrapper] ?? account.wrapper}).`,
        why: [
          `La ligne pèse ${formatPct(weight)} du patrimoine financier ; plafond ${formatPct(policy.singleLineCap)}, toléré jusqu’à ${formatPct(edge)}.`,
          `Réduction jusqu’à la bordure de la bande (${formatPct(edge)}), pas jusqu’à la cible : c’est la vente la plus petite qui respecte la limite.`,
        ],
        driver: 'risk_budget',
        sizing: { fromWeight: weight, toWeight: edge, bandEdge: edge },
        flash: {
          flashClass: 'RISK',
          severity: 'important',
          dedupeKey: `risk:concentration:${holding.instrumentId}`,
          deadline: null,
        },
        reasonRejectedFullSale: 'gain de diversification insuffisant face à l’impôt',
        riskGainEur: riskGain,
      })
    )
  }
}

const planCryptoBudget = (ctx: Context, financialWealth: number) => {
  if (financialWealth <= 0) return
  const crypto = ctx.input.holdings.filter(
    holding => holding.assetClass === 'crypto' && holding.valueEur !== null
  )
  const cryptoValue = crypto.reduce((sum, holding) => sum + valueOf(holding), 0)
  const weight = cryptoValue / financialWealth
  const edge = ctx.input.policy.cryptoCap + ctx.assumptions.cryptoBand
  if (weight <= edge || crypto.length === 0) return
  const excess = round2((weight - edge) * financialWealth)
  const largest = [...crypto].sort(
    (left, right) =>
      valueOf(right) - valueOf(left) || left.instrumentId.localeCompare(right.instrumentId)
  )[0]
  if (!largest) return
  const account = ctx.accountsById.get(largest.accountId)
  if (!account) return
  const amount = round2(Math.min(excess, valueOf(largest)))
  const tax = ctx.estimateSaleTax({
    account,
    holding: largest,
    saleValueEur: amount,
    date: ctx.input.asOf,
  })
  ctx.candidates.push({
    action: 'DE_RISK',
    subject: 'budget crypto',
    deltaCeNetEur: null,
    thresholdEur: 0,
    accepted: true,
    reason: 'budget de risque crypto dépassé',
  })
  ctx.recommendations.push(
    saleRecommendation(ctx, {
      action: 'DE_RISK',
      priority: 22,
      account,
      holding: largest,
      amount,
      tax,
      summary: `Réduire l’exposition crypto de ${formatEur(amount)} (${largest.name}).`,
      why: [
        `La crypto pèse ${formatPct(weight)} du patrimoine financier pour un budget de ${formatPct(ctx.input.policy.cryptoCap)} (toléré jusqu’à ${formatPct(edge)}).`,
      ],
      driver: 'risk_budget',
      sizing: { fromWeight: weight, toWeight: edge, bandEdge: edge },
      flash: {
        flashClass: 'RISK',
        severity: 'important',
        dedupeKey: 'risk:crypto-budget',
        deadline: null,
      },
      reasonRejectedFullSale: 'le budget crypto de la politique autorise une exposition résiduelle',
    })
  )
}

// ---------------------------------------------------------------------------
// Regulatory exits (deterministic, no forecast)
// ---------------------------------------------------------------------------

const planRegulatory = (ctx: Context) => {
  const venues = new Map(ctx.input.venues.map(venue => [venue.id, venue]))
  const tokens = new Map(ctx.input.tokens.map(token => [token.symbol.toUpperCase(), token]))
  const stablecoinDeadline = ctx.input.rules.deadlines.find(deadline =>
    deadline.key.includes('stablecoin')
  )
  for (const holding of [...ctx.input.holdings].sort((left, right) =>
    left.instrumentId.localeCompare(right.instrumentId)
  )) {
    const account = ctx.accountsById.get(holding.accountId)
    if (!account || account.wrapper !== 'CRYPTO' || valueOf(holding) <= 0) continue
    const venue = account.venueId ? venues.get(account.venueId) : undefined
    const symbol = holding.instrumentId.startsWith('crypto:')
      ? holding.instrumentId.slice('crypto:'.length)
      : holding.name
    const token = tokens.get(symbol.toUpperCase())
    const venueBlocked =
      venue && (venue.authorization === 'struck_off' || venue.authorization === 'not_listed')
    const tokenBlocked = holding.assetClass === 'stablecoin' && token?.status === 'not_authorized'
    if (!venueBlocked && !tokenBlocked) {
      if (venue?.authorization === 'unknown') {
        ctx.issues.push(`statut réglementaire inconnu pour ${venue.name}`)
      }
      continue
    }
    const amount = round2(valueOf(holding))
    const deadline = tokenBlocked ? (stablecoinDeadline?.date ?? null) : null
    const why: string[] = []
    if (venueBlocked && venue) {
      why.push(
        `${venue.name} n’est pas autorisée en France${venue.evidence ? ` (${venue.evidence})` : ''} : sortie seulement, aucun achat.`
      )
    }
    if (tokenBlocked) {
      why.push(
        `${symbol} n’est pas un stablecoin autorisé dans l’UE${token?.evidence ? ` (${token.evidence})` : ''} : les prestataires ne gardent que la liquidation, la conversion et le retrait${deadline ? ` jusqu’au ${deadline}` : ''}.`
      )
      why.push(
        'Convertir vers un stablecoin autorisé (USDC, EURC) reste un échange crypto-crypto en sursis d’imposition ; vendre contre euros est imposable.'
      )
    }
    ctx.candidates.push({
      action: 'MOVE',
      subject: `${symbol} · ${venue?.name ?? account.displayName}`,
      deltaCeNetEur: null,
      thresholdEur: 0,
      accepted: true,
      reason: 'sortie imposée par la réglementation',
    })
    ctx.recommendations.push(
      saleRecommendation(ctx, {
        action: 'MOVE',
        priority: 5,
        account,
        holding,
        amount,
        tax: { status: 'ok', taxEur: 0, lines: [] },
        summary: tokenBlocked
          ? `Sortir de ${symbol} (${formatEur(amount)}) : convertir vers un stablecoin autorisé ou vendre contre euros, puis retirer${venueBlocked ? ' vers une plateforme autorisée' : ''}.`
          : `Transférer ${symbol} (${formatEur(amount)}) vers une plateforme autorisée MiCA, ou vendre.`,
        why,
        driver: 'regulatory',
        sizing: null,
        flash: {
          flashClass: 'REGULATORY',
          severity: 'critical',
          dedupeKey: `regulatory:${venueBlocked ? `venue:${account.venueId}` : 'token'}:${symbol}`,
          deadline,
        },
        reasonRejectedFullSale: 'la réglementation impose la sortie',
      })
    )
  }
}

// ---------------------------------------------------------------------------
// Risk gate
// ---------------------------------------------------------------------------

const runRiskGate = (ctx: Context, available: { investable: number | null; current: number }) => {
  const checks: GateCheck[] = []
  const buys = ctx.recommendations.filter(
    rec => rec.action === 'BUY' || rec.action === 'CONTRIBUTE'
  )
  const buyTotal = buys.reduce((sum, rec) => sum + (rec.amountEur ?? 0), 0)
  const fundingOk =
    available.investable === null ? buyTotal === 0 : buyTotal <= available.investable + 0.01
  checks.push({
    check: 'buys_funded',
    passed: fundingOk,
    detail: `${formatEur(buyTotal)} d’achats pour ${available.investable === null ? 'un excédent inconnu' : formatEur(available.investable)} disponibles`,
  })

  const venues = new Map(ctx.input.venues.map(venue => [venue.id, venue]))
  const blockedBuy = buys.find(rec => {
    const venueId = rec.accountId ? ctx.accountsById.get(rec.accountId)?.venueId : null
    const venue = venueId ? venues.get(venueId) : undefined
    return venue !== undefined && venue.authorization !== 'authorized'
  })
  checks.push({
    check: 'no_buy_on_unauthorized_venue',
    passed: blockedBuy === undefined,
    detail: blockedBuy ? blockedBuy.id : 'ok',
  })

  const finite = ctx.recommendations.every(
    rec => rec.amountEur === null || (Number.isFinite(rec.amountEur) && rec.amountEur > 0)
  )
  checks.push({
    check: 'amounts_valid',
    passed: finite,
    detail: finite ? 'ok' : 'montant invalide',
  })

  const peaUnknown = buys
    .filter(rec => rec.wrapper === 'PEA' && rec.instrument !== null)
    .filter(rec => {
      const holding = ctx.input.holdings.find(
        item => item.instrumentId === rec.instrument?.id && item.accountId === rec.accountId
      )
      return holding?.peaEligible !== true
    })
  checks.push({
    check: 'pea_eligibility_known',
    passed: peaUnknown.length === 0,
    detail: peaUnknown.map(rec => rec.id).join(', ') || 'ok',
  })

  // Failing checks downgrade the affected recommendations instead of shipping them.
  if (!fundingOk || blockedBuy) {
    for (const rec of buys) {
      rec.action = 'ABSTAIN'
      rec.abstentionCode = 'INSUFFICIENT_EVIDENCE'
      rec.why.push('Bloqué par la porte de risque : financement ou plateforme non conforme.')
    }
  }
  for (const rec of peaUnknown) {
    rec.action = 'REVIEW'
    rec.why.push('Éligibilité au PEA non confirmée : à vérifier avant l’ordre.')
  }
  return { passed: checks.every(check => check.passed), checks }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export const runCoreDecision = (
  input: DecisionInput,
  deps: CoreDecisionDeps = {}
): DecisionOutput => {
  const ctx: Context = {
    input,
    assumptions: deps.assumptions ?? ENGINE_ASSUMPTIONS,
    estimateSaleTax:
      deps.estimateSaleTax ?? createDefaultSaleTaxEstimate(input.rules.pfuRate?.value ?? 0.314),
    accountsById: new Map(input.accounts.map(account => [account.id, account])),
    recommendations: [],
    candidates: [],
    issues: [...input.dataQuality.issues],
  }

  for (const holding of input.holdings) {
    if (holding.valueEur === null) ctx.issues.push(`valeur inconnue : ${holding.name}`)
    if (holding.assetClass === 'unclassified')
      ctx.issues.push(`classe d’actif inconnue : ${holding.name}`)
  }

  const financialWealth = round2(input.holdings.reduce((sum, holding) => sum + valueOf(holding), 0))
  const liquid = liquidByWrapper(ctx)
  const liquidTotal = round2([...liquid.values()].reduce((sum, value) => sum + value, 0))
  const currentCash = round2(liquid.get('CURRENT') ?? 0)
  const buffer = computeBuffer(ctx)

  // Regulatory exits and risk limits come first: they do not depend on the buffer.
  planRegulatory(ctx)
  planConcentration(ctx, financialWealth)
  planCryptoBudget(ctx, financialWealth)

  let investable: number | null = null
  let deficit: number | null = null
  if (!buffer) {
    ctx.issues.push(
      'dépenses essentielles inconnues : tampon et montant investissable non calculables'
    )
    ctx.candidates.push({
      action: 'ABSTAIN',
      subject: 'liquidité et apports',
      deltaCeNetEur: null,
      thresholdEur: 0,
      accepted: true,
      reason: 'DATA_QUALITY_TOO_LOW : dépenses essentielles inconnues',
    })
    ctx.recommendations.push({
      id: recommendationId('ABSTAIN', null, null, 'liquidity'),
      book: 'core',
      action: 'ABSTAIN',
      priority: 90,
      accountId: null,
      wrapper: null,
      instrument: null,
      amountEur: null,
      sizing: null,
      timing: {
        mode: 'on_condition',
        notAfter: null,
        condition: 'dépenses essentielles renseignées',
      },
      priceGuard: null,
      executionMode: 'human',
      summary:
        'Pas de recommandation d’apport ni d’épargne : renseignez vos dépenses essentielles mensuelles.',
      why: [
        'Sans elles, le tampon de sécurité et le montant réellement investissable ne sont pas calculables.',
      ],
      attribution: [],
      expectedImpact: { deltaCeNetEur: 0, deltaCeSeEur: 0, taxEur: null, feesEur: 0 },
      confidence: { kind: 'not_applicable' },
      risks: [],
      invalidation: [],
      alternativesRejected: [],
      abstentionCode: 'DATA_QUALITY_TOO_LOW',
      reviewAt: addDays(input.asOf, 7),
      flash: null,
    })
  } else {
    const surplus = liquidTotal - buffer.target
    investable = round2(Math.max(0, surplus))
    deficit = round2(Math.max(0, -surplus))
    if (deficit > 0) {
      ctx.candidates.push({
        action: 'RAISE_CASH',
        subject: 'tampon',
        deltaCeNetEur: null,
        thresholdEur: 0,
        accepted: true,
        reason: 'tampon de sécurité incomplet',
      })
      ctx.recommendations.push({
        id: recommendationId('RAISE_CASH', null, null, 'buffer'),
        book: 'core',
        action: 'RAISE_CASH',
        priority: 10,
        accountId: null,
        wrapper: null,
        instrument: null,
        amountEur: deficit,
        sizing: null,
        timing: {
          mode: 'staged',
          notAfter: null,
          condition: 'affecter les prochains revenus au tampon avant tout investissement',
        },
        priceGuard: null,
        executionMode: 'human',
        summary: `Reconstituer le tampon de sécurité : il manque ${formatEur(deficit)}.`,
        why: [
          `Tampon visé : ${formatEur(buffer.target)} (${buffer.months} mois de dépenses essentielles${buffer.goalReserve > 0 ? ` et ${formatEur(buffer.goalReserve)} réservés aux objectifs proches` : ''}).`,
          `Liquidités disponibles : ${formatEur(liquidTotal)}.`,
          'Aucun nouvel investissement tant que le tampon n’est pas complet ; aucune vente forcée sans besoin daté.',
        ],
        attribution: [{ driver: 'liquidity', deltaCeEur: 0 }],
        expectedImpact: { deltaCeNetEur: 0, deltaCeSeEur: 0, taxEur: null, feesEur: 0 },
        confidence: { kind: 'not_applicable' },
        risks: ['Un imprévu avant la reconstitution obligerait à vendre au mauvais moment.'],
        invalidation: [],
        alternativesRejected: [
          {
            action: 'Investir quand même',
            deltaCeNetEur: null,
            reason: 'le tampon protège d’une vente forcée',
          },
        ],
        abstentionCode: null,
        reviewAt: addDays(input.asOf, 30),
        flash:
          deficit > buffer.spend
            ? {
                flashClass: 'LIQUIDITY',
                severity: 'important',
                dedupeKey: 'liquidity:buffer-deficit',
                deadline: null,
              }
            : null,
      })
    }
    // Investable surplus comes out of the current account first.
    const currentAfterInvesting = Math.max(0, currentCash - investable)
    const idleCurrent = Math.max(0, currentAfterInvesting - buffer.operating)
    planDefensiveLadder(ctx, idleCurrent)
    const blocked = allocationBlocker(ctx)
    if (blocked) {
      abstainOnAllocation(ctx, blocked)
    } else {
      planContributions(ctx, investable)
      planRebalancing(ctx, investable)
    }
  }

  const riskGate = runRiskGate(ctx, { investable, current: currentCash })

  const actionable = ctx.recommendations.filter(
    rec => rec.action !== 'ABSTAIN' && rec.action !== 'HOLD'
  )
  const urgent = actionable.some(rec => rec.flash?.severity === 'critical')
  const recommendations = [...ctx.recommendations].sort(
    (left, right) => left.priority - right.priority || left.id.localeCompare(right.id)
  )
  const headlineText = (() => {
    if (actionable.length === 0) {
      return ctx.recommendations.length > 0
        ? 'Rien à exécuter ce mois-ci : des données manquent pour certaines décisions.'
        : 'Rien à faire ce mois-ci : tout est dans les bandes de la politique.'
    }
    const first = recommendations.find(rec => rec.action !== 'ABSTAIN' && rec.action !== 'HOLD')
    const others = actionable.length - 1
    return `${first?.summary ?? ''}${others > 0 ? ` (${others} autre${others > 1 ? 's' : ''} action${others > 1 ? 's' : ''} ce mois-ci.)` : ' Rien d’autre à faire ce mois-ci.'}`
  })()

  const core = coreByClass(ctx)
  const coreTotal = [...core.values()].reduce((sum, value) => sum + value, 0)
  const byWrapper = new Map<Wrapper, number>()
  for (const holding of input.holdings) {
    const account = ctx.accountsById.get(holding.accountId)
    if (!account) continue
    byWrapper.set(account.wrapper, (byWrapper.get(account.wrapper) ?? 0) + valueOf(holding))
  }
  const byClass = new Map<AssetClass, number>()
  for (const holding of input.holdings) {
    byClass.set(holding.assetClass, (byClass.get(holding.assetClass) ?? 0) + valueOf(holding))
  }
  const cryptoValue = input.holdings
    .filter(holding => holding.assetClass === 'crypto')
    .reduce((sum, holding) => sum + valueOf(holding), 0)
  const staleRules = Object.entries(input.rules)
    .filter(
      ([, rule]) =>
        rule !== null &&
        typeof rule === 'object' &&
        'stale' in rule &&
        (rule as { stale: boolean }).stale
    )
    .map(([key]) => key)
  if (staleRules.length > 0) ctx.issues.push(`règles à re-vérifier : ${staleRules.join(', ')}`)
  if (input.policy.approvedBy === 'seed')
    ctx.issues.push('politique par défaut, pas encore validée par le propriétaire')

  const issues = [...new Set(ctx.issues)]
  const score = Math.max(0, Math.min(1, 1 - 0.08 * issues.length))

  return {
    engineVersion: CORE_ENGINE_VERSION,
    headline: {
      verdict: urgent
        ? 'URGENT'
        : actionable.length > 0
          ? 'ACT'
          : ctx.recommendations.length > 0
            ? 'ABSTAIN'
            : 'HOLD',
      text: headlineText,
    },
    capital: {
      financialWealthEur: financialWealth,
      liquidEur: liquidTotal,
      bufferTargetEur: buffer?.target ?? null,
      bufferMonths: buffer?.months ?? null,
      investableEur: investable,
      deficitEur: deficit,
    },
    exposures: {
      byWrapper: [...byWrapper.entries()]
        .map(([wrapper, valueEur]) => ({ wrapper, valueEur: round2(valueEur) }))
        .sort(
          (left, right) =>
            right.valueEur - left.valueEur || left.wrapper.localeCompare(right.wrapper)
        ),
      byAssetClass: [...byClass.entries()]
        .map(([assetClass, valueEur]) => ({
          assetClass,
          valueEur: round2(valueEur),
          weightOfCore:
            coreTotal > 0 && core.has(assetClass)
              ? round2(((core.get(assetClass) ?? 0) / coreTotal) * 1e4) / 1e4
              : null,
        }))
        .sort(
          (left, right) =>
            right.valueEur - left.valueEur || left.assetClass.localeCompare(right.assetClass)
        ),
      cryptoWeight: financialWealth > 0 ? round2((cryptoValue / financialWealth) * 1e4) / 1e4 : 0,
      largestLines: [...input.holdings]
        .filter(holding => holding.valueEur !== null && holding.assetClass !== 'cash')
        .sort(
          (left, right) =>
            valueOf(right) - valueOf(left) || left.instrumentId.localeCompare(right.instrumentId)
        )
        .slice(0, 5)
        .map(holding => ({
          instrumentId: holding.instrumentId,
          name: holding.name,
          weight:
            financialWealth > 0 ? round2((valueOf(holding) / financialWealth) * 1e4) / 1e4 : 0,
          capped: !holding.isBroadIndex && holding.assetClass === 'equity',
        })),
    },
    recommendations,
    candidates: ctx.candidates,
    riskGate,
    dataQuality: { score: round2(score), issues, staleRules },
  }
}
