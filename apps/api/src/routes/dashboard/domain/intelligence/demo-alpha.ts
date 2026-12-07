import type { PerformanceViewDto } from '@finance-os/api-contract/intelligence'
import { performanceMetrics, scoreForecast } from '@finance-os/finance-engine/backtest'
import type { DecisionInput, DecisionOutput } from '@finance-os/finance-engine/decision'
import {
  DEFAULT_META_ENGINE_CONFIG,
  DECISION_HORIZONS,
  runMetaDecision,
  type MetaDecision,
} from '@finance-os/finance-engine/decision/meta-engine'
import {
  createPrng,
  normalCdf,
  normalQuantile,
  type Preregistration,
} from '@finance-os/finance-engine/evaluation'
import { HOUSEHOLD_FLOW_MODELS } from '@finance-os/finance-engine/forecast'
import {
  buildMarketPreregistration,
  createMarketModelCatalog,
  EQUITY_HORIZONS,
  evaluateMarketGate,
  RETURN_QUANTILE_LEVELS,
  type AggregatedForecast,
  type ForecastHorizon,
  type MarketForecast,
  type ResolvedPair,
  type ReturnDistribution,
} from '@finance-os/finance-engine/forecast-market'
import { DEFAULT_COST_MODEL } from '@finance-os/finance-engine/market'
import { REGIME_MODEL_VERSION } from '@finance-os/finance-engine/regime'
import { FRENCH_TAX_RULES_2026 } from '@finance-os/finance-engine/tax'
import type { MetaDecisionContext } from './episode-record'
import type { MonthlyReportContext } from './monthly-report'
import {
  alphaEvidence,
  calibrationSummary,
  counterfactualPortfolio,
  forecastStandings,
  gatesCollecting,
  leadingScoreboard,
  MARKET_SCORE_WINDOW_DAYS,
  marketForecastScores,
  researchView,
  shadowDecisionSummary,
  type CounterfactualRunRow,
  type MarketCountRow,
  type MarketScoreRow,
  type RegisteredModelRow,
  type RegistrationRow,
  type VerdictRow,
} from './performance-alpha'

/**
 * Fictional alpha laboratory of the demo household: market forecasts issued
 * every week for a year on three fictional instruments, scored by the same
 * scoring rules, judged by the same pre-registered gates, and summarised by
 * the same builders as the admin registries. Outcomes come from a seeded
 * generator whose volatility is a little higher than the reference model
 * assumes, so calibration is visibly imperfect and no challenger is promoted.
 * Nothing here touches a database, a provider or the clock.
 */

const DAY_MS = 86_400_000
const DEMO_NOW = new Date('2026-10-01T06:00:00.000Z')
const REGISTERED_AT = '2025-10-01T00:00:00.000Z'
const FIRST_ISSUE = Date.parse('2025-10-06T20:00:00.000Z')
const ISSUE_WEEKS = 52
const RISK_FREE = 0.02

type DemoInstrument = { id: string; drift: number; volatility: number; premium: number }

const INSTRUMENTS: readonly DemoInstrument[] = [
  { id: 'demo:etf-bonds-eur', drift: 0.025, volatility: 0.06, premium: 0.008 },
  { id: 'demo:etf-world', drift: 0.065, volatility: 0.16, premium: 0.035 },
  { id: 'demo:stock-a', drift: 0.05, volatility: 0.45, premium: 0 },
]

/** Calendar days an outcome window covers. */
const WINDOW_DAYS: Record<string, number> = { '21s': 29, '63s': 91 }
const HORIZONS = EQUITY_HORIZONS.filter(horizon => horizon.label in WINDOW_DAYS)

/** Volatility each model assumes, as a multiple of the reference's; the world is 1.15. */
const MODEL_SHAPE: Record<string, { scale: number; tilt: number } | null> = {
  'market.m0.fhs_shrunk': { scale: 1, tilt: 0 },
  'market.trend.tsmom_12m': { scale: 1, tilt: 0.02 },
  'market.xsmom.12_1': null,
  'market.vol.garch11': { scale: 1.1, tilt: 0 },
  'market.vol.har': { scale: 1.12, tilt: 0 },
  'market.regime.vol_scaled': { scale: 0.7, tilt: 0 },
}
const TRUE_VOLATILITY_SCALE = 1.15

