import {
  evidenceLevelSchema,
  type MetaCandidateDto,
  type MetaDecisionViewDto,
  type MetaResourceDto,
  type MetaRobustnessDto,
} from '@finance-os/api-contract/intelligence'
import type {
  CandidateEvaluation,
  CandidateMetrics,
  CandidateRobustness,
} from '@finance-os/finance-engine/decision/meta-engine'
import type { MetaDecisionContext, StoredDecision } from './episode-record'

/**
 * The meta engine's comparison as the Investments page reads it: one block per
 * resource (the surplus, each line the core wants to sell, each satellite
 * idea) with every candidate it was compared with, as recorded in the episode.
 * Nothing is rescored here; ids are only resolved to names.
 */

const resourceKind = (resource: string): MetaResourceDto['kind'] =>
  resource === 'surplus'
    ? 'surplus'
    : resource.startsWith('line:')
      ? 'line'
      : resource.startsWith('satellite:')
        ? 'satellite'
        : 'other'

const CORRELATION_ISSUE = /^corrélation inconnue entre (\S+) et (\S+) : supposée nulle$/

/**
 * Engine issues with instrument ids replaced by names, the symmetric
 * "unknown correlation" pair reported once, and list separators turned into
 * commas for display.
 */
export const readableMetaIssues = (
  issues: readonly string[],
  nameOf: (instrumentId: string) => string | null
) => {
  const seen = new Set<string>()
  const result: string[] = []
  const named = (id: string) => nameOf(id) ?? id
  for (const issue of issues) {
    const pair = CORRELATION_ISSUE.exec(issue)
    const [left, right] = pair ? [pair[1] as string, pair[2] as string].sort() : []
    const text = (
      left && right
        ? `corrélation inconnue entre ${named(left)} et ${named(right)} : supposée nulle`
        : issue
            .replace(
              /aucune prévision pour (\S+) :/,
              (_, id: string) => `aucune prévision pour ${named(id)} :`
            )
            .replace(
              /historique court \(1 an\) pour (\S+) :/,
              (_, id: string) => `historique court (1 an) pour ${named(id)} :`
            )
    ).replaceAll(' ; ', ', ')
    if (seen.has(text)) continue
    seen.add(text)
    result.push(text)
  }
  return result
}

/** Names of the instruments the episode knows: held lines, then the vehicles candidates buy. */
export const instrumentNamesOf = (stored: StoredDecision) => {
  const names = new Map<string, string>()
  for (const holding of stored.episode.inputs.holdings)
    names.set(holding.instrumentId, holding.name)
  for (const candidate of stored.episode.decision.meta?.candidates ?? []) {
    for (const primitive of candidate.primitives) {
      if (primitive.instrumentId && primitive.instrumentName && !names.has(primitive.instrumentId))
        names.set(primitive.instrumentId, primitive.instrumentName)
    }
  }
  return names
}

const cents = (value: number) => Math.round(value * 100) / 100
const ratio = (value: number) => Math.round(value * 10_000) / 10_000

/** Euros to the cent, probabilities to the basis point: no false precision on the page. */
const roundMetrics = (metrics: CandidateMetrics) => ({
  horizon: metrics.horizon,
  meanWealthEur: cents(metrics.meanWealthEur),
  certaintyEquivalentEur: cents(metrics.certaintyEquivalentEur),
  deltaCeEur: cents(metrics.deltaCeEur),
  deltaCeStdErrEur: cents(metrics.deltaCeStdErrEur),
  cvar95Eur: cents(metrics.cvar95Eur),
  probLoss: ratio(metrics.probLoss),
  probBelowGoal: metrics.probBelowGoal === null ? null : ratio(metrics.probBelowGoal),
})

/** The economic-uncertainty summary, to the cent; null under the plug-in rule or before 2.0. */
const roundRobustness = (
  robustness: CandidateRobustness | null | undefined
): MetaRobustnessDto | null =>
  robustness
    ? {
        horizon: robustness.horizon,
        predictiveDeltaCeEur: cents(robustness.predictiveDeltaCeEur),
        lowerEur: cents(robustness.parameterLowerEur),
        upperEur: cents(robustness.parameterUpperEur),
        worstModel: robustness.worstModel
          ? {
              modelId: robustness.worstModel.modelId,
              deltaCeEur: cents(robustness.worstModel.deltaCeEur),
            }
          : null,
        robustLowerEur: cents(robustness.robustLowerEur),
        downsideCvar95Eur: cents(robustness.downsideCvar95Eur),
        uncertaintyMarginEur: cents(robustness.uncertaintyMarginEur),
        numericalMarginEur: cents(robustness.numericalMarginEur),
        thresholdEur: cents(robustness.thresholdEur),
        binding: robustness.binding,
      }
    : null

const reasonOf = (candidate: CandidateEvaluation) => {
  if (candidate.status === 'selected') return null
  const reason = candidate.rejectionReason ?? candidate.violations.join(', ')
  return reason ? reason.replaceAll(' ; ', ', ') : null
}

const toCandidate = (candidate: CandidateEvaluation): MetaCandidateDto => ({
  id: candidate.id,
  label: candidate.label,
  kind: candidate.kind,
  origin: candidate.origin,
  status: candidate.status,
  reason: reasonOf(candidate),
  feesEur: cents(candidate.feesEur),
  taxesEur: cents(candidate.taxesEur),
  metrics: candidate.metrics.map(roundMetrics),
  robustness: roundRobustness(candidate.robustness),
})

const STATUS_ORDER: Record<CandidateEvaluation['status'], number> = {
  selected: 0,
  rejected: 1,
  infeasible: 2,
}

// The surplus first, then the lines, then the satellite ideas.
const KIND_ORDER: Record<MetaResourceDto['kind'], number> = {
  surplus: 0,
  line: 1,
  satellite: 2,
  other: 3,
}

