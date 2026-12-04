import type {
  AlphaEvidenceDto,
  CounterfactualArmDto,
  CounterfactualPortfolioDto,
  EvidenceLevelDto,
  ExperimentRegistrationViewDto,
  IntervalDto,
  MarketForecastScoreDto,
  MonthlyReportDto,
  ResearchViewDto,
  ShadowDecisionSummaryDto,
  ShadowScoreboardDto,
} from '@finance-os/api-contract/intelligence'
import { shadowScoreboard } from '@finance-os/finance-engine/counterfactual'
import {
  bootstrapPercentileInterval,
  effectiveWilsonInterval,
  hierarchicalCalibration,
  nonOverlappingSubset,
  pitUniformityTest,
  wilsonInterval,
  type SegmentedResolution,
} from '@finance-os/finance-engine/evaluation'
import { standingsFromVerdicts } from '@finance-os/finance-engine/forecast-market'

/**
 * AlphaFabric performance (alphafabric/01_DESIGN.md §5): what the registries
 * hold, summarised with the evaluation library's own estimators. Every
 * statistic carries its interval or its sample size; nothing here turns a
 * favourable average into a claim, and a backtest never counts as
 * prospective evidence.
 */

const SEED = 20_261_021
/** Resolutions read for the forecast dashboard. */
export const MARKET_SCORE_WINDOW_DAYS = 365
/** Effective (non-overlapping) resolutions a probability bucket needs to be read. */
export const MIN_EFFECTIVE_PER_BUCKET = 30
/** Below this many monthly periods a portfolio figure means nothing; below 36 it is indicative. */
export const MIN_MONTHS_INDICATIVE = 12
export const MIN_MONTHS_SUFFICIENT = 36
const PIT_TEST_MAX_ROWS = 2_000

const round = (value: number | null | undefined, digits = 6) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? null
    : Math.round(value * 10 ** digits) / 10 ** digits

const roundInterval = (interval: IntervalDto, digits = 6): IntervalDto => ({
  estimate: round(interval.estimate, digits) ?? 0,
  lower: round(interval.lower, digits) ?? 0,
  upper: round(interval.upper, digits) ?? 0,
})

const finite = (values: ReadonlyArray<number | null>) =>
  values.filter((value): value is number => value !== null && Number.isFinite(value))

const mean = (values: readonly number[]) =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length

// ---------------------------------------------------------------------------
// Registry rows (shapes returned by the alpha and research repositories)
// ---------------------------------------------------------------------------

export type MarketCountRow = {
  modelId: string
  modelVersion: string
  horizon: string
  status: 'issued' | 'abstained'
  count: number
  firstIssuedAt: Date
}

export type MarketScoreRow = {
  modelId: string
  modelVersion: string
  horizon: string
  issuedAt: Date
  resolvesAt: Date
  crps: number | null
  brierPositive: number | null
  pit: number | null
  inside90: number | null
  probPositive: number | null
  outcome: number | null
}

export type RegisteredModelRow = {
  modelId: string
  version: string
  family: string
  kind: 'reference' | 'challenger' | 'canary'
  hypothesis: string
  status: string | null
  history: Array<{ fromStatus: string | null; toStatus: string; reason: string; decidedAt: Date }>
}

export type RegistrationRow = {
  hash: string
  modelId: string
  modelVersion: string
  kind: 'forecast' | 'strategy'
  preregistration: Record<string, unknown>
  registeredAt: Date
}

export type VerdictRow = {
  registrationHash: string
  evaluatedAt: Date
  verdict: 'PROMOTE' | 'CONTINUE' | 'REJECT'
  evidenceKind: 'prospective' | 'backtest'
  checks: unknown[]
}

export type RegimeRow = {
  asOf: string
  modelVersion: string
  mostLikely: string
  outOfDistribution: number
  state: Record<string, unknown>
}

export type CounterfactualRunRow = {
  arm: string
  fromDate: string
  toDate: string
  computedAt: Date
  parameters: Record<string, unknown>
  valuations: Array<{ date: string; liquidationNetEur: number }>
  metrics: Record<string, unknown>
  flags: string[]
}

export type ShadowKindRow = { kind: string; origin: string; decisions: number; scored: number }
export type ShadowOutcomeRow = {
  verdict: 'selection_confirmed' | 'shadow_better' | 'tie'
  realisedDifferenceEur: number
  exAnteMarginEur: number | null
}

