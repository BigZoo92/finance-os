import { normalQuantile } from '../../evaluation/normal'
import { quantileAt } from '../../forecast/market/distribution'
import {
  RETURN_QUANTILE_LEVELS,
  type EvidenceLevel,
  type ReturnDistribution,
} from '../../forecast/market/types'
import { tradeCost } from '../../market/costs'
import type { MarketInstrument } from '../../market/types'
import { resolveRule, type TaxRuleKey } from '../../tax/rules'
import { ENGINE_ASSUMPTIONS } from '../assumptions'
import {
  cubeRow,
  evaluateScenarioCube,
  type CubeAccount,
  type CubeCandidate,
} from '../meta/scenario-cube'
import type { MarginalQuantiles } from '../meta/scenario-generator'
import { generateScenarios } from '../meta/scenario-generator'
import type { AssetClass, DecisionAccount } from '../types'
import {
  applyPrimitives,
  buildCandidateSet,
  cloneState,
  EURO_FUND_INSTRUMENT,
  type PortfolioState,
} from './candidates'
import {
  META_ENGINE_VERSION,
  type Candidate,
  type CandidateEvaluation,
  type CandidateMetrics,
  type ForecastSource,
  type MetaDecision,
  type MetaDecisionInput,
  type PrimitiveAction,
  type ShadowDecision,
} from './types'

const LEVELS: readonly number[] = RETURN_QUANTILE_LEVELS
const NO_ACTION_KINDS = new Set(['DO_NOTHING', 'KEEP_CASH', 'HOLD'])
const TRADED_ACTIONS = new Set([
  'BUY',
  'ADD',
  'CONTRIBUTE',
  'REDUCE',
  'SELL',
  'REBALANCE',
  'DE_RISK',
  'MOVE',
  'RAISE_CASH',
])

// ---------------------------------------------------------------------------
// Taxes and costs
// ---------------------------------------------------------------------------

const ruleValue = (input: MetaDecisionInput, key: TaxRuleKey, issues: Set<string>): number => {
  const date = input.core.input.asOf
  try {
    return resolveRule(input.taxRuleSet, key, date).value as number
  } catch {
    issues.add(`règle fiscale ${key} introuvable au ${date} : taux le plus récent utilisé`)
    const versions = [...input.taxRuleSet.rules[key].versions].sort((a, b) =>
      a.validFrom < b.validFrom ? 1 : -1
    )
    return (versions[0]?.value as number | undefined) ?? 0
  }
}

/** Tax rate on positive gains if the account were liquidated at the horizon. */
export const liquidationTaxRate = (
  input: MetaDecisionInput,
  account: DecisionAccount,
  issues: Set<string>
) => {
  const years = account.openedAt
    ? (Date.parse(input.core.input.asOf) - Date.parse(account.openedAt)) / (365.25 * 86_400_000)
    : 0
  switch (account.wrapper) {
    case 'CTO':
      return (
        ruleValue(input, 'pfu.incomeTaxRate', issues) +
        ruleValue(input, 'socialLevies.patrimoine', issues)
      )
    case 'CRYPTO':
      return (
        ruleValue(input, 'crypto.incomeTaxRate', issues) +
        ruleValue(input, 'socialLevies.patrimoine', issues)
      )
    case 'PEA':
    case 'PEA_PME': {
      const levies = ruleValue(input, 'socialLevies.placement', issues)
      if (!account.openedAt)
        issues.add(
          `date d’ouverture inconnue (${account.displayName}) : PEA supposé de moins de 5 ans`
        )
      return years >= ruleValue(input, 'pea.holdingPeriodYears', issues)
        ? levies
        : levies + ruleValue(input, 'pfu.incomeTaxRate', issues)
    }
    case 'ASSURANCE_VIE': {
      const levies = ruleValue(input, 'socialLevies.reducedRateProducts', issues)
      const incomeTax =
        years >= ruleValue(input, 'assuranceVie.holdingPeriodYears', issues)
          ? ruleValue(input, 'assuranceVie.reducedIncomeTaxRate', issues)
          : ruleValue(input, 'pfu.incomeTaxRate', issues)
      issues.add('assurance-vie : abattement annuel ignoré (hypothèse prudente)')
      return levies + incomeTax
    }
    case 'PER':
      issues.add('PER : déduction à l’entrée et imposition du capital à la sortie non modélisées')
      return (
        ruleValue(input, 'pfu.incomeTaxRate', issues) +
        ruleValue(input, 'socialLevies.patrimoine', issues)
      )
    default:
      return 0
  }
}