/** `market.vol.har@63s` → `{ id: 'market.vol.har', suffix: '63s' }` (ids may hold dots, not `@`). */
const splitAt = (value: string) => {
  const index = value.lastIndexOf('@')
  return index === -1
    ? { id: value, suffix: '' }
    : { id: value.slice(0, index), suffix: value.slice(index + 1) }
}

/** The regime, models, evidence standings and promoted strategies a decision stood on. */
const toContextView = (context: MetaDecisionContext): MetaDecisionViewDto['context'] => ({
  regime: context.regime
    ? {
        asOf: context.regime.asOf,
        mostLikely: context.regime.mostLikely,
        probabilities: Object.entries(context.regime.probabilities).map(([state, probability]) => ({
          state,
          probability: ratio(probability),
        })),
        outOfDistribution: context.regime.outOfDistribution,
        volatilityScale: ratio(context.regime.volatilityScale),
      }
    : null,
  models: context.models.map(model => {
    const { id, suffix } = splitAt(model)
    return { modelId: id, version: suffix }
  }),
  standings: Object.entries(context.standings).map(([key, level]) => {
    const { id, suffix } = splitAt(key)
    const parsed = evidenceLevelSchema.safeParse(level)
    return { modelId: id, horizon: suffix, level: parsed.success ? parsed.data : 'NONE' }
  }),
  promotedStrategies: [...context.promotedStrategies],
})

export const toMetaView = (stored: StoredDecision): MetaDecisionViewDto | null => {
  const meta = stored.episode.decision.meta
  if (!meta) return null
  const names = instrumentNamesOf(stored)
  const accounts = new Map(stored.episode.inputs.accounts.map(account => [account.id, account]))
  const decisionHorizon = meta.horizons.at(-1) ?? ''
  const gainOf = (candidate: CandidateEvaluation) =>
    candidate.metrics.find(row => row.horizon === decisionHorizon)?.deltaCeEur ??
    Number.NEGATIVE_INFINITY

  const byResource = new Map<string, CandidateEvaluation[]>()
  for (const candidate of meta.candidates) {
    if (candidate.kind === 'DO_NOTHING') continue
    byResource.set(candidate.resource, [...(byResource.get(candidate.resource) ?? []), candidate])
  }
  const resources: MetaResourceDto[] = [...byResource.entries()].map(([resource, candidates]) => {
    const kind = resourceKind(resource)
    const [, accountId = null, ...rest] = kind === 'line' ? resource.split(':') : []
    const instrumentId = rest.join(':')
    const label =
      kind === 'surplus'
        ? 'Excédent investissable'
        : kind === 'line'
          ? `${names.get(instrumentId) ?? instrumentId}, ${accounts.get(accountId ?? '')?.displayName ?? accountId}`
          : kind === 'satellite'
            ? `Idée satellite ${resource.split(':')[1] ?? ''}`.trim()
            : resource
    return {
      resource,
      kind,
      label,
      accountId: kind === 'line' ? accountId : null,
      mandatory: candidates.some(candidate => candidate.mandatory),
      candidates: [...candidates]
        .sort(
          (left, right) =>
            STATUS_ORDER[left.status] - STATUS_ORDER[right.status] ||
            gainOf(right) - gainOf(left) ||
            (left.id < right.id ? -1 : 1)
        )
        .map(toCandidate),
    }
  })
  resources.sort(
    (left, right) =>
      KIND_ORDER[left.kind] - KIND_ORDER[right.kind] || left.label.localeCompare(right.label)
  )
  const labelOf = new Map(resources.map(resource => [resource.resource, resource.label]))

  return {
    engineVersion: meta.version,
    evidence: { ...meta.evidence },
    riskAversion: { ...meta.riskAversion },
    horizons: [...meta.horizons],
    decisionHorizon,
    scenarioCount: meta.scenarioCount,
    initialNetWealthEur: cents(meta.initialNetWealthEur),
    rule: meta.rule
      ? {
          kind: meta.rule.kind,
          quantile: meta.rule.quantile,
          parameterDraws: meta.rule.parameterDraws,
          plausibleModels: [...meta.rule.plausibleModels],
          statement: meta.rule.statement,
        }
      : null,
    plan: {
      metrics: meta.plan.metrics.map(roundMetrics),
      immediateCostEur: cents(meta.plan.immediateCostEur),
      riskGate: { ...meta.plan.riskGate },
      robustness: roundRobustness(meta.plan.robustness),
    },
    doNothing: meta.doNothing.map(roundMetrics),
    abstentions: (meta.abstentions ?? []).map(abstention => ({
      resource: abstention.resource,
      resourceLabel: labelOf.get(abstention.resource) ?? abstention.resource,
      candidateLabel: abstention.candidateLabel,
      code: abstention.code,
      reason: abstention.reason.replaceAll(' ; ', ', '),
      predictiveDeltaCeEur: cents(abstention.predictiveDeltaCeEur),
      robustLowerEur: cents(abstention.robustLowerEur),
      thresholdEur: cents(abstention.thresholdEur),
      minimumGainEur: cents(abstention.minimumGainEur),
    })),
    resources,
    forecasts: {
      used: meta.forecastIds.length,
      sources: Object.entries(meta.forecastSources)
        .map(([instrumentId, source]) => ({
          instrumentId,
          name: names.get(instrumentId) ?? null,
          source,
        }))
        .sort((left, right) => left.instrumentId.localeCompare(right.instrumentId)),
    },
    shadowCount: meta.shadow.length,
    issues: readableMetaIssues(meta.issues, id => names.get(id) ?? null),
    context: meta.context ? toContextView(meta.context) : null,
  }
}
