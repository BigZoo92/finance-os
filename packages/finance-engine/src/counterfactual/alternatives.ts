import { computePostmortem, type Postmortem } from '../attribution/postmortem'
import type { CandidateMetrics, PrimitiveAction } from '../decision/meta-engine/types'
import { regularizedIncompleteBeta } from '../evaluation/special-functions'
import type { IsoDate } from '../market/types'
import {
  selectedPrimitives,
  simulatePlans,
  type EpisodeForCounterfactual,
  type PlanSimulationInput,
} from './arms'

/**
 * Shadow decisions, scored. Each serious alternative the meta engine did not
 * take was frozen at decision time; once a horizon has passed it is replayed
 * against what was actually selected — same starting portfolio, same prices,
 * fills, costs and taxes, only that resource's choice swapped. One outcome
 * proves nothing about the process (a rejected plan that won is bad luck
 * unless the process ranked it higher ex ante); the scoreboard over many
 * outcomes tells whether the engine's ranking beats a coin.
 */

export type ShadowForScoring = {
  readonly id: string
  readonly resource: string
  readonly primitives: readonly PrimitiveAction[]
  /** The shadow candidate's metrics at decision time, one per decision horizon. */
  readonly metrics: readonly Pick<CandidateMetrics, 'horizon' | 'deltaCeEur'>[]
}

export type ShadowVerdict = 'selection_confirmed' | 'shadow_better' | 'tie'

export type ShadowOutcome = {
  readonly horizon: string
  readonly endDate: IsoDate
  readonly selectedValueEur: number
  readonly shadowValueEur: number
  /** Shadow minus selected, net of costs and taxes: positive = the rejected plan did better. */
  readonly realisedDifferenceEur: number
  readonly feesEur: { readonly selected: number; readonly shadow: number }
  readonly taxesEur: { readonly selected: number; readonly shadow: number }
  /** Ex-ante ΔCE of the selection minus the shadow's at this horizon (negative: the process chose the worse). */
  readonly exAnteMarginEur: number | null
  readonly verdict: ShadowVerdict
  readonly postmortem: Postmortem | null
  readonly flags: readonly string[]
}

const total = (values: Readonly<Record<string, number>>) =>
  Object.values(values).reduce((sum, value) => sum + value, 0)

export const scoreShadowDecision = (input: {
  readonly base: Omit<PlanSimulationInput, 'episodes' | 'valuationDates'>
  readonly episode: EpisodeForCounterfactual
  readonly shadow: ShadowForScoring
  readonly horizon: { readonly label: string; readonly endDate: IsoDate }
  readonly dataQualityAtDecision?: number
}): ShadowOutcome => {
  const { episode, shadow, horizon } = input
  const start = episode.decidedAt.slice(0, 10)
  const [selected, alternative] = simulatePlans(
    { ...input.base, episodes: [episode], valuationDates: [start, horizon.endDate] },
    [
      { name: 'selected', primitivesOf: () => selectedPrimitives(episode) },
      {
        name: 'shadow',
        primitivesOf: () => [...selectedPrimitives(episode, shadow.resource), ...shadow.primitives],
      },
    ]
  )
  if (!selected || !alternative) throw new Error('plan simulation returned no result')
  const selectedValue = selected.simulation.valuations.at(-1)?.liquidationNetEur ?? 0
  const shadowValue = alternative.simulation.valuations.at(-1)?.liquidationNetEur ?? 0
  const difference = shadowValue - selectedValue
  // Within a basis point of the household's value, the two plans tied.
  const tolerance = Math.max(1, 1e-4 * Math.abs(selectedValue))
  const verdict: ShadowVerdict =
    Math.abs(difference) <= tolerance
      ? 'tie'
      : difference > 0
        ? 'shadow_better'
        : 'selection_confirmed'

  const shadowDeltaCe = shadow.metrics.find(metric => metric.horizon === horizon.label)?.deltaCeEur
  // DO_NOTHING is the selection when nothing else was: its ΔCE is zero by definition.
  const selectedDeltaCe = episode.candidates
    .filter(candidate => candidate.status === 'selected' && candidate.resource === shadow.resource)
    .map(
      candidate =>
        candidate.metrics.find(metric => metric.horizon === horizon.label)?.deltaCeEur ?? 0
    )
    .reduce((sum, value) => sum + value, 0)
  const exAnteMargin = shadowDeltaCe === undefined ? null : selectedDeltaCe - shadowDeltaCe
  const fees = {
    selected: selected.simulation.feesPaidEur,
    shadow: alternative.simulation.feesPaidEur,
  }
  const taxes = {
    selected: total(selected.simulation.taxesPaidByYear),
    shadow: total(alternative.simulation.taxesPaidByYear),
  }
  const feeEffect = fees.shadow - fees.selected
  const taxEffect = taxes.shadow - taxes.selected
  const postmortem =
    verdict === 'shadow_better'
      ? computePostmortem({
          subject: { kind: 'shadow_candidate', id: shadow.id },
          forecast: null,
          recentSegmentPits: [],
          // The selection's result relative to the rejected plan.
          action: {
            totalEur: -difference,
            selectionEur: 0,
            allocationEur: 0,
            sizingEur: 0,
            timingEur: 0,
            wrapperTaxEur: taxEffect,
            feesEur: feeEffect,
            slippageEur: 0,
            residualEur: -difference - taxEffect - feeEffect,
          },
          exAnteMarginEur: exAnteMargin,
          dataQualityAtDecision: input.dataQualityAtDecision ?? 1,
          slippageBpsVsModel: null,
          retractedClaimsUsed: 0,
          eventsDuringWindow: [],
          thesisInvalidated: false,
        })
      : null
  return {
    horizon: horizon.label,
    endDate: horizon.endDate,
    selectedValueEur: selectedValue,
    shadowValueEur: shadowValue,
    realisedDifferenceEur: difference,
    feesEur: fees,
    taxesEur: taxes,
    exAnteMarginEur: exAnteMargin,
    verdict,
    postmortem,
    flags: [...new Set([...selected.simulation.flags, ...alternative.simulation.flags])].sort(),
  }
}

export type ShadowScoreboard = {
  readonly scored: number
  readonly selectionConfirmed: number
  readonly shadowBetter: number
  readonly ties: number
  readonly meanRealisedDifferenceEur: number | null
  /**
   * One-sided sign test, H0: the engine's choice beats its rejected
   * alternative no more often than a coin (ties dropped). Small p = the
   * ranking has skill. Outcomes sharing a decision or overlapping windows
   * are not independent: indicative until the count is large.
   */
  readonly signTestPValue: number | null
}

export const shadowScoreboard = (
  outcomes: readonly Pick<ShadowOutcome, 'verdict' | 'realisedDifferenceEur'>[]
): ShadowScoreboard => {
  const confirmed = outcomes.filter(outcome => outcome.verdict === 'selection_confirmed').length
  const better = outcomes.filter(outcome => outcome.verdict === 'shadow_better').length
  const decided = confirmed + better
  return {
    scored: outcomes.length,
    selectionConfirmed: confirmed,
    shadowBetter: better,
    ties: outcomes.length - decided,
    meanRealisedDifferenceEur:
      outcomes.length === 0
        ? null
        : outcomes.reduce((sum, outcome) => sum + outcome.realisedDifferenceEur, 0) /
          outcomes.length,
    // P(X ≥ confirmed) for X ~ Binomial(decided, 1/2).
    signTestPValue:
      decided === 0
        ? null
        : confirmed === 0
          ? 1
          : regularizedIncompleteBeta(0.5, confirmed, decided - confirmed + 1),
  }
}
