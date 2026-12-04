import type { ModelRouter } from '@finance-os/ai/extraction'
import type { AlphaRepository } from '@finance-os/db/alpha'
import type { MarketDataRepository } from '@finance-os/db/market-data'
import type { GraphJournalRepository, ResearchRepository } from '@finance-os/db/research'
import { resolveOutcome, scoreForecast } from '@finance-os/finance-engine/backtest'
import {
  createMarketModelCatalog,
  EVENT_CONDITIONED_MODEL,
  horizonsFor,
  learnedCatalogEntries,
  probeForecastLeakage,
  type CatalogEntry,
  type ForecastHorizon,
  type MarketForecast,
} from '@finance-os/finance-engine/forecast-market'
import {
  createMarketIndex,
  type MarketStore,
  type PointInTimePanel,
} from '@finance-os/finance-engine/market'
import { computeRegimeState } from '@finance-os/finance-engine/regime'
import { loadEventExposures, type EventExposureSnapshot } from './event-exposures'
import { collectLlmForecasts, llmAnswersForPanel } from './llm-forecasts'
import { runMarketGovernance } from './market-governance'
import { runLearningLoop } from './market-learning'
import { noStrategyEvidence, runStrategyGovernance } from './strategy-governance'

/**
 * Daily market forecast cycle: what makes prospective evidence accrue.
 * From the point-in-time panel as known now (replay mode), every catalog
 * model forecasts every tradable instrument at its horizons; each forecast is
 * registered before its outcome exists (one per model, instrument, horizon
 * and origin session, so a rerun is a no-op). Forecasts whose horizon has
 * passed are resolved once on later data and scored. The regime state is
 * recorded alongside. It only reads market data and appends to registries.
 */

export const MARKET_RETURNS_FAMILY = 'market_returns' as const
const RESOLVER_VERSION = 'market_returns.resolver.1'
const DAY_MS = 86_400_000

type Deps = {
  market: Pick<MarketDataRepository, 'loadMarketStore'>
  research: Pick<
    ResearchRepository,
    | 'registerModel'
    | 'issueForecast'
    | 'dueForResolution'
    | 'recordResolution'
    | 'modelStatus'
    | 'recordModelStatus'
    | 'recordHypothesis'
  >
  alpha: Pick<
    AlphaRepository,
    | 'recordRegimeState'
    | 'listRegistrations'
    | 'registerExperiment'
    | 'recordVerdict'
    | 'latestVerdicts'
    | 'resolvedMarketPairs'
    | 'resolvedForecastsOfModel'
  >
  /** The graph journal, for event exposures; absent: the event-conditioned model abstains. */
  journal?: Pick<GraphJournalRepository, 'propagationStatements'>
  /** A configured model router; absent: the language-model challenger is not run. */
  llm?: Pick<ModelRouter, 'extract'>
}

/** 32-bit seed of the day: reruns of a day reproduce the same draws. */
const daySeed = (day: string) => Number.parseInt(day.replaceAll('-', ''), 10) >>> 0

/** Calendar date by which a horizon starting after `origin` should be resolvable. */
export const expectedResolution = (origin: string, horizon: ForecastHorizon, crypto: boolean) =>
  new Date(
    Date.parse(`${origin}T23:59:59.000Z`) +
      Math.ceil(horizon.sessions * (crypto ? 1 : 1.45) + 1) * DAY_MS
  )

export const marketForecastId = (forecast: MarketForecast, origin: string) =>
  `mf:${forecast.modelId}:${forecast.modelVersion}:${forecast.instrumentId}:${forecast.horizon.label}:${origin}`

const distributionOf = (forecast: MarketForecast) => {
  const distribution = forecast.distribution
  if (!distribution) return { kind: 'quantiles' as const, levels: [], values: [] }
  return {
    kind: 'return_quantiles' as const,
    levels: [...distribution.levels],
    quantiles: [...distribution.quantiles],
    mean: distribution.mean,
    stdev: distribution.stdev,
    probPositive: distribution.probPositive,
    probExcessPositive: distribution.probExcessPositive,
    expectedShortfall95: distribution.expectedShortfall95,
    riskFree: distribution.riskFree,
    meanExcess: distribution.meanExcess,
  }
}

export const registerMarketModels = async (
  deps: Pick<Deps, 'research'>,
  catalog: readonly CatalogEntry[],
  now: Date
) => {
  for (const entry of catalog) {
    await deps.research.registerModel({
      modelId: entry.forecaster.id,
      version: entry.forecaster.version,
      family: MARKET_RETURNS_FAMILY,
      kind: entry.kind,
      hypothesis: entry.forecaster.hypothesis,
      // Summary of the gate; the sealed pre-registration lives in experiment_registration.
      preRegistration: { minEffect: 0, scoreRule: 'crps', alpha: 0.05, maxDurationDays: 3 * 365 },
      registeredAt: now,
      initialStatus: entry.initialStatus,
    })
  }
}