/** Lognormal simple-return distribution over `years`, in the registry's quantile levels. */
const lognormal = (input: {
  logMean: number
  logSd: number
  years: number
}): ReturnDistribution => {
  const { logMean, logSd } = input
  const riskFree = (1 + RISK_FREE) ** input.years - 1
  const mean = Math.exp(logMean + (logSd * logSd) / 2) - 1
  const z05 = normalQuantile(0.05)
  return {
    levels: [...RETURN_QUANTILE_LEVELS],
    quantiles: RETURN_QUANTILE_LEVELS.map(
      level => Math.exp(logMean + logSd * normalQuantile(level)) - 1
    ),
    mean,
    stdev: Math.sqrt((Math.exp(logSd * logSd) - 1) * Math.exp(2 * logMean + logSd * logSd)),
    probPositive: normalCdf(logMean / logSd),
    expectedShortfall95:
      (Math.exp(logMean + (logSd * logSd) / 2) * normalCdf(z05 - logSd)) / 0.05 - 1,
    riskFree,
    meanExcess: mean - riskFree,
    probExcessPositive: normalCdf((logMean - Math.log(1 + riskFree)) / logSd),
  }
}

const yearsOf = (horizon: ForecastHorizon) => horizon.sessions / 252

type DemoForecast = {
  modelId: string
  modelVersion: string
  instrumentId: string
  horizon: string
  issuedAt: Date
  resolvesAt: Date
  status: 'issued' | 'abstained'
  distribution: ReturnDistribution | null
  scores: NonNullable<ReturnType<typeof scoreForecast>['scores']> | null
  outcome: number | null
}

const buildForecasts = () => {
  const catalog = createMarketModelCatalog()
  const forecasts: DemoForecast[] = []
  for (const [instrumentIndex, instrument] of INSTRUMENTS.entries()) {
    const world = createPrng(7_000 + instrumentIndex)
    const tilts = createPrng(8_000 + instrumentIndex)
    for (let week = 0; week < ISSUE_WEEKS; week += 1) {
      const issuedAt = new Date(FIRST_ISSUE + week * 7 * DAY_MS)
      // The trend signal of the week, shared by every horizon.
      const trend = tilts.uniform() < 0.5 ? -1 : 1
      for (const horizon of HORIZONS) {
        const years = yearsOf(horizon)
        const resolvesAt = new Date(issuedAt.getTime() + (WINDOW_DAYS[horizon.label] ?? 0) * DAY_MS)
        const realisedSd = instrument.volatility * TRUE_VOLATILITY_SCALE * Math.sqrt(years)
        const realised =
          Math.exp(
            (instrument.drift - (instrument.volatility * instrument.volatility) / 2) * years +
              realisedSd * world.normal()
          ) - 1
        const resolved = resolvesAt.getTime() <= DEMO_NOW.getTime()
        for (const entry of catalog) {
          const shape = MODEL_SHAPE[entry.forecaster.id]
          const base = {
            modelId: entry.forecaster.id,
            modelVersion: entry.forecaster.version,
            instrumentId: instrument.id,
            horizon: horizon.label,
            issuedAt,
            resolvesAt,
          }
          if (!shape) {
            forecasts.push({
              ...base,
              status: 'abstained',
              distribution: null,
              scores: null,
              outcome: null,
            })
            continue
          }
          const logSd = instrument.volatility * shape.scale * Math.sqrt(years)
          const distribution = lognormal({
            logMean:
              (Math.log(1 + RISK_FREE) +
                instrument.premium +
                trend * shape.tilt -
                (instrument.volatility * instrument.volatility * shape.scale * shape.scale) / 2) *
              years,
            logSd,
            years,
          })
          const forecast: MarketForecast = {
            instrumentId: instrument.id,
            horizon,
            knowledgeCutoff: issuedAt.toISOString(),
            modelId: entry.forecaster.id,
            modelVersion: entry.forecaster.version,
            family: entry.forecaster.family,
            status: 'issued',
            abstention: null,
            distribution,
            diagnostics: { observations: 0, dataQuality: 1, notes: {} },
          }
          const scored = resolved
            ? scoreForecast(forecast, {
                originSession: issuedAt.toISOString().slice(0, 10),
                resolutionSession: resolvesAt.toISOString().slice(0, 10),
                realisedReturn: realised,
                realisedVariance: realisedSd * realisedSd,
              }).scores
            : null
          forecasts.push({
            ...base,
            status: 'issued',
            distribution,
            scores: scored,
            outcome: resolved ? realised : null,
          })
        }
      }
    }
  }
  return { catalog, forecasts }
}