// ---------------------------------------------------------------------------
// Market forecasts
// ---------------------------------------------------------------------------

/** Issue periods one outcome window spans: sessions (`21s`) or calendar days (`30d`). */
const horizonPeriods = (label: string) => {
  const value = Number.parseInt(label, 10)
  return Number.isFinite(value) && value > 0 ? value : 1
}

const HORIZON_ORDER = ['5s', '7d', '21s', '30d', '63s', '90d', '252s', '365d']
const horizonRank = (label: string) => {
  const index = HORIZON_ORDER.indexOf(label)
  return index === -1 ? HORIZON_ORDER.length : index
}

const KIND_ORDER = { reference: 0, challenger: 1, canary: 2 } as const

const probability = (value: number | null): value is number =>
  value !== null && Number.isFinite(value) && value >= 0 && value <= 1

/** Evidence level of each `<modelId>@<horizon>` from the latest gate verdicts. */
export const forecastStandings = (registrations: RegistrationRow[], verdicts: VerdictRow[]) =>
  standingsFromVerdicts(
    registrations
      .filter(row => row.kind === 'forecast')
      .map(row => ({
        hash: row.hash,
        modelId: row.modelId,
        preregistration: row.preregistration,
      })),
    verdicts
  ) as ReadonlyMap<string, EvidenceLevelDto>

export const marketForecastScores = (input: {
  counts: MarketCountRow[]
  scores: MarketScoreRow[]
  models: RegisteredModelRow[]
  standings: ReadonlyMap<string, EvidenceLevelDto>
}): MarketForecastScoreDto[] => {
  type Group = { modelId: string; version: string; horizon: string }
  const groups = new Map<string, Group>()
  const keyOf = (row: Group) => `${row.modelId}|${row.version}|${row.horizon}`
  for (const row of input.counts)
    groups.set(keyOf({ modelId: row.modelId, version: row.modelVersion, horizon: row.horizon }), {
      modelId: row.modelId,
      version: row.modelVersion,
      horizon: row.horizon,
    })
  for (const row of input.scores)
    groups.set(keyOf({ modelId: row.modelId, version: row.modelVersion, horizon: row.horizon }), {
      modelId: row.modelId,
      version: row.modelVersion,
      horizon: row.horizon,
    })

  const result = [...groups.values()].map((group): MarketForecastScoreDto => {
    const counted = input.counts.filter(
      row =>
        row.modelId === group.modelId &&
        row.modelVersion === group.version &&
        row.horizon === group.horizon
    )
    const rows = input.scores.filter(
      row =>
        row.modelId === group.modelId &&
        row.modelVersion === group.version &&
        row.horizon === group.horizon &&
        row.resolvesAt.getTime() > row.issuedAt.getTime()
    )
    const windows = rows.map(row => ({
      issuedAt: row.issuedAt.getTime(),
      resolvedAt: row.resolvesAt.getTime(),
    }))
    const effective = rows.length === 0 ? 0 : nonOverlappingSubset(windows).length
    const proportion = mean(finite(rows.map(row => row.inside90)))
    // Overlapping windows are not independent: the interval uses the effective count.
    const coverage =
      proportion !== null && effective > 0
        ? roundInterval(
            {
              estimate: proportion,
              ...effectiveWilsonInterval({ proportion, effectiveTrials: effective }),
            },
            4
          )
        : null

    const segmented: SegmentedResolution[] = rows.flatMap(row =>
      probability(row.probPositive) && probability(row.pit) && row.outcome !== null
        ? [
            {
              probability: row.probPositive,
              outcome: row.outcome > 0 ? 1 : 0,
              pit: row.pit,
              issuedAt: row.issuedAt.getTime(),
              resolvedAt: row.resolvesAt.getTime(),
              segments: ['all'],
            },
          ]
        : []
    )
    const report =
      segmented.length > 0
        ? hierarchicalCalibration({
            resolutions: segmented,
            hierarchy: ['all'],
            minEffectiveResolutions: 1,
          }).chosen
        : null
    const pits = segmented.map(row => row.pit).slice(-PIT_TEST_MAX_ROWS)
    const pitTest =
      pits.length >= 20
        ? pitUniformityTest({
            pitValues: pits,
            seed: SEED,
            replications: 199,
            meanBlockLength: Math.max(1, Math.min(pits.length, horizonPeriods(group.horizon))),
          })
        : null
    const model = input.models.find(
      row => row.modelId === group.modelId && row.version === group.version
    )
    return {
      modelId: group.modelId,
      version: group.version,
      kind: model?.kind ?? null,
      status: model?.status ?? null,
      evidenceLevel: input.standings.get(`${group.modelId}@${group.horizon}`) ?? 'NONE',
      horizon: group.horizon,
      issued: counted.find(row => row.status === 'issued')?.count ?? 0,
      abstained: counted.find(row => row.status === 'abstained')?.count ?? 0,
      resolved: rows.length,
      effectiveResolutions: effective,
      meanCrps: round(mean(finite(rows.map(row => row.crps)))),
      meanBrierPositive: round(mean(finite(rows.map(row => row.brierPositive)))),
      coverage90: coverage,
      pitHistogram: report ? [...report.pitHistogram] : [],
      pitUniformity: pitTest
        ? { statistic: round(pitTest.statistic, 4) ?? 0, pValue: round(pitTest.pValue, 4) ?? 0 }
        : null,
      calibration: report
        ? report.buckets
            .filter(bucket => bucket.count > 0)
            .map(bucket => ({
              lower: bucket.lower,
              upper: bucket.upper,
              count: bucket.count,
              effectiveCount: bucket.effectiveCount,
              meanForecast: round(bucket.meanForecast, 4),
              realizedFrequency: round(bucket.realizedFrequency, 4),
              interval: bucket.interval
                ? {
                    lower: round(bucket.interval.lower, 4) ?? 0,
                    upper: round(bucket.interval.upper, 4) ?? 0,
                  }
                : null,
              measurable: bucket.effectiveCount >= MIN_EFFECTIVE_PER_BUCKET,
            }))
        : [],
    }
  })
  return result.sort(
    (left, right) =>
      horizonRank(left.horizon) - horizonRank(right.horizon) ||
      KIND_ORDER[left.kind ?? 'challenger'] - KIND_ORDER[right.kind ?? 'challenger'] ||
      left.modelId.localeCompare(right.modelId)
  )
}

