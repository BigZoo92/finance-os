import { performanceMetrics, type PerformanceMetrics } from '../backtest/metrics'
import {
  simulatePortfolio,
  type SimAccount,
  type SimCashFlow,
  type SimOrder,
  type SimPosition,
  type SimTaxRegime,
  type SimulationResult,
} from '../backtest/portfolio-simulator'
import type { CandidateEvaluation, PrimitiveAction } from '../decision/meta-engine/types'
import type { DecisionAccount, DecisionHolding, RulesInput, Wrapper } from '../decision/types'
import type { CostModel } from '../market/costs'
import type { MarketIndex, PanelMode } from '../market/panel'
import type { IsoDate, IsoInstant } from '../market/types'
import type { TaxRuleSet } from '../tax/rules'

/**
 * Counterfactual portfolios. Every arm starts from the household as it stood
 * at the first episode and follows a rule over the candidates each episode
 * recorded AT DECISION TIME — the alternatives are never rebuilt after the
 * fact. All arms share the price paths, the fill rule (next session after
 * the decision), the cost model and the taxes of the portfolio simulator.
 */

export type CounterfactualArmName =
  | 'DO_NOTHING'
  | 'CORE_ONLY'
  | 'ADVISOR_ALL'
  | 'ADVISOR_PROMOTED_ONLY'
  | 'NO_FLASH'
  | 'FLASH_ONLY'
  | 'PASSIVE_REFERENCE'
  | 'EQUAL_ALPHA'
  | 'CURRENT_CHAMPION'
  | `CHALLENGER:${string}`

export type EpisodeForCounterfactual = {
  readonly id: string
  readonly decidedAt: IsoInstant
  readonly flash: boolean
  readonly candidates: readonly CandidateEvaluation[]
  readonly holdings: readonly DecisionHolding[]
  readonly accounts: readonly DecisionAccount[]
  readonly rules: Pick<RulesInput, 'livretARate' | 'lddsRate' | 'lepRate'>
}

const NO_ACTION = new Set(['DO_NOTHING', 'KEEP_CASH', 'HOLD'])

/** What the meta engine selected, optionally for every resource but one. */
export const selectedPrimitives = (episode: EpisodeForCounterfactual, exceptResource?: string) =>
  episode.candidates
    .filter(
      candidate =>
        candidate.status === 'selected' &&
        !NO_ACTION.has(candidate.kind) &&
        candidate.resource !== exceptResource
    )
    .flatMap(candidate => candidate.primitives)

/** Shadow satellite candidates blocked only because their strategy is not promoted. */
const shadowSatellites = (episode: EpisodeForCounterfactual, strategyId?: string) =>
  episode.candidates
    .filter(
      candidate =>
        candidate.kind === 'SATELLITE' &&
        candidate.origin === 'satellite_shadow' &&
        candidate.violations.every(violation => violation === 'stratégie non promue') &&
        (strategyId === undefined || candidate.label.startsWith(`${strategyId} `))
    )
    .flatMap(candidate => candidate.primitives)

export const primitivesForArm = (
  arm: CounterfactualArmName,
  episode: EpisodeForCounterfactual
): PrimitiveAction[] => {
  switch (arm) {
    case 'DO_NOTHING':
      return []
    case 'ADVISOR_ALL':
    case 'ADVISOR_PROMOTED_ONLY':
    case 'CURRENT_CHAMPION':
      // Selected satellites are promoted by construction.
      return selectedPrimitives(episode)
    case 'NO_FLASH':
      return episode.flash ? [] : selectedPrimitives(episode)
    case 'FLASH_ONLY':
      return episode.flash ? selectedPrimitives(episode) : []
    case 'CORE_ONLY': {
      // The Wealth Core's own proposal for every resource, whatever won.
      const byResource = new Map<string, CandidateEvaluation>()
      for (const candidate of episode.candidates) {
        if (
          candidate.origin === 'wealth_core' &&
          candidate.violations.length === 0 &&
          !byResource.has(candidate.resource)
        ) {
          byResource.set(candidate.resource, candidate)
        }
      }
      return [...byResource.values()].flatMap(candidate => candidate.primitives)
    }
    case 'PASSIVE_REFERENCE':
      // The policy routine: invest the surplus by the policy weights, never sell, never park.
      return episode.candidates
        .filter(candidate => candidate.kind === 'CORE_PLAN' && candidate.violations.length === 0)
        .flatMap(candidate =>
          candidate.primitives.filter(
            primitive => primitive.action === 'BUY' || primitive.action === 'CONTRIBUTE'
          )
        )
    case 'EQUAL_ALPHA':
      return [...selectedPrimitives(episode), ...shadowSatellites(episode)]
    default:
      return [
        ...selectedPrimitives(episode),
        ...shadowSatellites(episode, arm.slice('CHALLENGER:'.length)),
      ]
  }
}