const cashRate = (input: MetaDecisionInput, account: DecisionAccount) => {
  const rules = input.core.input.rules
  if (account.wrapper === 'LIVRET_A') return rules.livretARate?.value ?? 0
  if (account.wrapper === 'LDDS') return rules.lddsRate?.value ?? 0
  if (account.wrapper === 'LEP') return rules.lepRate?.value ?? 0
  return 0
}

const instrumentMeta = (input: MetaDecisionInput, instrumentId: string): MarketInstrument => {
  const holding = input.core.input.holdings.find(item => item.instrumentId === instrumentId)
  const vehicle = input.vehicles.find(item => item.instrumentId === instrumentId)
  const assetClass = (holding?.assetClass ?? vehicle?.assetClass ?? 'other') as AssetClass
  return {
    id: instrumentId,
    name: holding?.name ?? vehicle?.name ?? instrumentId,
    kind: assetClass === 'crypto' || assetClass === 'stablecoin' ? 'crypto' : 'etf',
    assetClass,
    currency: 'EUR',
    calendar: assetClass === 'crypto' || assetClass === 'stablecoin' ? 'CRYPTO' : 'XPAR',
    distribution: 'unknown',
    isBroadIndex: holding?.isBroadIndex ?? true,
    peaEligible: holding?.peaEligible ?? vehicle?.peaEligible ?? null,
    listedFrom: null,
    tradable: true,
  }
}

const candidateCosts = (
  input: MetaDecisionInput,
  accounts: readonly DecisionAccount[],
  candidate: Candidate,
  issues: Set<string>
) => {
  let fees = 0
  let taxes = 0
  for (const primitive of candidate.primitives) {
    if (!TRADED_ACTIONS.has(primitive.action) || !primitive.instrumentId) continue
    const account = accounts.find(item => item.id === primitive.accountId)
    const venue = account?.venueId ?? null
    let schedule = venue ? input.feeScheduleOfVenue[venue] : undefined
    if (!schedule) {
      issues.add(
        `barème de frais inconnu pour ${venue ?? account?.displayName ?? primitive.accountId} : barème prudent appliqué`
      )
      schedule = 'ibkr'
    }
    fees += tradeCost(input.costModel, {
      venueId: schedule,
      instrument: instrumentMeta(input, primitive.instrumentId),
      notionalEur: primitive.amountEur,
    }).totalEur
  }
  // Sale taxes come from the Wealth Core's own estimate, prorated to the amount sold.
  for (const id of candidate.coreRecommendationIds) {
    const rec = input.core.output.recommendations.find(item => item.id === id)
    if (!rec || rec.expectedImpact.taxEur === null || !rec.amountEur) continue
    const sold = candidate.primitives
      .filter(
        primitive =>
          primitive.instrumentId === rec.instrument?.id &&
          primitive.accountId === rec.accountId &&
          !['BUY', 'ADD', 'CONTRIBUTE', 'PARK'].includes(primitive.action)
      )
      .reduce((sum, primitive) => sum + primitive.amountEur, 0)
    taxes += rec.expectedImpact.taxEur * (sold / rec.amountEur)
  }
  return { fees, taxes }
}

// ---------------------------------------------------------------------------
// Marginal distributions
// ---------------------------------------------------------------------------

const degenerate = (value: number): MarginalQuantiles => ({
  levels: LEVELS,
  quantiles: LEVELS.map(() => value),
})

const lognormal = (logMean: number, logSd: number): MarginalQuantiles => ({
  levels: LEVELS,
  quantiles: LEVELS.map(level => Math.exp(logMean + logSd * normalQuantile(level)) - 1),
})