/** Monthly gate evaluations (end of each month), as the worker records them daily. */
const EVALUATION_DATES = Array.from({ length: 12 }, (_, index) =>
  new Date(Date.UTC(2025, 10 + index, 1, 5, 0, 0)).toISOString()
)

const buildRegistry = () => {
  const { catalog, forecasts } = buildForecasts()
  const challengers = catalog.filter(entry => entry.kind === 'challenger')
  const reference = catalog.find(entry => entry.kind === 'reference')
  const registrations: RegistrationRow[] = []
  const verdicts: Array<VerdictRow & { all: VerdictRow[] }> = []
  const verdictCounts: Array<{ registrationHash: string; verdict: string; count: number }> = []
  const statusChanges = new Map<string, Array<{ to: string; reason: string; at: Date }>>()

  const referenceOf = new Map(
    forecasts
      .filter(row => row.modelId === reference?.forecaster.id && row.scores)
      .map(row => [`${row.instrumentId}|${row.horizon}|${row.issuedAt.getTime()}`, row])
  )
  for (const entry of challengers) {
    for (const horizon of HORIZONS) {
      const sealed: Preregistration = buildMarketPreregistration({
        forecaster: entry.forecaster,
        horizon,
        universe: INSTRUMENTS.map(instrument => instrument.id),
        registeredAt: REGISTERED_AT,
        // Demo ledger: one slot per registration, in registration order.
        ledgerSlot: registrations.length + 1,
      })
      registrations.push({
        hash: sealed.hash,
        modelId: entry.forecaster.id,
        modelVersion: entry.forecaster.version,
        kind: 'forecast',
        preregistration: sealed,
        registeredAt: new Date(REGISTERED_AT),
      })
      const all: VerdictRow[] = []
      for (const evaluatedAt of EVALUATION_DATES) {
        const pairs: ResolvedPair[] = forecasts.flatMap(row => {
          const paired = referenceOf.get(
            `${row.instrumentId}|${row.horizon}|${row.issuedAt.getTime()}`
          )
          if (
            row.modelId !== entry.forecaster.id ||
            row.horizon !== horizon.label ||
            !row.scores ||
            !row.distribution ||
            !paired?.scores ||
            !paired.distribution ||
            row.resolvesAt.toISOString() > evaluatedAt
          )
            return []
          return [
            {
              issuedAt: row.issuedAt.toISOString(),
              resolvedAt: row.resolvesAt.toISOString(),
              instrumentId: row.instrumentId,
              crpsModel: row.scores.crps,
              crpsReference: paired.scores.crps,
              referenceStdev: paired.distribution.stdev,
              probabilityModel: row.distribution.probPositive,
              probabilityReference: paired.distribution.probPositive,
              positive: (row.outcome ?? 0) > 0,
            },
          ]
        })
        const { evaluation, rounds } = evaluateMarketGate({
          preregistration: sealed,
          registeredHash: sealed.hash,
          pairs,
          leakageDetected: false,
        })
        all.push({
          registrationHash: sealed.hash,
          evaluatedAt: new Date(evaluatedAt),
          verdict: evaluation.verdict,
          evidenceKind: 'prospective',
          checks: evaluation.checks.map(check => ({ ...check, rounds })),
        })
      }
      const latest = all.at(-1) as VerdictRow
      verdicts.push({ ...latest, all })
      for (const verdict of ['PROMOTE', 'CONTINUE', 'REJECT'] as const) {
        const count = all.filter(row => row.verdict === verdict).length
        if (count > 0) verdictCounts.push({ registrationHash: sealed.hash, verdict, count })
      }
      const firstDecisive = all.find(row => row.verdict !== 'CONTINUE')
      if (firstDecisive) {
        statusChanges.set(entry.forecaster.id, [
          ...(statusChanges.get(entry.forecaster.id) ?? []),
          {
            to: firstDecisive.verdict === 'PROMOTE' ? 'champion' : 'rejected',
            reason: `gate ${firstDecisive.verdict} (${horizon.label})`,
            at: firstDecisive.evaluatedAt,
          },
        ])
      }
    }
  }

  const registered = new Date(REGISTERED_AT)
  const models: RegisteredModelRow[] = [
    ...catalog.map(entry => {
      const history: RegisteredModelRow['history'] = [
        {
          fromStatus: null,
          toStatus: entry.initialStatus,
          reason: 'registered',
          decidedAt: registered,
        },
      ]
      // One status change per model: the first decisive gate.
      const change = (statusChanges.get(entry.forecaster.id) ?? []).sort(
        (left, right) => left.at.getTime() - right.at.getTime()
      )[0]
      if (change)
        history.push({
          fromStatus: entry.initialStatus,
          toStatus: change.to,
          reason: change.reason,
          decidedAt: change.at,
        })
      return {
        modelId: entry.forecaster.id,
        version: entry.forecaster.version,
        family: 'market_returns',
        kind: entry.kind,
        hypothesis: entry.forecaster.hypothesis,
        status: history.at(-1)?.toStatus ?? null,
        history,
      }
    }),
    ...[HOUSEHOLD_FLOW_MODELS.reference, HOUSEHOLD_FLOW_MODELS.challenger].map(model => ({
      modelId: model.modelId,
      version: model.version,
      family: 'household_flows',
      kind: model.kind,
      hypothesis: model.hypothesis,
      status: model.kind === 'reference' ? 'champion' : 'shadow',
      history: [
        {
          fromStatus: null,
          toStatus: model.kind === 'reference' ? 'champion' : 'shadow',
          reason: 'registered',
          decidedAt: new Date('2024-01-01T00:00:00.000Z'),
        },
      ],
    })),
  ]

  const counts: MarketCountRow[] = []
  for (const row of forecasts) {
    const existing = counts.find(
      count =>
        count.modelId === row.modelId &&
        count.modelVersion === row.modelVersion &&
        count.horizon === row.horizon &&
        count.status === row.status
    )
    if (existing) existing.count += 1
    else
      counts.push({
        modelId: row.modelId,
        modelVersion: row.modelVersion,
        horizon: row.horizon,
        status: row.status,
        count: 1,
        firstIssuedAt: row.issuedAt,
      })
  }
  const since = DEMO_NOW.getTime() - MARKET_SCORE_WINDOW_DAYS * DAY_MS
  const scores: MarketScoreRow[] = forecasts.flatMap(row =>
    row.scores && row.distribution && row.resolvesAt.getTime() >= since
      ? [
          {
            modelId: row.modelId,
            modelVersion: row.modelVersion,
            horizon: row.horizon,
            issuedAt: row.issuedAt,
            resolvesAt: row.resolvesAt,
            crps: row.scores.crps,
            brierPositive: row.scores.brierPositive,
            pit: row.scores.pit,
            inside90: row.scores.inside90 ? 1 : 0,
            probPositive: row.distribution.probPositive,
            outcome: row.outcome,
          },
        ]
      : []
  )
  return {
    counts,
    scores,
    registrations,
    verdicts: verdicts.map(({ all: _all, ...row }) => row),
    verdictCounts,
    models,
  }
}