/**
 * The month's calibration line: the reference model at the horizon with the
 * most effective resolutions (the decision reads the reference).
 */
export const calibrationSummary = (
  rows: readonly MarketForecastScoreDto[]
): MonthlyReportDto['calibration'] => {
  const reference = rows
    .filter(row => row.kind === 'reference' && row.resolved > 0)
    .sort(
      (left, right) =>
        right.effectiveResolutions - left.effectiveResolutions || right.resolved - left.resolved
    )[0]
  if (!reference)
    return {
      status: 'no_resolutions',
      modelId: null,
      horizon: null,
      resolved: 0,
      effectiveResolutions: 0,
      coverage90: null,
      meanBrierPositive: null,
      pitUniformityPValue: null,
    }
  return {
    status: 'ready',
    modelId: reference.modelId,
    horizon: reference.horizon,
    resolved: reference.resolved,
    effectiveResolutions: reference.effectiveResolutions,
    coverage90: reference.coverage90,
    meanBrierPositive: reference.meanBrierPositive,
    pitUniformityPValue: reference.pitUniformity?.pValue ?? null,
  }
}

// ---------------------------------------------------------------------------
// Evidence status
// ---------------------------------------------------------------------------

/** Checks only the strategy gate (`evaluateStrategyPromotion`) emits: value net of every cost. */
const NET_OF_COST_CHECKS = ['net_of_fees', 'net_of_taxes', 'cost_stress'] as const

const passedNetOfCostChecks = (checks: unknown[]) =>
  NET_OF_COST_CHECKS.every(id =>
    checks.some(
      raw =>
        typeof raw === 'object' &&
        raw !== null &&
        (raw as { id?: unknown }).id === id &&
        (raw as { passed?: unknown }).passed === true
    )
  )

/**
 * A verdict that may be reported as net alpha: a prospective PROMOTE carrying the passed
 * net-of-fees, net-of-taxes and stressed-cost checks of the strategy gate.
 */
export const isNetAlphaPromotion = (
  verdict: Pick<VerdictRow, 'verdict' | 'evidenceKind' | 'checks'> | null | undefined
) =>
  verdict?.verdict === 'PROMOTE' &&
  verdict.evidenceKind === 'prospective' &&
  passedNetOfCostChecks(verdict.checks)