/** Widens a distribution around its median by `factor` (proxy with idiosyncratic risk). */
const widened = (distribution: ReturnDistribution, factor: number): MarginalQuantiles => {
  const median = quantileAt(distribution, 0.5)
  return {
    levels: distribution.levels,
    quantiles: distribution.quantiles.map(value =>
      Math.max(-1, median + (value - median) * factor)
    ),
  }
}

type Marginals = {
  marginals: MarginalQuantiles[][]
  sources: Record<string, ForecastSource>
  evidence: EvidenceLevel[]
}

const buildMarginals = (
  input: MetaDecisionInput,
  instrumentIds: readonly string[],
  use: 'reference' | 'aggregate',
  issues: Set<string>
): Marginals => {
  const sources: Record<string, ForecastSource> = {}
  const evidence: EvidenceLevel[] = []
  const riskFreeOf = (horizonLabel: string) => {
    for (const byHorizon of input.forecasts.values()) {
      const forecast = byHorizon.get(horizonLabel)
      if (forecast) return forecast.reference.riskFree
    }
    return 0
  }
  const marginals = instrumentIds.map(instrumentId =>
    input.horizons.map(horizon => {
      if (instrumentId === EURO_FUND_INSTRUMENT) {
        sources[instrumentId] = 'deterministic'
        return degenerate((1 + input.config.euroFundRate) ** horizon.years - 1)
      }
      const own = input.forecasts.get(instrumentId)?.get(horizon.label)
      if (own) {
        sources[instrumentId] = 'forecast'
        evidence.push(own.evidenceLevel)
        return use === 'reference' ? own.reference : own.aggregate
      }
      const proxy = input.proxies.get(instrumentId)
      const proxied = proxy ? input.forecasts.get(proxy.proxyId)?.get(horizon.label) : undefined
      if (proxy && proxied) {
        sources[instrumentId] = 'proxy'
        const base = use === 'reference' ? proxied.reference : proxied.aggregate
        const sd = Math.max(1e-9, base.stdev)
        const factor = Math.sqrt(sd * sd + proxy.extraAnnualVolatility ** 2 * horizon.years) / sd
        return widened(base, factor)
      }
      const assetClass = (input.core.input.holdings.find(item => item.instrumentId === instrumentId)
        ?.assetClass ??
        input.vehicles.find(item => item.instrumentId === instrumentId)?.assetClass ??
        'other') as AssetClass
      const prior = ENGINE_ASSUMPTIONS.classes[assetClass] ?? ENGINE_ASSUMPTIONS.classes.other
      sources[instrumentId] = 'class_prior'
      issues.add(
        `aucune prévision pour ${instrumentId} : hypothèse de classe (${assetClass}) utilisée`
      )
      const riskFreeLog = Math.log(1 + riskFreeOf(horizon.label))
      const sigma = prior.volatility
      return lognormal(
        riskFreeLog + (prior.excessReturn - (sigma * sigma) / 2) * horizon.years,
        sigma * Math.sqrt(horizon.years)
      )
    })
  )
  return { marginals, sources, evidence }
}

const correlationMatrix = (
  input: MetaDecisionInput,
  instrumentIds: readonly string[],
  issues: Set<string>
) => {
  const position = new Map(input.correlation.instrumentIds.map((id, index) => [id, index]))
  const rowOf = (id: string) =>
    position.get(id) ?? position.get(input.proxies.get(id)?.proxyId ?? '') ?? null
  return instrumentIds.map((left, i) =>
    Float64Array.from(instrumentIds, (right, j) => {
      if (i === j) return 1
      const a = rowOf(left)
      const b = rowOf(right)
      if (a === null || b === null) {
        if (left !== EURO_FUND_INSTRUMENT && right !== EURO_FUND_INSTRUMENT) {
          issues.add(`corrélation inconnue entre ${left} et ${right} : supposée nulle`)
        }
        return 0
      }
      return Number((input.correlation.matrix[a] as ArrayLike<number>)[b] ?? 0)
    })
  )
}

