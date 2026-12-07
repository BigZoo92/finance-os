import type { IsoInstant } from '../../../market/types'
import type { MarketForecaster } from '../types'
import { abstained, forecastBase, issued } from './common'
import { distributionFromLogDraws, REFERENCE_MODEL_CONFIG, referenceDraws } from './reference'

/**
 * Event-conditioned challenger (families `event` and `graph`). A world event
 * becomes a promoted claim in the knowledge graph; the graph says which
 * instruments are exposed to it and how (an issuer held by a fund, a sector,
 * a country), and that exposure becomes a feature here: the reference with
 * its horizon volatility widened in proportion to the recent, decayed,
 * exposure-weighted severity of the events known at the cutoff.
 *
 * Point in time by construction: an exposure counts only if its event was
 * available at or before the panel's cutoff. Instruments without any exposed
 * event in the window abstain, so the gate compares the two models only
 * where the hypothesis says something.
 */

export const EVENT_CONDITIONED_MODEL = {
  id: 'market.event.exposure_vol',
  version: '1.0.0',
  family: 'event' as const,
}

export type EventSeverity = 'low' | 'medium' | 'high'

/**
 * Severity of each event type (SEC 8-K items as classified by
 * `@finance-os/ai/extraction`, periodic reports), fixed in code with the
 * model version: changing it is a new model, registered anew. High: events
 * that put the issuer's solvency, listing, control or accounts in question;
 * medium: material changes to its business or financing; everything else,
 * unknown types included, low.
 */
export const EVENT_SEVERITY_BY_TYPE: Readonly<Record<string, EventSeverity>> = {
  bankruptcy: 'high',
  delisting_notice: 'high',
  non_reliance_restatement: 'high',
  material_impairment: 'high',
  change_in_control: 'high',
  cybersecurity_incident: 'high',
  obligation_triggered: 'high',
  acquisition_or_disposition: 'medium',
  material_agreement: 'medium',
  agreement_terminated: 'medium',
  direct_financial_obligation: 'medium',
  exit_costs: 'medium',
  auditor_change: 'medium',
  officer_director_change: 'medium',
  unregistered_equity_sale: 'medium',
  security_holder_rights_modified: 'medium',
  results_of_operations: 'low',
}

export const eventSeverityOf = (eventType: string | null | undefined): EventSeverity =>
  (eventType ? EVENT_SEVERITY_BY_TYPE[eventType] : undefined) ?? 'low'

/** One instrument's exposure to one event, as the graph explains it. */
export type EventExposure = {
  readonly instrumentId: string
  readonly eventId: string
  readonly kind: string
  readonly severity: EventSeverity
  /**
   * When the event became public (the public time of its AFFECTS statement):
   * markets react to publication, so the decay counts from it. The caller
   * keeps only exposure paths known at the cutoff on its own clock, so an
   * event recorded late by Finance-OS is never used before it was recorded.
   */
  readonly availableAt: IsoInstant
  /** Share of the instrument exposed (1 for the issuer itself, the look-through weight for a fund). */
  readonly weight: number
  /** The graph path that explains the exposure (kept with the forecast's provenance). */
  readonly path: readonly string[]
}

export type EventConditionedConfig = {
  readonly lookbackDays: number
  readonly halfLifeDays: number
  readonly severityWeight: Readonly<Record<EventSeverity, number>>
  /** Volatility scale = 1 + sensitivity × min(score, cap). */
  readonly sensitivity: number
  readonly cap: number
  /** Below this score the instrument is treated as unexposed (abstains). */
  readonly minScore: number
}

export const EVENT_CONDITIONED_CONFIG: EventConditionedConfig = {
  lookbackDays: 30,
  halfLifeDays: 10,
  severityWeight: { low: 0.25, medium: 0.5, high: 1 },
  sensitivity: 0.25,
  cap: 2,
  minScore: 0.01,
}

const DAY_MS = 86_400_000

/** Decayed, exposure-weighted severity of the events known at `cutoff`. */
export const eventExposureScore = (
  exposures: readonly EventExposure[],
  instrumentId: string,
  cutoff: IsoInstant,
  config: EventConditionedConfig = EVENT_CONDITIONED_CONFIG
) => {
  const now = Date.parse(cutoff)
  let score = 0
  const used: EventExposure[] = []
  for (const exposure of exposures) {
    if (exposure.instrumentId !== instrumentId) continue
    const age = (now - Date.parse(exposure.availableAt)) / DAY_MS
    // Not yet knowable at the cutoff, or too old to matter.
    if (age < 0 || age > config.lookbackDays) continue
    score +=
      Math.max(0, Math.min(1, exposure.weight)) *
      config.severityWeight[exposure.severity] *
      0.5 ** (age / config.halfLifeDays)
    used.push(exposure)
  }
  return { score, used }
}

export const createEventConditionedForecaster = (
  exposures: readonly EventExposure[] | null,
  config: EventConditionedConfig = EVENT_CONDITIONED_CONFIG
): MarketForecaster => ({
  ...EVENT_CONDITIONED_MODEL,
  hypothesis:
    'Les instruments exposés (selon le graphe) à des événements récents et sévères connus à la date de coupure ont une volatilité d’horizon supérieure à celle de la référence : élargir la distribution en proportion de l’exposition améliore le CRPS sur ces instruments.',
  requires: [{ kind: 'total_returns', minSessions: REFERENCE_MODEL_CONFIG.minHistory }],
  forecast: ({ panel, instrumentIds, horizon, seed }) =>
    instrumentIds.map(instrumentId => {
      const base = forecastBase(EVENT_CONDITIONED_MODEL, panel, instrumentId, horizon)
      if (exposures === null) {
        return abstained(base, 'INSUFFICIENT_EVIDENCE', 'no event-exposure source at this cutoff')
      }
      const { score, used } = eventExposureScore(exposures, instrumentId, panel.cutoff, config)
      if (score < config.minScore) {
        return abstained(base, 'INSUFFICIENT_EVIDENCE', 'no exposed event in the window')
      }
      const scale = 1 + config.sensitivity * Math.min(score, config.cap)
      const draws = referenceDraws(panel, instrumentId, horizon, seed, REFERENCE_MODEL_CONFIG, {
        volatilityScale: scale,
      })
      if ('abstain' in draws) {
        return abstained(base, draws.abstain.code, draws.abstain.detail, draws.observations)
      }
      return issued(base, distributionFromLogDraws(draws.logSamples, draws.riskFreeLog), {
        observations: draws.observations,
        dataQuality: draws.dataQuality,
        // The events and their graph paths are recorded by the caller (eventExposureScore).
        notes: { ...draws.notes, eventScore: score, eventScale: scale, eventCount: used.length },
      })
    }),
})