/** Strategy registrations in force: a sealed strategy rule, not replaced by an amendment. */
export const strategiesInForce = <
  Row extends Pick<RegistrationRow, 'hash' | 'kind' | 'preregistration'>,
>(
  registrations: readonly Row[]
): Row[] => {
  const superseded = new Set(
    registrations.flatMap(row => {
      const amends = row.preregistration.amends
      return typeof amends === 'string' ? [amends] : []
    })
  )
  return registrations.filter(
    row =>
      row.kind === 'strategy' &&
      !superseded.has(row.hash) &&
      typeof row.preregistration.strategyRule === 'object' &&
      row.preregistration.strategyRule !== null
  )
}

/** Where the strategy gate stands over the strategy registrations in force. */
export const strategyGateStanding = (
  registrations: readonly RegistrationRow[],
  verdictOf: ReadonlyMap<string, VerdictRow>
): AlphaEvidenceDto['strategyGate'] => {
  const strategies = strategiesInForce(registrations)
  if (strategies.length === 0) return { status: 'NO_STRATEGY_REGISTERED', registered: 0 }
  const latest = strategies.map(row => verdictOf.get(row.hash) ?? null)
  const status = latest.some(isNetAlphaPromotion)
    ? 'PROMOTED'
    : latest.every(verdict => verdict?.verdict === 'REJECT')
      ? 'REJECTED'
      : 'COLLECTING'
  return { status, registered: strategies.length }
}

export const alphaEvidence = (input: {
  counts: MarketCountRow[]
  scores: MarketScoreRow[]
  registrations: RegistrationRow[]
  verdicts: VerdictRow[]
  trials: number
}): AlphaEvidenceDto => {
  const verdictOf = new Map(input.verdicts.map(row => [row.registrationHash, row]))
  const latest = input.registrations.map(row => verdictOf.get(row.hash) ?? null)
  // Only a prospective PROMOTE demonstrates anything; a backtest never does. The two gates make
  // different claims: a forecast gate, better forecasts than the reference; only a strategy gate
  // (net of fees and taxes, stressed costs, DSR, PBO) demonstrates net alpha.
  const prospectivePromote = (kind: RegistrationRow['kind']) =>
    input.registrations.some(
      (row, index) =>
        row.kind === kind &&
        latest[index]?.verdict === 'PROMOTE' &&
        latest[index]?.evidenceKind === 'prospective'
    )
  const strategyGate = strategyGateStanding(input.registrations, verdictOf)
  const strategyPromoted = strategyGate.status === 'PROMOTED'
  const forecastPromoted = prospectivePromote('forecast')
  const promoted = strategyPromoted || forecastPromoted
  const rejected = latest.some(verdict => verdict?.verdict === 'REJECT')
  const collecting = latest.some(verdict => verdict === null || verdict.verdict === 'CONTINUE')
  const issued = input.counts.filter(row => row.status === 'issued' && row.count > 0)
  const level: EvidenceLevelDto = promoted
    ? 'PROMOTED'
    : collecting || input.scores.length > 0
      ? 'SHADOW'
      : input.trials > 0
        ? 'BACKTEST_ONLY'
        : rejected
          ? 'DEMOTED'
          : 'NONE'
  const since = issued.map(row => row.firstIssuedAt.getTime()).sort((a, b) => a - b)[0]
  return {
    status: strategyPromoted ? 'ALPHA_DEMONSTRATED' : 'NO_ALPHA_DEMONSTRATED',
    strategyGate,
    forecastStatus: forecastPromoted ? 'FORECAST_BETTER_THAN_REFERENCE' : 'NO_FORECAST_IMPROVEMENT',
    level,
    engineOperational: issued.length > 0,
    collectingEvidence: collecting,
    since: since === undefined ? null : new Date(since).toISOString(),
  }
}

// ---------------------------------------------------------------------------
// Counterfactual portfolios
// ---------------------------------------------------------------------------

const ARM_ORDER = [
  'ADVISOR_ALL',
  'CORE_ONLY',
  'PASSIVE_REFERENCE',
  'DO_NOTHING',
  'ADVISOR_PROMOTED_ONLY',
  'CURRENT_CHAMPION',
  'EQUAL_ALPHA',
  'NO_FLASH',
  'FLASH_ONLY',
]
const armRank = (arm: string) => {
  const index = ARM_ORDER.indexOf(arm)
  return index === -1 ? ARM_ORDER.length : index
}