// ---------------------------------------------------------------------------
// Risk aversion
// ---------------------------------------------------------------------------

/**
 * Relative risk aversion implied by the owner's policy (reverse optimisation):
 * the γ that makes the policy's risky mix optimal for a CRRA investor,
 * γ = μ_p / (α · σ_p²), with μ_p, σ_p the excess return and volatility of the
 * policy's risky core and α its risky share, from the reference forecasts of
 * one representative instrument per class. The utility then agrees with the
 * owner's strategic allocation instead of overriding it.
 */
export const impliedRiskAversion = (input: MetaDecisionInput) => {
  const { config } = input
  if (config.riskAversionOverride !== null)
    return { value: config.riskAversionOverride, source: 'override' as const }
  const main = input.horizons[input.horizons.length - 1]
  if (!main) return { value: ENGINE_ASSUMPTIONS.riskAversion, source: 'default' as const }
  const targets = Object.entries(input.core.input.policy.coreTargets).filter(
    ([, weight]) => (weight ?? 0) > 0
  ) as Array<[AssetClass, number]>
  let mean = 0
  let variance = 0
  let riskyShare = 0
  const members: Array<{ weight: number; sd: number; id: string }> = []
  for (const [assetClass, weight] of targets) {
    if (assetClass === 'money_market' || assetClass === 'cash' || assetClass === 'euro_fund')
      continue
    const representative = input.core.input.holdings.find(
      holding =>
        holding.assetClass === assetClass &&
        input.forecasts.get(holding.instrumentId)?.get(main.label)
    )
    const forecast = representative
      ? input.forecasts.get(representative.instrumentId)?.get(main.label)
      : undefined
    if (!forecast || !representative)
      return { value: ENGINE_ASSUMPTIONS.riskAversion, source: 'default' as const }
    const excess = Math.log(1 + forecast.reference.mean) - Math.log(1 + forecast.reference.riskFree)
    mean += (weight * excess) / main.years
    riskyShare += weight
    members.push({
      weight,
      sd: forecast.reference.stdev / Math.sqrt(main.years),
      id: representative.instrumentId,
    })
  }
  const index = new Map(input.correlation.instrumentIds.map((id, position) => [id, position]))
  for (const a of members) {
    for (const b of members) {
      const i = index.get(a.id)
      const j = index.get(b.id)
      const rho =
        a.id === b.id
          ? 1
          : i !== undefined && j !== undefined
            ? Number((input.correlation.matrix[i] as ArrayLike<number>)[j] ?? 0)
            : 0
      variance += a.weight * b.weight * a.sd * b.sd * rho
    }
  }
  if (!(mean > 0) || !(variance > 0) || !(riskyShare > 0))
    return { value: ENGINE_ASSUMPTIONS.riskAversion, source: 'default' as const }
  // Weights are fractions of the core; the risky mix's own mean/variance per unit risky share.
  const mixMean = mean / riskyShare
  const mixVariance = variance / (riskyShare * riskyShare)
  const gamma = mixMean / (riskyShare * mixVariance)
  const { min, max } = config.riskAversionBounds
  return { value: Math.min(max, Math.max(min, gamma)), source: 'implied_by_policy' as const }
}

// ---------------------------------------------------------------------------
// The decision
// ---------------------------------------------------------------------------

const liquidationValue = (
  state: PortfolioState,
  accounts: readonly DecisionAccount[],
  cubeAccounts: readonly CubeAccount[]
) => {
  let value = [...state.cash.values()].reduce((sum, amount) => sum + amount, 0)
  accounts.forEach((account, index) => {
    const positions = state.positions.filter(position => position.accountId === account.id)
    const gain = positions.reduce(
      (sum, position) => sum + position.valueEur - position.costBasisEur,
      0
    )
    value += positions.reduce((sum, position) => sum + position.valueEur, 0)
    value -= Math.max(0, gain) * (cubeAccounts[index]?.liquidationTaxRate ?? 0)
  })
  return value
}