// ---------------------------------------------------------------------------
// Counterfactual portfolios: twelve fictional months, same metric functions
// ---------------------------------------------------------------------------

const DEMO_ARMS: ReadonlyArray<{
  arm: string
  equity: number
  bond: number
  noise: number
  feesEur: number
  taxesEur: number
  tradedEur: number
}> = [
  { arm: 'DO_NOTHING', equity: 0.55, bond: 0.1, noise: 0, feesEur: 0, taxesEur: 0, tradedEur: 0 },
  {
    arm: 'CORE_ONLY',
    equity: 0.66,
    bond: 0.16,
    noise: 0,
    feesEur: 43.4,
    taxesEur: 89.4,
    tradedEur: 9_100,
  },
  {
    arm: 'ADVISOR_ALL',
    equity: 0.665,
    bond: 0.16,
    noise: 0,
    feesEur: 41.9,
    taxesEur: 89.4,
    tradedEur: 9_400,
  },
  {
    arm: 'ADVISOR_PROMOTED_ONLY',
    equity: 0.665,
    bond: 0.16,
    noise: 0,
    feesEur: 41.9,
    taxesEur: 89.4,
    tradedEur: 9_400,
  },
  {
    arm: 'NO_FLASH',
    equity: 0.66,
    bond: 0.16,
    noise: 0,
    feesEur: 39.2,
    taxesEur: 0,
    tradedEur: 8_500,
  },
  {
    arm: 'FLASH_ONLY',
    equity: 0.55,
    bond: 0.1,
    noise: 0,
    feesEur: 2.7,
    taxesEur: 89.4,
    tradedEur: 2_050,
  },
  {
    arm: 'PASSIVE_REFERENCE',
    equity: 0.66,
    bond: 0.17,
    noise: 0,
    feesEur: 31.6,
    taxesEur: 0,
    tradedEur: 7_600,
  },
  {
    arm: 'EQUAL_ALPHA',
    equity: 0.665,
    bond: 0.16,
    noise: 0.004,
    feesEur: 55.1,
    taxesEur: 89.4,
    tradedEur: 11_200,
  },
  {
    arm: 'CURRENT_CHAMPION',
    equity: 0.665,
    bond: 0.16,
    noise: 0,
    feesEur: 41.9,
    taxesEur: 89.4,
    tradedEur: 9_400,
  },
  {
    arm: 'CHALLENGER:market.vol.garch11',
    equity: 0.665,
    bond: 0.16,
    noise: 0.002,
    feesEur: 47.5,
    taxesEur: 89.4,
    tradedEur: 10_100,
  },
]