/** Arms drawn on the growth chart: the plan as followed and its two benchmarks. */
export const CHARTED_ARMS = ['ADVISOR_ALL', 'PASSIVE_REFERENCE', 'DO_NOTHING'] as const

const numberOrNull = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const periodReturnsOf = (run: CounterfactualRunRow) =>
  Array.isArray(run.metrics.periodReturns)
    ? (run.metrics.periodReturns as unknown[]).filter(
        (value): value is number => typeof value === 'number' && Number.isFinite(value)
      )
    : []

/**
 * Annualised mean monthly return of an arm over a benchmark arm, with a
 * stationary-bootstrap 95 % interval (blocks of about n^(1/3) months).
 */
const activeReturn = (returns: readonly number[], benchmark: readonly number[]) => {
  if (returns.length !== benchmark.length || returns.length < 3) return null
  const active = returns.map((value, index) => value - (benchmark[index] as number))
  const interval = bootstrapPercentileInterval({
    series: active,
    statistic: sample => (mean(sample) ?? 0) * 12,
    seed: SEED,
    replications: 1_000,
    meanBlockLength: Math.max(1, Math.round(Math.cbrt(active.length))),
  })
  return roundInterval(interval)
}

export const counterfactualPortfolio = (
  runs: readonly CounterfactualRunRow[]
): CounterfactualPortfolioDto => {
  const latestAt = Math.max(...runs.map(run => run.computedAt.getTime()))
  const latest = runs.filter(run => run.computedAt.getTime() === latestAt)
  if (latest.length === 0)
    return {
      status: 'no_runs',
      computedAt: null,
      fromDate: null,
      toDate: null,
      months: 0,
      sufficiency: 'too_short',
      episodes: 0,
      arms: [],
      growth: [],
    }
  const returnsOf = new Map(latest.map(run => [run.arm, periodReturnsOf(run)]))
  const months = Math.max(...latest.map(run => numberOrNull(run.metrics.periods) ?? 0))
  const arms = [...latest]
    .sort(
      (left, right) => armRank(left.arm) - armRank(right.arm) || (left.arm < right.arm ? -1 : 1)
    )
    .map((run): CounterfactualArmDto => {
      const returns = returnsOf.get(run.arm) ?? []
      const values = run.valuations.map(valuation => valuation.liquidationNetEur)
      const averageWealth = mean(values.filter(value => Number.isFinite(value)))
      const years = numberOrNull(run.metrics.years)
      const traded = numberOrNull(run.metrics.tradedNotionalEur)
      const taxes = run.metrics.taxesPaidByYear
      const taxTotal =
        taxes && typeof taxes === 'object'
          ? Object.values(taxes as Record<string, unknown>).reduce<number>(
              (sum, value) => sum + (numberOrNull(value) ?? 0),
              0
            )
          : null
      const versus = (benchmark: string) =>
        run.arm === benchmark || !returnsOf.has(benchmark)
          ? null
          : activeReturn(returns, returnsOf.get(benchmark) ?? [])
      return {
        arm: run.arm,
        months: numberOrNull(run.metrics.periods) ?? returns.length,
        finalValueEur: round(values.at(-1) ?? null, 2),
        totalReturn: round(numberOrNull(run.metrics.totalReturn)),
        cagr: round(numberOrNull(run.metrics.cagr)),
        alphaVsPassive: versus('PASSIVE_REFERENCE'),
        alphaVsDoNothing: versus('DO_NOTHING'),
        volatility: round(numberOrNull(run.metrics.volatility)),
        sharpe: round(numberOrNull(run.metrics.sharpe), 4),
        sortino: round(numberOrNull(run.metrics.sortino), 4),
        calmar: round(numberOrNull(run.metrics.calmar), 4),
        maxDrawdown: round(numberOrNull(run.metrics.maxDrawdown)),
        expectedShortfall95: round(numberOrNull(run.metrics.expectedShortfall95)),
        turnover:
          traded !== null && averageWealth && averageWealth > 0 && years && years > 0
            ? round(traded / averageWealth / years, 4)
            : null,
        feesEur: round(numberOrNull(run.metrics.feesPaidEur), 2),
        taxesEur: round(taxTotal, 2),
        flags: [...run.flags],
      }
    })
  const growth = CHARTED_ARMS.flatMap(arm => {
    const run = latest.find(item => item.arm === arm)
    const returns = returnsOf.get(arm) ?? []
    if (!run || run.valuations.length !== returns.length + 1 || returns.length === 0) return []
    let level = 100
    const points = [{ date: run.valuations[0]?.date ?? run.fromDate, value: 100 }]
    for (const [index, value] of returns.entries()) {
      level *= 1 + value
      points.push({
        date: run.valuations[index + 1]?.date ?? run.toDate,
        value: round(level, 4) ?? level,
      })
    }
    return [{ arm, points }]
  })
  const first = latest[0] as CounterfactualRunRow
  const episodes = first.parameters.episodes
  return {
    status: 'ready',
    computedAt: new Date(latestAt).toISOString(),
    fromDate: first.fromDate,
    toDate: first.toDate,
    months,
    sufficiency:
      months < MIN_MONTHS_INDICATIVE
        ? 'too_short'
        : months < MIN_MONTHS_SUFFICIENT
          ? 'indicative'
          : 'sufficient',
    episodes: Array.isArray(episodes) ? episodes.length : 0,
    arms,
    growth,
  }
}

