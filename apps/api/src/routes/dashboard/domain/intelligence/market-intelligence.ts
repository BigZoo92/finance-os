import type { AlphaRepository } from '@finance-os/db/alpha'
import type { MarketDataRepository } from '@finance-os/db/market-data'
import type { DecisionInput, DecisionOutput } from '@finance-os/finance-engine/decision'
import {
  aggregateByInstrument,
  DECISION_HORIZONS,
  DEFAULT_META_ENGINE_CONFIG,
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
import { createMarketIndex, DEFAULT_COST_MODEL } from '@finance-os/finance-engine/market'
import type { RegimeState } from '@finance-os/finance-engine/regime'
import { FRENCH_TAX_RULES_2026 } from '@finance-os/finance-engine/tax'

/**
 * Market intelligence for a decision cycle: reads the latest registered
 * forecasts known at the cutoff (never recomputes them, so the episode cites
 * the exact forecasts it used), the gate standings, the regime and the market
 * panel, and runs the meta decision engine over the Wealth Core's output.
 * Returns null when there is no market data or no forecast: the decision is
 * then the Wealth Core's alone.
 */

export type MarketIntelligenceResult = { meta: MetaDecision; forecastIds: string[] }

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

/** Fee schedule of a venue, from its id (unknown venues get the engine's prudent default). */
const feeSchedules = (venues: DecisionInput['venues']) => {
  const schedules: Record<string, string> = {}
  for (const venue of venues) {
    const id = venue.id.toLowerCase()
    if (id.includes('trade_republic')) schedules[venue.id] = 'trade_republic'
    else if (id.includes('ibkr') || id.includes('interactive')) schedules[venue.id] = 'ibkr'
    else if (
      id.includes('binance') ||
      id.includes('kraken') ||
      id.includes('coinbase') ||
      id.includes('crypto')
    )
      schedules[venue.id] = 'crypto_exchange'
  }
  return schedules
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
    const verdictOf = new Map(verdicts.map(row => [row.registrationHash, row.verdict]))
    const strategyStandings = new Map<string, EvidenceLevel>(
      registrations
        .filter(row => row.kind === 'strategy' && verdictOf.get(row.hash) === 'PROMOTE')
        .map(row => [row.modelId, 'PROMOTED' as const])
    )
    const aggregated = aggregateByInstrument(forecasts, forecastStandings)
    if (aggregated.size === 0) return null

    const meta = runMetaDecision({
      core: { input: decisionInput, output },
      forecasts: aggregated,
      horizons: DECISION_HORIZONS,
      correlation: panelCorrelation(panel, [...aggregated.keys()].sort()),
      proxies: proxiesFor(decisionInput.holdings, aggregated, panel),
      vehicles,
      regime: (regimeRow?.state as RegimeState | undefined) ?? null,
      costModel: DEFAULT_COST_MODEL,
      feeScheduleOfVenue: feeSchedules(decisionInput.venues),
      taxRuleSet: FRENCH_TAX_RULES_2026,
      satellite: satelliteSignals(forecasts, forecastStandings, strategyStandings),
      config: DEFAULT_META_ENGINE_CONFIG,
    })
    return { meta, forecastIds: rows.map(row => row.id as string).sort() }
  }