const buildCounterfactualRuns = (): CounterfactualRunRow[] => {
  const months = 12
  const market = createPrng(9_100)
  const equity = Array.from({ length: months }, () => 0.006 + 0.038 * market.normal())
  const bonds = Array.from({ length: months }, () => 0.002 + 0.012 * market.normal())
  const dates = [
    '2025-10-01',
    ...Array.from({ length: months }, (_, index) =>
      new Date(Date.UTC(2025, 10 + index, 0)).toISOString().slice(0, 10)
    ),
  ]
  return DEMO_ARMS.map((arm, armIndex) => {
    const noise = createPrng(9_200 + armIndex)
    const cash = 1 - arm.equity - arm.bond
    let value = 71_800
    const valuations = [{ date: dates[0] as string, liquidationNetEur: value }]
    for (let month = 0; month < months; month += 1) {
      const monthly =
        arm.equity * (equity[month] as number) +
        arm.bond * (bonds[month] as number) +
        cash * 0.0012 +
        arm.noise * noise.normal() -
        (month === 0 ? (arm.feesEur + arm.taxesEur) / value : 0)
      value *= 1 + monthly
      valuations.push({
        date: dates[month + 1] as string,
        liquidationNetEur: Math.round(value * 100) / 100,
      })
    }
    const metrics = performanceMetrics(
      valuations.map(point => ({
        date: point.date,
        valueEur: point.liquidationNetEur,
        cumulativeExternalFlowsEur: 0,
      })),
      12
    )
    return {
      arm: arm.arm,
      fromDate: dates[0] as string,
      toDate: dates.at(-1) as string,
      computedAt: DEMO_NOW,
      parameters: {
        episodes: Array.from({ length: 13 }, (_, index) => `demo-episode-${index}`),
      },
      valuations,
      metrics: {
        ...metrics,
        periodReturns: [...metrics.periodReturns],
        feesPaidEur: arm.feesEur,
        taxesPaidByYear: arm.taxesEur > 0 ? { '2025': arm.taxesEur } : {},
        tradedNotionalEur: arm.tradedEur,
      },
      flags: [],
    }
  })
}

// ---------------------------------------------------------------------------
// Shadow decisions: kinds of the fictional year and their scored outcomes
// ---------------------------------------------------------------------------

/** Outcome rows per kind: every decision old enough is scored at 3 months, the first ones at 1 year. */
const SHADOW_KINDS = [
  { kind: 'CORE_PLAN_HALF', origin: 'meta', decisions: 12, scored: 10 },
  { kind: 'HALF_ACTION', origin: 'meta', decisions: 4, scored: 3 },
  { kind: 'PARK_DEFENSIVE', origin: 'meta', decisions: 11, scored: 9 },
  { kind: 'SATELLITE', origin: 'satellite_shadow', decisions: 6, scored: 4 },
  { kind: 'STAGED_PLAN', origin: 'meta', decisions: 12, scored: 10 },
]

/**
 * Fictional outcomes scored like the worker does: the realised difference (rejected minus
 * selected, after costs and taxes) decides the verdict, ties within one euro.
 */