// ---------------------------------------------------------------------------
// Research ledger
// ---------------------------------------------------------------------------

const checkValue = (value: unknown) =>
  typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean'
    ? value
    : null

const toChecks = (checks: unknown[]) =>
  checks.flatMap(raw => {
    if (!raw || typeof raw !== 'object') return []
    const check = raw as Record<string, unknown>
    const id =
      typeof check.id === 'string' ? check.id : typeof check.check === 'string' ? check.check : null
    if (!id) return []
    return [
      {
        id,
        passed: check.passed === true,
        value: checkValue(check.value),
        threshold: checkValue(check.threshold),
        detail: typeof check.detail === 'string' ? check.detail : '',
      },
    ]
  })

const stringOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

export const researchView = (input: {
  trialsByKind: Array<{ kind: string; count: number }>
  verdictCounts: Array<{ registrationHash: string; verdict: string; count: number }>
  registrations: RegistrationRow[]
  verdicts: VerdictRow[]
  models: RegisteredModelRow[]
  regime: RegimeRow | null
}): ResearchViewDto => {
  const verdictOf = new Map(input.verdicts.map(row => [row.registrationHash, row]))
  const totalOf = (verdict: string) =>
    input.verdictCounts
      .filter(row => row.verdict === verdict)
      .reduce((sum, row) => sum + row.count, 0)
  const registrations = input.registrations
    .map((row): ExperimentRegistrationViewDto => {
      const prereg = row.preregistration
      const metric = (prereg.metric as { name?: unknown } | undefined)?.name
      const stopping = prereg.stoppingRule as { maxDurationDays?: unknown } | undefined
      const latest = verdictOf.get(row.hash)
      return {
        hash: row.hash,
        modelId: row.modelId,
        modelVersion: row.modelVersion,
        kind: row.kind,
        horizon: typeof metric === 'string' ? (metric.split('@')[1] ?? null) : null,
        hypothesis: stringOrNull(prereg.hypothesis),
        benchmark: stringOrNull(prereg.benchmark),
        minimumEffect: numberOrNull(prereg.minimumEffect),
        maxDurationDays: numberOrNull(stopping?.maxDurationDays),
        registeredAt: row.registeredAt.toISOString(),
        evaluations: input.verdictCounts
          .filter(count => count.registrationHash === row.hash)
          .reduce((sum, count) => sum + count.count, 0),
        latest: latest
          ? {
              verdict: latest.verdict,
              evaluatedAt: latest.evaluatedAt.toISOString(),
              evidenceKind: latest.evidenceKind,
              checks: toChecks(latest.checks),
            }
          : null,
      }
    })
    .sort(
      (left, right) =>
        left.modelId.localeCompare(right.modelId) ||
        horizonRank(left.horizon ?? '') - horizonRank(right.horizon ?? '')
    )
  const state = input.regime?.state ?? {}
  const probabilities = state.probabilities as Record<string, unknown> | undefined
  return {
    trials: {
      total: input.trialsByKind.reduce((sum, row) => sum + row.count, 0),
      byKind: input.trialsByKind.map(row => ({ kind: row.kind, count: row.count })),
    },
    evaluations: {
      total: input.verdictCounts.reduce((sum, row) => sum + row.count, 0),
      promote: totalOf('PROMOTE'),
      continue: totalOf('CONTINUE'),
      reject: totalOf('REJECT'),
    },
    registrations,
    models: input.models.map(model => ({
      modelId: model.modelId,
      version: model.version,
      family: model.family,
      kind: model.kind,
      status: model.status,
      hypothesis: model.hypothesis,
      history: model.history.map(event => ({
        from: event.fromStatus,
        to: event.toStatus,
        reason: event.reason,
        decidedAt: event.decidedAt.toISOString(),
      })),
    })),
    regime: input.regime
      ? {
          asOf: String(input.regime.asOf).slice(0, 10),
          modelVersion: input.regime.modelVersion,
          mostLikely: input.regime.mostLikely,
          probabilities: probabilities
            ? Object.entries(probabilities).flatMap(([regime, value]) =>
                typeof value === 'number'
                  ? [{ state: regime, probability: round(value, 4) ?? 0 }]
                  : []
              )
            : [],
          outOfDistribution: input.regime.outOfDistribution === 1,
          changepoint: (state.changepoint as { detected?: unknown } | undefined)?.detected === true,
          missingDimensions: Array.isArray(state.missingDimensions)
            ? state.missingDimensions.length
            : 0,
        }
      : null,
  }
}