const totalWealth = (state: PortfolioState) =>
  state.positions.reduce((sum, position) => sum + position.valueEur, 0) +
  [...state.cash.values()].reduce((sum, value) => sum + value, 0)

export const runMetaDecision = (input: MetaDecisionInput): MetaDecision => {
  const issues = new Set<string>()
  const set = buildCandidateSet(input)
  for (const issue of set.issues) issues.add(issue)
  const accounts = set.accounts
  const accountIndex = new Map(accounts.map((account, index) => [account.id, index]))

  // Candidate states, feasibility and costs.
  type Prepared = {
    candidate: Candidate
    state: PortfolioState
    violations: string[]
    fees: number
    taxes: number
  }
  const prepared: Prepared[] = set.candidates.map(candidate => {
    const state = cloneState(set.baseline)
    const problems = applyPrimitives(state, candidate.primitives)
    const { fees, taxes } = candidateCosts(input, accounts, candidate, issues)
    return { candidate, state, violations: [...candidate.violations, ...problems], fees, taxes }
  })

  const instrumentIds = [
    ...new Set(
      prepared.flatMap(item => item.state.positions.map(position => position.instrumentId))
    ),
  ].sort()
  const risk = impliedRiskAversion(input)
  const cubeAccounts: CubeAccount[] = accounts.map(account => ({
    liquidationTaxRate: liquidationTaxRate(input, account, issues),
    cashYield: input.horizons.map(horizon => (1 + cashRate(input, account)) ** horizon.years - 1),
    lossOffset: true,
  }))
  // W0 is today's after-tax liquidation value, the same basis as the scenario
  // wealth: latent taxes on existing gains are not counted as a future loss.
  const initialWealth = liquidationValue(set.baseline, accounts, cubeAccounts)
  const grossWealth = totalWealth(set.baseline)
  const goal = input.core.input.goals.reduce((sum, goal) => sum + goal.targetAmountEur, 0)
  const correlation = correlationMatrix(input, instrumentIds, issues)

  const evaluate = (members: readonly Prepared[], use: 'reference' | 'aggregate') => {
    const { marginals, sources, evidence } = buildMarginals(input, instrumentIds, use, issues)
    const scenarios = generateScenarios({
      marginals,
      correlation,
      scenarioCount: input.config.scenarioCount,
      seed: input.config.seed,
    })
    if (scenarios.appliedJitter > 0)
      issues.add(`matrice de corrélation réparée (δ = ${scenarios.appliedJitter.toExponential(1)})`)
    const instrumentIndex = new Map(instrumentIds.map((id, index) => [id, index]))
    const candidates: CubeCandidate[] = members.map(member => ({
      label: member.candidate.id,
      positions: member.state.positions
        .filter(position => position.valueEur > 0.005)
        .map(position => ({
          account: accountIndex.get(position.accountId) as number,
          instrument: instrumentIndex.get(position.instrumentId) as number,
          valueEur: position.valueEur,
          costBasisEur: position.costBasisEur,
        })),
      cashEur: Float64Array.from(accounts, account => member.state.cash.get(account.id) ?? 0),
      immediateCostEur: member.fees + member.taxes,
    }))
    const result = evaluateScenarioCube({
      instrumentCount: instrumentIds.length,
      horizons: input.horizons.map(horizon => ({ years: horizon.years, label: horizon.label })),
      scenarioCount: scenarios.scenarioCount,
      returns: scenarios.returns,
      accounts: cubeAccounts,
      candidates,
      utility: {
        relativeRiskAversion: risk.value,
        initialWealthEur: initialWealth,
        ...(goal > 0 ? { goalThresholdEur: input.horizons.map(() => goal) } : {}),
      },
      baselineIndex: 0,
    })
    const metricsOf = (index: number): CandidateMetrics[] =>
      input.horizons.map((horizon, h) => {
        const row = cubeRow(result, index, h)
        return {
          horizon: horizon.label,
          meanWealthEur: row.meanWealthEur,
          certaintyEquivalentEur: row.certaintyEquivalentEur,
          deltaCeEur: row.deltaCeEur,
          deltaCeStdErrEur: row.deltaCeStdErrEur,
          cvar95Eur: row.cvar95Eur,
          probLoss: row.probBelowInitial,
          probBelowGoal: row.probBelowGoal,
        }
      })
    return { metricsOf, sources, evidence }
  }

  // Core and shadow candidates use the reference distributions: no alpha tilt
  // in the core. Promoted satellite candidates are scored on the aggregate.
  const baseline = prepared[0] as Prepared
  const promotedSatellites = prepared.filter(item => item.candidate.origin === 'satellite_promoted')
  const coreMembers = prepared.filter(item => item.candidate.origin !== 'satellite_promoted')
  const core = evaluate(coreMembers, 'reference')
  const metrics = new Map<Prepared, CandidateMetrics[]>()
  coreMembers.forEach((member, index) => metrics.set(member, core.metricsOf(index)))
  let alphaTiltApplied = false
  if (promotedSatellites.length > 0) {
    const tilted = evaluate([baseline, ...promotedSatellites], 'aggregate')
    promotedSatellites.forEach((member, index) => metrics.set(member, tilted.metricsOf(index + 1)))
    alphaTiltApplied = true
  }

  // Selection per resource, against doing nothing.
  const main = input.horizons.length - 1
  const threshold = (item: Prepared) =>
    Math.max(
      input.core.input.policy.minActionGainEur,
      input.config.significanceMultiplier * ((metrics.get(item) ?? [])[main]?.deltaCeStdErrEur ?? 0)
    )
  const status = new Map<
    Prepared,
    { status: CandidateEvaluation['status']; reason: string | null }
  >()
  const resources = [...new Set(prepared.slice(1).map(item => item.candidate.resource))]
  const selected: Prepared[] = []
  for (const resource of resources) {
    const options = prepared.filter(item => item.candidate.resource === resource)
    const mandatory = options.some(item => item.candidate.mandatory)
    for (const item of options) {
      if (item.violations.length > 0)
        status.set(item, { status: 'infeasible', reason: item.violations.join(' ; ') })
    }
    const feasible = options.filter(item => item.violations.length === 0)
    const gain = (item: Prepared) =>
      (metrics.get(item) ?? [])[main]?.deltaCeEur ?? Number.NEGATIVE_INFINITY
    const ranked = [...feasible].sort(
      (a, b) => gain(b) - gain(a) || (a.candidate.id < b.candidate.id ? -1 : 1)
    )
    const noAction = feasible.find(item => NO_ACTION_KINDS.has(item.candidate.kind)) ?? null
    let choice: Prepared | null = null
    if (mandatory) {
      choice = ranked.find(item => item.candidate.mandatory) ?? ranked[0] ?? null
    } else {
      choice =
        ranked.find(
          item => !NO_ACTION_KINDS.has(item.candidate.kind) && gain(item) > threshold(item)
        ) ?? noAction
    }
    for (const item of feasible) {
      if (item === choice) continue
      const reason =
        choice &&
        NO_ACTION_KINDS.has(choice.candidate.kind) &&
        !NO_ACTION_KINDS.has(item.candidate.kind)
          ? `gain ${gain(item).toFixed(0)} € sous le seuil ${threshold(item).toFixed(0)} € (minimum et ${input.config.significanceMultiplier} erreurs-types)`
          : choice
            ? `moins bon que « ${choice.candidate.label} » (${gain(item).toFixed(0)} € contre ${gain(choice).toFixed(0)} €)`
            : 'aucun choix possible'
      status.set(item, { status: 'rejected', reason })
    }
    if (choice) {
      status.set(choice, { status: 'selected', reason: null })
      selected.push(choice)
    } else {
      issues.add(`ressource ${resource} : aucun candidat réalisable, décision du cœur conservée`)
    }
  }
  status.set(baseline, { status: 'selected', reason: null })

  // The combined plan and its risk gate.
  const planPrimitives = selected.flatMap(item => item.candidate.primitives)
  const planState = cloneState(set.baseline)
  applyPrimitives(planState, planPrimitives)
  const planItem: Prepared = {
    candidate: {
      ...baseline.candidate,
      id: 'plan',
      kind: 'CORE_PLAN',
      label: 'Plan retenu',
      primitives: planPrimitives,
    },
    state: planState,
    violations: [],
    fees: selected.reduce((sum, item) => sum + item.fees, 0),
    taxes: selected.reduce((sum, item) => sum + item.taxes, 0),
  }
  const combined = evaluate([baseline, planItem], 'reference')
  const planMetrics = combined.metricsOf(1)
  const doNothing = combined.metricsOf(0)
  const tolerance = input.core.input.household.maxDrawdownTolerance
  const planCvar = planMetrics[main]?.cvar95Eur ?? 0
  const baseCvar = doNothing[main]?.cvar95Eur ?? 0
  const gateFailed =
    tolerance !== null && planCvar < -tolerance * initialWealth && planCvar < baseCvar
  const riskGate = {
    passed: !gateFailed,
    detail:
      tolerance === null
        ? 'tolérance de perte non déclarée : contrôle CVaR non appliqué'
        : `CVaR 95 % du plan ${planCvar.toFixed(0)} € pour une tolérance de ${(-tolerance * initialWealth).toFixed(0)} €`,
  }
  if (gateFailed)
    issues.add('le plan dépasse la tolérance de perte déclarée : à revoir avant exécution')

  const evaluations: CandidateEvaluation[] = prepared.map(item => ({
    ...item.candidate,
    violations: item.violations,
    immediateCostEur: item.fees + item.taxes,
    feesEur: item.fees,
    taxesEur: item.taxes,
    metrics: metrics.get(item) ?? [],
    status: status.get(item)?.status ?? 'rejected',
    rejectionReason: status.get(item)?.reason ?? null,
  }))

  // Shadow decisions: every serious alternative that was not taken.
  const shadow: ShadowDecision[] = evaluations
    .filter(
      evaluation =>
        evaluation.status !== 'selected' &&
        (evaluation.origin === 'satellite_shadow' ||
          evaluation.violations.includes('fiscalité de la vente inconnue') ||
          ((evaluation.metrics[main]?.deltaCeEur ?? 0) > 0 && evaluation.status === 'rejected'))
    )
    .map(evaluation => ({
      candidateId: evaluation.id,
      resource: evaluation.resource,
      kind: evaluation.kind,
      reason: evaluation.rejectionReason ?? evaluation.violations.join(' ; '),
      deltaCeEur: evaluation.metrics[main]?.deltaCeEur ?? null,
      primitives: evaluation.primitives,
    }))

  const order: EvidenceLevel[] = ['NONE', 'DEMOTED', 'BACKTEST_ONLY', 'SHADOW', 'PROMOTED']
  const level = core.evidence.reduce<EvidenceLevel>(
    (best, value) => (order.indexOf(value) > order.indexOf(best) ? value : best),
    'NONE'
  )
  return {
    version: META_ENGINE_VERSION,
    horizons: input.horizons.map(horizon => horizon.label),
    scenarioCount: input.config.scenarioCount,
    seed: input.config.seed,
    riskAversion: risk,
    initialWealthEur: grossWealth,
    initialNetWealthEur: initialWealth,
    candidates: evaluations,
    selected: evaluations.filter(
      evaluation => evaluation.status === 'selected' && evaluation.kind !== 'DO_NOTHING'
    ),
    plan: {
      primitives: planPrimitives,
      metrics: planMetrics,
      immediateCostEur: planItem.fees + planItem.taxes,
      riskGate,
    },
    doNothing,
    shadow,
    evidence: {
      level,
      alphaTiltApplied,
      statement: alphaTiltApplied
        ? 'Une stratégie satellite promue influence ce plan, dans la limite de son poids de preuve.'
        : 'Aucun avantage prédictif démontré : le cœur suit la politique et la distribution de référence M0.',
    },
    forecastSources: core.sources,
    issues: [...issues].sort(),
  }
}

export type { PrimitiveAction }