const shadowOutcomesOf = (count: number, seed: number) => {
  const prng = createPrng(seed)
  return Array.from({ length: count }, () => {
    const realisedDifferenceEur = Math.round((-9 + 34 * prng.normal()) * 100) / 100
    return {
      verdict:
        Math.abs(realisedDifferenceEur) <= 1
          ? ('tie' as const)
          : realisedDifferenceEur > 0
            ? ('shadow_better' as const)
            : ('selection_confirmed' as const),
      realisedDifferenceEur,
      exAnteMarginEur: Math.round((8 + 14 * prng.uniform()) * 100) / 100,
    }
  })
}

const buildShadowOutcomes = () => [
  { horizon: '3m', outcomes: shadowOutcomesOf(33, 9_300) },
  { horizon: '1y', outcomes: shadowOutcomesOf(3, 9_301) },
]

// ---------------------------------------------------------------------------
// Assembled sections
// ---------------------------------------------------------------------------

let registryCache: ReturnType<typeof buildRegistry> | null = null
const demoRegistry = () => {
  registryCache ??= buildRegistry()
  return registryCache
}

const DEMO_REGIME = {
  asOf: '2026-09-30',
  modelVersion: `${REGIME_MODEL_VERSION}+cfg.demo`,
  mostLikely: 'normal',
  probabilities: { calm: 0.22, normal: 0.64, stressed: 0.14 },
  volatilityScale: 1.04,
}

const buildSections = (): Pick<
  PerformanceViewDto,
  'evidence' | 'portfolio' | 'marketForecasts' | 'research' | 'shadow'
> => {
  const registry = demoRegistry()
  const research = researchView({
    trialsByKind: [{ kind: 'backtest', count: 18 }],
    verdictCounts: registry.verdictCounts,
    registrations: registry.registrations,
    verdicts: registry.verdicts,
    models: registry.models,
    regime: {
      asOf: DEMO_REGIME.asOf,
      modelVersion: DEMO_REGIME.modelVersion,
      mostLikely: DEMO_REGIME.mostLikely,
      outOfDistribution: 0,
      state: {
        probabilities: DEMO_REGIME.probabilities,
        volatilityScale: DEMO_REGIME.volatilityScale,
        changepoint: { detected: false, since: null },
        missingDimensions: ['credit', 'inflation', 'macro_surprise'],
      },
    },
  })
  return {
    evidence: alphaEvidence({
      counts: registry.counts,
      scores: registry.scores,
      registrations: registry.registrations,
      verdicts: registry.verdicts,
      trials: research.trials.total,
    }),
    marketForecasts: {
      windowDays: MARKET_SCORE_WINDOW_DAYS,
      rows: marketForecastScores({
        counts: registry.counts,
        scores: registry.scores,
        models: registry.models.filter(model => model.family === 'market_returns'),
        standings: forecastStandings(registry.registrations, registry.verdicts),
      }),
    },
    research,
    shadow: shadowDecisionSummary({
      byKind: SHADOW_KINDS,
      outcomesByHorizon: buildShadowOutcomes(),
    }),
    portfolio: counterfactualPortfolio(buildCounterfactualRuns()),
  }
}

let cached: ReturnType<typeof buildSections> | null = null
export const getDemoAlphaSections = () => {
  cached ??= buildSections()
  return cached
}

export const getDemoMonthlyContext = (): MonthlyReportContext => {
  const sections = getDemoAlphaSections()
  return {
    alphaStatus: sections.evidence.status,
    forecastStatus: sections.evidence.forecastStatus,
    calibration: calibrationSummary(sections.marketForecasts.rows),
    scoreboard: leadingScoreboard(sections.shadow),
    gatesCollecting: gatesCollecting(sections.research),
  }
}

// ---------------------------------------------------------------------------
// The October decision's meta comparison
// ---------------------------------------------------------------------------

/** Fictional reference forecasts of the instruments the October decision holds or buys. */
const DECISION_FORECASTS: ReadonlyArray<{
  id: string
  excess: number
  volatility: number
  /** Fictional line with one year of history: forecast by the short-history reference M0s. */
  shortHistory?: true
}> = [
  { id: 'crypto:BTC', excess: 0.04, volatility: 0.6 },
  { id: 'demo:etf-bonds-eur', excess: 0.008, volatility: 0.06, shortHistory: true },
  { id: 'demo:etf-world', excess: 0.035, volatility: 0.16 },
  { id: 'demo:etf-world-cto', excess: 0.035, volatility: 0.16 },
  // A single stock: the risk of an index line without its diversification.
  { id: 'demo:stock-a', excess: 0, volatility: 0.45 },
]