/** Registrations still accruing evidence (no verdict yet, or the latest is CONTINUE). */
export const gatesCollecting = (research: ResearchViewDto) =>
  research.registrations.filter(row => row.latest === null || row.latest.verdict === 'CONTINUE')
    .length

// ---------------------------------------------------------------------------
// Shadow decisions
// ---------------------------------------------------------------------------

/**
 * Does the choice beat what it rejected? The engine's scoreboard (counts and its one-sided sign
 * test) at one horizon, with the share confirmed (Wilson) and the mean realised difference
 * (bootstrap) as intervals. Outcomes of one decision are not independent: indicative until many.
 */
export const shadowHorizonScoreboard = (
  horizon: string,
  outcomes: readonly ShadowOutcomeRow[]
): ShadowScoreboardDto => {
  const valid = outcomes.filter(row => Number.isFinite(row.realisedDifferenceEur))
  const board = shadowScoreboard(valid)
  const decided = board.selectionConfirmed + board.shadowBetter
  const differences = valid.map(row => row.realisedDifferenceEur)
  const margins = finite(valid.map(row => row.exAnteMarginEur))
  return {
    horizon,
    scored: board.scored,
    selectionConfirmed: board.selectionConfirmed,
    shadowBetter: board.shadowBetter,
    ties: board.ties,
    confirmedShare:
      decided > 0
        ? roundInterval(
            {
              estimate: board.selectionConfirmed / decided,
              ...wilsonInterval({ successes: board.selectionConfirmed, trials: decided }),
            },
            4
          )
        : null,
    meanRealisedDifferenceEur:
      differences.length >= 2
        ? roundInterval(
            bootstrapPercentileInterval({
              series: differences,
              statistic: sample => mean(sample) ?? 0,
              seed: SEED,
              replications: 1_000,
              meanBlockLength: 1,
            }),
            2
          )
        : null,
    meanExAnteMarginEur: round(mean(margins), 2),
    signTestPValue: round(board.signTestPValue, 4),
  }
}

export const shadowDecisionSummary = (input: {
  byKind: ShadowKindRow[]
  outcomesByHorizon: ReadonlyArray<{ horizon: string; outcomes: readonly ShadowOutcomeRow[] }>
}): ShadowDecisionSummaryDto => ({
  decisions: input.byKind.reduce((sum, row) => sum + row.decisions, 0),
  scored: input.byKind.reduce((sum, row) => sum + row.scored, 0),
  byKind: input.byKind.map(row => ({ ...row })),
  horizons: input.outcomesByHorizon.map(item =>
    shadowHorizonScoreboard(item.horizon, item.outcomes)
  ),
})

/** The scoreboard with the most scored alternatives (the shortest horizon on a tie). */
export const leadingScoreboard = (summary: ShadowDecisionSummaryDto) =>
  summary.horizons
    .filter(board => board.scored > 0)
    .reduce<ShadowScoreboardDto | null>(
      (best, board) => (best === null || board.scored > best.scored ? board : best),
      null
    )
