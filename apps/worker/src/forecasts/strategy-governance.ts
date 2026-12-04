import type { AlphaRepository } from '@finance-os/db/alpha'
import {
  evaluateStrategyPromotion,
  type GateVerdict,
  type StrategyEvidence,
  type StrategyPreregistration,
} from '@finance-os/finance-engine/evaluation'

/**
 * Daily strategy gate (alphafabric/01_DESIGN.md §5). A strategy PROMOTE is the
 * only verdict the product may report as demonstrated net alpha, so a strategy
 * is judged by `evaluateStrategyPromotion` alone, on prospective evidence net
 * of fees, slippage and taxes (the gate re-checks the hash, rejects rounds
 * issued before registration and stresses the cost model). A backtest never
 * reaches it.
 *
 * No strategy is registered today, and no assembler builds strategy evidence
 * from the registries: production passes `noStrategyEvidence`, so a strategy
 * registered before one exists waits without a verdict instead of being judged
 * on partial evidence.
 */

type Deps = { alpha: Pick<AlphaRepository, 'listRegistrations' | 'recordVerdict'> }

type Registration = Awaited<ReturnType<AlphaRepository['listRegistrations']>>[number]

/** Prospective, net-of-cost evidence of one strategy registration, or null when there is none. */
export type StrategyEvidenceSource = (
  registration: Registration
) => Promise<StrategyEvidence | null> | StrategyEvidence | null

export const noStrategyEvidence: StrategyEvidenceSource = () => null

export type StrategyGovernanceResult = {
  /** Strategy registrations in force (amended ones excluded). */
  registered: number
  evaluated: Array<{ registrationHash: string; verdict: GateVerdict }>
  /** Registrations left without a verdict: no prospective evidence yet. */
  awaitingEvidence: number
}

const isStrategyPreregistration = (value: Record<string, unknown>) =>
  typeof value.strategyRule === 'object' && value.strategyRule !== null

export const runStrategyGovernance = async (
  deps: Deps,
  input: { now: Date; evidenceFor: StrategyEvidenceSource }
): Promise<StrategyGovernanceResult> => {
  const registrations = await deps.alpha.listRegistrations()
  const superseded = new Set(
    registrations.flatMap(row => {
      const amends = (row.preregistration as { amends?: string }).amends
      return amends ? [amends] : []
    })
  )
  const strategies = registrations.filter(
    row =>
      row.kind === 'strategy' &&
      !superseded.has(row.hash) &&
      isStrategyPreregistration(row.preregistration as Record<string, unknown>)
  )
  const evaluated: StrategyGovernanceResult['evaluated'] = []
  let awaitingEvidence = 0
  for (const registration of strategies) {
    const evidence = await input.evidenceFor(registration)
    if (evidence === null) {
      awaitingEvidence += 1
      continue
    }
    const evaluation = evaluateStrategyPromotion(
      // The stored document, as registered: the gate re-checks its hash.
      registration.preregistration as unknown as StrategyPreregistration,
      evidence
    )
    await deps.alpha.recordVerdict({
      registrationHash: registration.hash,
      evaluatedAt: input.now,
      verdict: evaluation.verdict,
      checks: [...evaluation.checks],
      evidence: {
        decisions: evidence.decisions.length,
        forecastRounds: evidence.forecast.rounds.length,
        periods: evidence.strategyReturns.length,
        totalTrials: evidence.totalTrials,
      },
      evidenceKind: 'prospective',
    })
    evaluated.push({ registrationHash: registration.hash, verdict: evaluation.verdict })
  }
  return { registered: strategies.length, evaluated, awaitingEvidence }
}