const CORRELATION: Record<string, Record<string, number>> = {
  'crypto:BTC': {
    'demo:etf-bonds-eur': 0,
    'demo:etf-world': 0.3,
    'demo:etf-world-cto': 0.3,
    'demo:stock-a': 0.25,
  },
  'demo:etf-bonds-eur': { 'demo:etf-world': 0.1, 'demo:etf-world-cto': 0.1, 'demo:stock-a': 0.05 },
  'demo:etf-world': { 'demo:etf-world-cto': 0.99, 'demo:stock-a': 0.5 },
  'demo:etf-world-cto': { 'demo:stock-a': 0.5 },
}

const correlationOf = (left: string, right: string) =>
  left === right ? 1 : (CORRELATION[left]?.[right] ?? CORRELATION[right]?.[left] ?? 0)

const aggregated = (
  instrumentId: string,
  excess: number,
  volatility: number,
  knowledgeCutoff: string,
  shortHistory = false
) =>
  new Map(
    DECISION_HORIZONS.map(horizon => {
      const distribution = lognormal({
        logMean: (Math.log(1 + RISK_FREE) + excess - (volatility * volatility) / 2) * horizon.years,
        logSd: volatility * Math.sqrt(horizon.years),
        years: horizon.years,
      })
      const forecast: AggregatedForecast = {
        instrumentId,
        horizon: {
          sessions: Math.round(horizon.years * 252),
          label: horizon.label === '3m' ? '63s' : '252s',
        },
        knowledgeCutoff,
        reference: distribution,
        aggregate: distribution,
        members: [
          {
            modelId: shortHistory ? 'market.m0s.short_history' : 'market.m0.fhs_shrunk',
            version: '1',
            weight: 1,
          },
        ],
        modelDisagreement: 0,
        modelUncertainty: 1,
        evidenceLevel: 'SHADOW',
        alphaTiltWeight: 0,
        dataQuality: 1,
        ...(shortHistory ? { history: 'short' as const } : {}),
      }
      return [horizon.label, forecast] as const
    })
  )

/**
 * The meta engine over the demo's October Wealth Core decision, with
 * fictional reference forecasts: the same engine, scenario cube and
 * selection rule as a real cycle. The stablecoin has no forecast on purpose,
 * so the comparison shows how a missing forecast is handled.
 */
export const demoMetaDecision = (
  input: DecisionInput,
  output: DecisionOutput
): { meta: MetaDecision; forecastIds: string[]; context: MetaDecisionContext } => {
  const ids = DECISION_FORECASTS.map(item => item.id)
  const meta = runMetaDecision({
    core: { input, output },
    forecasts: new Map(
      DECISION_FORECASTS.map(item => [
        item.id,
        aggregated(
          item.id,
          item.excess,
          item.volatility,
          input.knowledgeWatermark,
          item.shortHistory === true
        ),
      ])
    ),
    horizons: DECISION_HORIZONS,
    correlation: {
      instrumentIds: ids,
      matrix: ids.map(row => ids.map(column => correlationOf(row, column))),
    },
    proxies: new Map(),
    vehicles: [
      {
        instrumentId: 'demo:etf-world-cto',
        name: 'ETF actions monde (compte-titres)',
        assetClass: 'equity',
        peaEligible: false,
        wrappers: ['CTO'],
      },
    ],
    regime: null,
    costModel: DEFAULT_COST_MODEL,
    feeScheduleOfVenue: {
      'demo-broker-a': 'trade_republic',
      'demo-broker-b': 'ibkr',
      'demo-platform-c': 'crypto_exchange',
    },
    taxRuleSet: FRENCH_TAX_RULES_2026,
    satellite: { promoted: [], shadow: [] },
    config: DEFAULT_META_ENGINE_CONFIG,
  })
  return {
    meta,
    forecastIds: ids.flatMap(id =>
      DECISION_HORIZONS.map(horizon => `demo-forecast:${id}:${horizon.label}`)
    ),
    // What the decision stood on, as a real cycle freezes it: the fictional registry's standings.
    context: {
      regime: { ...DEMO_REGIME, outOfDistribution: false },
      models: ['market.m0.fhs_shrunk@1', 'market.m0s.short_history@1'],
      standings: Object.fromEntries(
        [
          ...forecastStandings(demoRegistry().registrations, demoRegistry().verdicts).entries(),
        ].sort(([left], [right]) => (left < right ? -1 : 1))
      ),
      promotedStrategies: [],
    },
  }
}
