import type { AlphaRepository } from '@finance-os/db/alpha'
import type { MarketDataRepository } from '@finance-os/db/market-data'
import type { DecisionInput, DecisionOutput } from '@finance-os/finance-engine/decision'
import {
  aggregateByInstrument,
  DECISION_HORIZONS,
  DEFAULT_META_ENGINE_CONFIG,
  modelViewsFrom,
  panelCorrelation,
  proxiesFor,
  runMetaDecision,
  satelliteSignals,
  vehiclesFromPanel,
  type MetaDecision,
} from '@finance-os/finance-engine/decision/meta-engine'
import {
  RETURN_QUANTILE_LEVELS,
  standingsFromVerdicts,
  type EvidenceLevel,
  type ForecastHorizon,
  type MarketForecast,
} from '@finance-os/finance-engine/forecast-market'
import {
  createMarketIndex,
  DEFAULT_COST_MODEL,
  feeSchedulesOfVenues,
} from '@finance-os/finance-engine/market'
import type { RegimeState } from '@finance-os/finance-engine/regime'
import { FRENCH_TAX_RULES_2026 } from '@finance-os/finance-engine/tax'
import type { MetaDecisionContext } from './episode-record'
import { isNetAlphaPromotion, strategiesInForce } from './performance-alpha'

/**
 * Market intelligence for a decision cycle: reads the latest registered
 * forecasts known at the cutoff (never recomputes them, so the episode cites
 * the exact forecasts it used), the gate standings, the regime and the market
 * panel, and runs the meta decision engine over the Wealth Core's output.
 * Returns null when there is no market data or no forecast: the decision is
 * then the Wealth Core's alone.
 */

export type MarketIntelligenceResult = {
  meta: MetaDecision
  forecastIds: string[]
  context: MetaDecisionContext
}

export type MarketIntelligence = (input: {
  decisionInput: DecisionInput
  output: DecisionOutput
  knownAt: Date
}) => Promise<MarketIntelligenceResult | null>

type ForecastRow = Record<string, unknown>

const toMarketForecast = (row: ForecastRow): MarketForecast | null => {
  const distribution = row.distribution as { kind?: string } & Record<string, unknown>
  if (row.status !== 'issued' || distribution.kind !== 'return_quantiles') return null
  const target = row.target as {
    instrumentId: string
    horizon: ForecastHorizon['label']
    sessions: number
  }
  const { kind: _kind, ...values } = distribution
  return {
    instrumentId: target.instrumentId,
    horizon: { sessions: target.sessions, label: target.horizon },
    knowledgeCutoff: new Date(row.knowledge_watermark as string).toISOString(),
    modelId: row.model_id as string,
    modelVersion: row.model_version as string,
    family: 'reference',
    status: 'issued',
    abstention: null,
    distribution: {
      levels: (values.levels as number[] | undefined) ?? [...RETURN_QUANTILE_LEVELS],
      quantiles: values.quantiles as number[],
      mean: values.mean as number,
      stdev: values.stdev as number,
      probPositive: values.probPositive as number,
      expectedShortfall95: values.expectedShortfall95 as number,
      riskFree: values.riskFree as number,
      meanExcess: values.meanExcess as number,
      probExcessPositive: values.probExcessPositive as number,
    },
    diagnostics: { observations: 0, dataQuality: 1, notes: {} },
  }
}

export const createMarketIntelligence =
  (deps: {
    market: Pick<MarketDataRepository, 'loadMarketStore'>
    alpha: Pick<
      AlphaRepository,
      'latestMarketForecasts' | 'listRegistrations' | 'latestVerdicts' | 'latestRegimeState'
    >
  }): MarketIntelligence =>
  async ({ decisionInput, output, knownAt }) => {
    const store = await deps.market.loadMarketStore({
      fxPairs: [{ base: 'EUR', quote: 'USD' }],
      recordedUpTo: knownAt,
    })
    const panel = createMarketIndex(store).panelAt(knownAt.toISOString(), 'replay')
    if (panel.instruments().length === 0) return null

    const held = decisionInput.holdings
      .filter(holding => holding.assetClass !== 'cash' && !holding.instrumentId.startsWith('cash:'))
      .map(holding => holding.instrumentId)
    const vehicles = vehiclesFromPanel(panel)
    const instrumentIds = [
      ...new Set([...held, ...vehicles.map(vehicle => vehicle.instrumentId)]),
    ].sort()
    const rows = [
      ...(await deps.alpha.latestMarketForecasts({ instrumentIds, knownAt })),
    ] as ForecastRow[]
    const forecasts = rows.flatMap(row => {
      const forecast = toMarketForecast(row)
      return forecast ? [forecast] : []
    })
    if (forecasts.length === 0) return null

    const [registrations, verdicts, regimeRow] = await Promise.all([
      deps.alpha.listRegistrations(),
      deps.alpha.latestVerdicts(),
      deps.alpha.latestRegimeState(knownAt),
    ])
    const forecastStandings = standingsFromVerdicts(
      registrations.filter(row => row.kind === 'forecast'),
      verdicts
    )
    // A strategy tilts the plan only on a net-alpha promotion: prospective, net of every cost.
    const verdictOf = new Map(verdicts.map(row => [row.registrationHash, row]))
    const strategyStandings = new Map<string, EvidenceLevel>(
      strategiesInForce(registrations)
        .filter(row => isNetAlphaPromotion(verdictOf.get(row.hash)))
        .map(row => [row.modelId, 'PROMOTED' as const])
    )
    const aggregated = aggregateByInstrument(forecasts, forecastStandings)
    if (aggregated.size === 0) return null

    const regime = (regimeRow?.state as RegimeState | undefined) ?? null
    // Challengers' own distributions: plausible ones may veto an action, never tilt one.
    // Canary forecasts are scored but never reach a decision.
    const challengerViews = modelViewsFrom(
      rows.flatMap(row => {
        const forecast = row.is_canary === true ? null : toMarketForecast(row)
        return forecast ? [forecast] : []
      }),
      forecastStandings
    )
    const meta = runMetaDecision({
      core: { input: decisionInput, output },
      forecasts: aggregated,
      horizons: DECISION_HORIZONS,
      correlation: panelCorrelation(panel, [...aggregated.keys()].sort()),
      proxies: proxiesFor(decisionInput.holdings, aggregated, panel),
      vehicles,
      regime,
      costModel: DEFAULT_COST_MODEL,
      feeScheduleOfVenue: feeSchedulesOfVenues(decisionInput.venues.map(venue => venue.id)),
      taxRuleSet: FRENCH_TAX_RULES_2026,
      satellite: satelliteSignals(forecasts, forecastStandings, strategyStandings),
      modelViews: challengerViews,
      config: DEFAULT_META_ENGINE_CONFIG,
    })
    // What the decision stood on, frozen with it: the episode can be explained
    // and attributed later without asking today's registry.
    const context: MetaDecisionContext = {
      regime: regime
        ? {
            asOf: regime.asOf,
            modelVersion: regime.modelVersion,
            mostLikely: regime.mostLikely,
            probabilities: regime.probabilities,
            volatilityScale: regime.volatilityScale,
            outOfDistribution: regime.outOfDistribution.isOutOfDistribution,
          }
        : null,
      models: [...new Set(forecasts.map(row => `${row.modelId}@${row.modelVersion}`))].sort(),
      standings: Object.fromEntries(
        [...forecastStandings.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
      ),
      promotedStrategies: [...strategyStandings.keys()].sort(),
    }
    return { meta, forecastIds: rows.map(row => row.id as string).sort(), context }
  }