const REGIME_OF: Readonly<Record<Wrapper, SimTaxRegime>> = {
  PEA: 'pea',
  PEA_PME: 'pea',
  CTO: 'cto',
  CRYPTO: 'crypto',
  ASSURANCE_VIE: 'assurance_vie',
  PER: 'per',
  LIVRET_A: 'regulated_savings',
  LDDS: 'regulated_savings',
  LEP: 'regulated_savings',
  CURRENT: 'current',
  SAVINGS_OTHER: 'current',
  OTHER: 'current',
}

const isCash = (holding: DecisionHolding) =>
  holding.assetClass === 'cash' || holding.instrumentId.startsWith('cash:')

export type PlanSimulationInput = {
  readonly index: MarketIndex
  readonly mode: PanelMode
  readonly priceCutoff: IsoInstant
  /** Episodes in decision order; the first one fixes the starting portfolio. */
  readonly episodes: readonly EpisodeForCounterfactual[]
  readonly valuationDates: readonly IsoDate[]
  readonly costModel: CostModel
  readonly feeScheduleOfVenue: Readonly<Record<string, string>>
  readonly taxRuleSet: TaxRuleSet
}

export type CounterfactualInput = PlanSimulationInput & {
  readonly arms: readonly CounterfactualArmName[]
}

export type CounterfactualArmResult = {
  readonly arm: CounterfactualArmName
  readonly simulation: SimulationResult
  readonly metrics: PerformanceMetrics
}

/** A named rule giving, for each episode, the actions the plan takes. */
export type Plan<Name extends string = string> = {
  readonly name: Name
  readonly primitivesOf: (episode: EpisodeForCounterfactual) => readonly PrimitiveAction[]
}

export const runCounterfactuals = (input: CounterfactualInput): CounterfactualArmResult[] =>
  simulatePlans(
    input,
    input.arms.map(arm => ({ name: arm, primitivesOf: episode => primitivesForArm(arm, episode) }))
  ).map(({ name, simulation, metrics }) => ({ arm: name, simulation, metrics }))