export const runMarketForecastCycle = async (
  deps: Deps,
  input: {
    now: Date
    store?: MarketStore
    catalog?: readonly CatalogEntry[]
    /** Tests: a catalog rebuilt from the store it is given (the leakage probe passes a perturbed copy). */
    catalogFor?: (store: MarketStore) => readonly CatalogEntry[]
  }
) => {
  const store =
    input.store ?? (await deps.market.loadMarketStore({ fxPairs: [{ base: 'EUR', quote: 'USD' }] }))
  const cutoff = input.now.toISOString()
  const panelOf = (world: MarketStore) => createMarketIndex(world).panelAt(cutoff, 'replay')
  const panel = panelOf(store)
  const instruments = panel.instruments().filter(instrument => instrument.tradable)
  if (instruments.length === 0)
    return { status: 'no_market_data' as const, issued: 0, abstained: 0, resolved: 0, awaiting: 0 }
  // Graph-derived event exposures as recorded now feed the event-conditioned challenger.
  const events: EventExposureSnapshot | null = deps.journal
    ? await loadEventExposures(deps.journal, input.now)
    : null
  // The language-model challenger runs only with a configured model that answered.
  const llm =
    deps.llm && !input.catalog && !input.catalogFor
      ? await collectLlmForecasts(deps.llm, {
          panel,
          instruments,
          requestId: `market-cycle-${panel.cutoffDate}`,
        })
      : null
  const learned = input.catalog ? [] : learnedCatalogEntries(await deps.alpha.listRegistrations())
  // The fixed catalog plus the challengers born from postmortems (rebuilt from their
  // registrations), its market inputs built from `world`: the leakage probe rebuilds it from a
  // perturbed copy of the store (a language-model answer survives only if its context is unchanged).
  const catalogFor = (world: MarketStore, worldPanel: PointInTimePanel): readonly CatalogEntry[] =>
    input.catalogFor?.(world) ??
    input.catalog ?? [
      ...createMarketModelCatalog({
        eventExposures: events?.exposures ?? null,
        ...(llm?.modelId
          ? {
              llm: {
                modelId: llm.modelId,
                answers:
                  world === store ? llm.answers : llmAnswersForPanel(llm, worldPanel, instruments),
              },
            }
          : {}),
      }),
      ...learned,
    ]
  const catalog = catalogFor(store, panel)
  await registerMarketModels(deps, catalog, input.now)

  const regime = computeRegimeState(panel)
  await deps.alpha.recordRegimeState({
    asOf: panel.cutoffDate,
    knowledgeCutoff: input.now,
    modelVersion: regime.modelVersion,
    mostLikely: regime.mostLikely,
    outOfDistribution: regime.outOfDistribution.isOutOfDistribution,
    state: regime,
  })

  const seed = daySeed(panel.cutoffDate)
  let issued = 0
  let abstained = 0
  const byCalendar = new Map<string, string[]>()
  for (const instrument of instruments) {
    const key = instrument.calendar === 'CRYPTO' ? 'crypto' : 'listed'
    byCalendar.set(key, [...(byCalendar.get(key) ?? []), instrument.id])
  }
  /** Every catalog forecast of the day, from a store's panel and the catalog rebuilt from it. */
  const forecastAll = (world: MarketStore, worldPanel = panelOf(world)) => {
    const worldCatalog = catalogFor(world, worldPanel)
    return [...byCalendar].flatMap(([calendar, instrumentIds]) =>
      horizonsFor({ calendar: calendar === 'crypto' ? 'CRYPTO' : 'XPAR' }).flatMap(horizon =>
        worldCatalog
          .filter(entry => !entry.horizons || entry.horizons.includes(horizon.label))
          .flatMap(entry =>
            entry.forecaster.forecast({ panel: worldPanel, instrumentIds, horizon, seed })
          )
      )
    )
  }
  const forecasts = forecastAll(store, panel)
  // Runtime leakage probe: the same pipeline on a copy of the store where everything later
  // than the cutoff is perturbed or added; a model whose forecasts change is leaking.
  const leakage = probeForecastLeakage({ store, cutoff, forecastAll, original: forecasts })
  const cryptoIds = new Set(byCalendar.get('crypto') ?? [])
  for (const forecast of forecasts) {
    const horizon = forecast.horizon
    const crypto = cryptoIds.has(forecast.instrumentId)
    const origin = panel.totalReturns(forecast.instrumentId).dates.at(-1)
    if (!origin) continue
    const result = await deps.research.issueForecast({
      id: marketForecastId(forecast, origin),
      family: MARKET_RETURNS_FAMILY,
      target: {
        instrumentId: forecast.instrumentId,
        horizon: horizon.label,
        sessions: horizon.sessions,
        originSession: origin,
        measure: 'simple_total_return',
        // An event-conditioned forecast carries the graph paths that explain it.
        ...(forecast.modelId === EVENT_CONDITIONED_MODEL.id && forecast.status === 'issued'
          ? { explanation: explanationOf(events, forecast.instrumentId) }
          : {}),
      },
      horizonDays: horizon.sessions,
      issuedAt: input.now,
      knowledgeWatermark: input.now,
      // Never before issuance: a stale instrument's origin can be weeks old.
      resolvesAt: new Date(
        Math.max(
          expectedResolution(origin, horizon, crypto).getTime(),
          input.now.getTime() + horizon.sessions * DAY_MS
        )
      ),
      distribution: distributionOf(forecast),
      modelId: forecast.modelId,
      modelVersion: forecast.modelVersion,
      resolutionRule: {
        source: 'market_bar_daily',
        method: `total return from the close of ${origin} over ${horizon.sessions} sessions`,
        resolvableAt: `${horizon.sessions} sessions after ${origin}`,
      },
      status: forecast.status,
      abstentionCode: forecast.abstention?.code ?? null,
    })
    if (!result.created) continue
    if (forecast.status === 'issued') issued += 1
    else abstained += 1
  }

  // Resolution on data known now: a forecast whose horizon has not completed
  // in the data yet waits (never resolved on partial data).
  const due = await deps.research.dueForResolution({
    now: input.now,
    limit: 10_000,
    family: MARKET_RETURNS_FAMILY,
  })
  let resolved = 0
  let awaiting = 0
  for (const row of due) {
    if (row.status !== 'issued' || row.distribution.kind !== 'return_quantiles') continue
    const target = row.target as {
      instrumentId: string
      horizon: ForecastHorizon['label']
      sessions: number
      originSession: string
    }
    const horizon: ForecastHorizon = { sessions: target.sessions, label: target.horizon }
    const outcome = resolveOutcome(panel, target.instrumentId, target.originSession, horizon)
    if (!outcome) {
      awaiting += 1
      continue
    }
    const { kind: _kind, ...distribution } = row.distribution
    const scored = scoreForecast(
      {
        instrumentId: target.instrumentId,
        horizon,
        knowledgeCutoff: row.knowledgeWatermark.toISOString(),
        modelId: row.modelId,
        modelVersion: row.modelVersion,
        family: 'reference',
        status: 'issued',
        abstention: null,
        distribution,
        diagnostics: { observations: 0, dataQuality: 1, notes: {} },
      },
      outcome
    )
    if (!scored.scores) continue
    await deps.research.recordResolution({
      forecastId: row.id,
      resolvedAt: input.now,
      outcome: { value: outcome.realisedReturn },
      scores: {
        crps: scored.scores.crps,
        brierPositive: scored.scores.brierPositive,
        brierExcess: scored.scores.brierExcess,
        pit: scored.scores.pit,
        inside90: scored.scores.inside90 ? 1 : 0,
        realisedVariance: outcome.realisedVariance,
        ...(scored.scores.qlike === null ? {} : { qlike: scored.scores.qlike }),
      },
      resolverVersion: RESOLVER_VERSION,
    })
    resolved += 1
  }

  // Postmortems of the reference's resolved forecasts may propose new challengers.
  const universeByAssetClass = new Map<string, string[]>()
  for (const instrument of instruments) {
    universeByAssetClass.set(instrument.assetClass, [
      ...(universeByAssetClass.get(instrument.assetClass) ?? []),
      instrument.id,
    ])
  }
  const learning = await runLearningLoop(deps, {
    now: input.now,
    universeByAssetClass,
  })
  const verdicts = await runMarketGovernance(deps, {
    now: input.now,
    catalog,
    universe: { listed: byCalendar.get('listed') ?? [], crypto: byCalendar.get('crypto') ?? [] },
    leakingModels: leakage.leakingModels,
  })
  const verdictCounts: Record<string, number> = {}
  for (const row of verdicts) verdictCounts[row.verdict] = (verdictCounts[row.verdict] ?? 0) + 1
  // Net alpha is judged by the strategy gate alone. No assembler of prospective net-of-cost
  // strategy evidence exists yet, so a registered strategy waits without a verdict.
  const strategies = await runStrategyGovernance(deps, {
    now: input.now,
    evidenceFor: noStrategyEvidence,
  })
  return {
    status: 'ran' as const,
    issued,
    abstained,
    resolved,
    awaiting,
    regime: regime.mostLikely,
    verdicts: verdictCounts,
    strategies: {
      registered: strategies.registered,
      evaluated: strategies.evaluated.length,
      awaitingEvidence: strategies.awaitingEvidence,
    },
    learnedChallengers: learning.created,
    eventExposures: events?.exposures.length ?? null,
    llmAnswers: llm ? llm.statuses : null,
    leakage: { compared: leakage.compared, leakingModels: [...leakage.leakingModels].sort() },
  }
}

const explanationOf = (events: EventExposureSnapshot | null, instrumentId: string) =>
  (events?.paths.get(instrumentId) ?? []).map(path => ({
    eventId: path.eventId,
    eventType: path.eventType,
    eventPublicAt: path.eventPublicAt,
    weight: path.weight,
    path: path.path,
    statements: path.steps.map(step => step.assertionKey),
  }))