/** Simulates each plan from the first episode's portfolio on shared prices, costs and taxes. */
export const simulatePlans = <Name extends string>(
  input: PlanSimulationInput,
  plans: ReadonlyArray<Plan<Name>>
): Array<{ name: Name; simulation: SimulationResult; metrics: PerformanceMetrics }> => {
  const first = input.episodes[0]
  if (!first) return []
  const start = first.decidedAt.slice(0, 10)
  const accountIds = new Set<string>(first.accounts.map(account => account.id))
  for (const episode of input.episodes) {
    for (const candidate of episode.candidates) {
      for (const primitive of candidate.primitives) accountIds.add(primitive.accountId)
    }
  }
  const declared = new Map(
    input.episodes.flatMap(episode => episode.accounts).map(account => [account.id, account])
  )
  const rate = (wrapper: Wrapper) =>
    wrapper === 'LIVRET_A'
      ? first.rules.livretARate?.value
      : wrapper === 'LDDS'
        ? first.rules.lddsRate?.value
        : wrapper === 'LEP'
          ? first.rules.lepRate?.value
          : undefined
  const accounts: SimAccount[] = [...accountIds].sort().map(id => {
    const account = declared.get(id)
    // Virtual accounts (`virtual:LEP`) take their wrapper from their id.
    const wrapper = (account?.wrapper ?? id.replace('virtual:', '')) as Wrapper
    const cashRate = rate(wrapper)
    return {
      id,
      wrapper,
      regime: REGIME_OF[wrapper] ?? 'current',
      venueId: account?.venueId ? (input.feeScheduleOfVenue[account.venueId] ?? 'ibkr') : 'none',
      openedAt: account?.openedAt ?? null,
      ...(cashRate === undefined ? {} : { cashRate: () => cashRate }),
    }
  })
  const initialCash: Record<string, number> = {}
  const initialPositions: SimPosition[] = []
  for (const holding of first.holdings) {
    if (holding.valueEur === null) continue
    if (isCash(holding))
      initialCash[holding.accountId] = (initialCash[holding.accountId] ?? 0) + holding.valueEur
    else
      initialPositions.push({
        accountId: holding.accountId,
        instrumentId: holding.instrumentId,
        valueEur: holding.valueEur,
        costBasisEur: holding.costBasisEur ?? holding.valueEur,
      })
  }

  return plans.map(({ name, primitivesOf }) => {
    const orders: SimOrder[] = []
    const cashFlows: SimCashFlow[] = []
    for (const episode of input.episodes) {
      const day = episode.decidedAt.slice(0, 10)
      for (const [index, primitive] of primitivesOf(episode).entries()) {
        const id = `${episode.id}:${name}:${index}`
        if (primitive.action === 'PARK') {
          if (primitive.fundingAccountId)
            cashFlows.push({
              date: day,
              accountId: primitive.fundingAccountId,
              amountEur: -primitive.amountEur,
            })
          cashFlows.push({
            date: day,
            accountId: primitive.accountId,
            amountEur: primitive.amountEur,
          })
        } else if (
          ['BUY', 'ADD', 'CONTRIBUTE'].includes(primitive.action) &&
          primitive.instrumentId
        ) {
          // Money moves to the investing account first, then the order fills next session.
          if (primitive.fundingAccountId && primitive.fundingAccountId !== primitive.accountId) {
            cashFlows.push({
              date: day,
              accountId: primitive.fundingAccountId,
              amountEur: -primitive.amountEur,
            })
            cashFlows.push({
              date: day,
              accountId: primitive.accountId,
              amountEur: primitive.amountEur,
            })
          }
          orders.push({
            id,
            decidedAt: episode.decidedAt,
            accountId: primitive.accountId,
            instrumentId: primitive.instrumentId,
            side: 'BUY',
            amountEur: primitive.amountEur,
            label: `${name} ${primitive.action}`,
          })
        } else if (primitive.instrumentId) {
          const held = episode.holdings.find(
            holding =>
              holding.accountId === primitive.accountId &&
              holding.instrumentId === primitive.instrumentId
          )?.valueEur
          orders.push({
            id,
            decidedAt: episode.decidedAt,
            accountId: primitive.accountId,
            instrumentId: primitive.instrumentId,
            side: 'SELL',
            sellFraction: held && held > 0 ? Math.min(1, primitive.amountEur / held) : 1,
            label: `${name} ${primitive.action}`,
          })
        }
      }
    }
    const simulation = simulatePortfolio({
      index: input.index,
      mode: input.mode,
      priceCutoff: input.priceCutoff,
      accounts,
      initialPositions,
      initialCash,
      orders,
      cashFlows,
      start,
      valuationDates: input.valuationDates,
      costModel: input.costModel,
      taxRuleSet: input.taxRuleSet,
    })
    const metrics = performanceMetrics(
      simulation.valuations.map(valuation => ({
        date: valuation.date,
        valueEur: valuation.liquidationNetEur,
        // Internal transfers net to zero: only external flows would count.
        cumulativeExternalFlowsEur: valuation.cumulativeExternalFlowsEur,
      })),
      12
    )
    return { name, simulation, metrics }
  })
}
