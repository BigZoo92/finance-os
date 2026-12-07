import { aggregateForecasts, type ModelStanding } from '../../forecast/market/aggregate'
import { REFERENCE_MODEL } from '../../forecast/market/models/reference'
import { SHORT_HISTORY_MODEL } from '../../forecast/market/models/short-history'
import type { AggregatedForecast, EvidenceLevel, MarketForecast } from '../../forecast/market/types'
import type { PointInTimePanel } from '../../market/panel'
import { ledoitWolfCovariance } from '../../regime/ood'
import type { DecisionHolding, Wrapper } from '../types'
import type { MetaDecisionInput, ModelView, SatelliteSignal, VehicleChoice } from './types'

/** A reference model (M0 or the short-history M0s): never a challenger view or satellite signal. */
const isReference = (modelId: string) =>
  modelId === REFERENCE_MODEL.id || modelId === SHORT_HISTORY_MODEL.id

/**
 * Builds the meta engine's market inputs from what the registries and the
 * point-in-time panel hold at the decision's knowledge cutoff. Pure: the
 * caller loads the rows.
 */

/** Decision horizons: listed and crypto forecasts are matched by calendar length. */
export const DECISION_HORIZONS = [
  { label: '3m', years: 0.25 },
  { label: '1y', years: 1 },
] as const

export const decisionHorizonOf = (forecastLabel: string): '3m' | '1y' | null =>
  forecastLabel === '63s' || forecastLabel === '90d'
    ? '3m'
    : forecastLabel === '252s' || forecastLabel === '365d'
      ? '1y'
      : null

/** Weight of a promoted challenger relative to the reference in the meta-model (shrunk). */
export const PROMOTED_MEMBER_WEIGHT = 0.25

/**
 * Aggregated forecasts by instrument and decision horizon. `standings` maps
 * `<modelId>@<forecast horizon label>` to its evidence level.
 */
export const aggregateByInstrument = (
  forecasts: readonly MarketForecast[],
  standings: ReadonlyMap<string, EvidenceLevel>
) => {
  const groups = new Map<string, MarketForecast[]>()
  for (const forecast of forecasts) {
    const horizon = decisionHorizonOf(forecast.horizon.label)
    if (!horizon) continue
    const key = `${forecast.instrumentId}|${horizon}|${forecast.horizon.label}`
    groups.set(key, [...(groups.get(key) ?? []), forecast])
  }
  const result = new Map<string, Map<string, AggregatedForecast>>()
  for (const [key, members] of groups) {
    const [instrumentId, horizon, label] = key.split('|') as [string, string, string]
    const modelStandings = new Map<string, ModelStanding>()
    for (const member of members) {
      const level = standings.get(`${member.modelId}@${label}`) ?? 'NONE'
      modelStandings.set(member.modelId, {
        modelId: member.modelId,
        family: member.family,
        evidenceLevel: level,
        weight: level === 'PROMOTED' ? PROMOTED_MEMBER_WEIGHT : 0,
      })
    }
    // M0 when it issued; otherwise the short-history reference M0s (one year of history),
    // marked so the decision and every surface say "historique court (1 an)". A stale M0s
    // forecast never sits beside an M0 one.
    const full = members.some(
      member => member.modelId === REFERENCE_MODEL.id && member.distribution !== null
    )
    const aggregated = aggregateForecasts({
      forecasts: full
        ? members.filter(member => member.modelId !== SHORT_HISTORY_MODEL.id)
        : members,
      referenceModelId: full ? REFERENCE_MODEL.id : SHORT_HISTORY_MODEL.id,
      standings: modelStandings,
    })
    if (!aggregated) continue
    const byHorizon = result.get(instrumentId) ?? new Map<string, AggregatedForecast>()
    byHorizon.set(horizon, full ? aggregated : { ...aggregated, history: 'short' })
    result.set(instrumentId, byHorizon)
  }
  return result
}

/**
 * Copula correlation of the instruments from standardised daily total
 * returns on their common sessions (last `window` of them), shrunk with
 * Ledoit–Wolf (2004). Instruments without enough common history are left
 * out (the engine then treats them as uncorrelated and says so).
 */
export const panelCorrelation = (
  panel: PointInTimePanel,
  instrumentIds: readonly string[],
  window = 750,
  minimum = 120
): MetaDecisionInput['correlation'] => {
  const series = instrumentIds
    .map(id => ({ id, returns: panel.totalReturns(id) }))
    .filter(entry => entry.returns.dates.length >= minimum)
  if (series.length < 2)
    return { instrumentIds: series.map(entry => entry.id), matrix: series.map(() => [1]) }
  const maps = series.map(
    entry =>
      new Map(
        entry.returns.dates.map((date, index) => [date, entry.returns.values[index] as number])
      )
  )
  const common = [...(maps[0]?.keys() ?? [])]
    .filter(date => maps.every(map => map.has(date)))
    .sort()
    .slice(-window)
  if (common.length < minimum) {
    return { instrumentIds: [series[0]?.id as string], matrix: [[1]] }
  }
  const rows = common.map(date => maps.map(map => map.get(date) as number))
  const sds = series.map((_, column) => {
    const values = rows.map(row => row[column] as number)
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length
    return (
      Math.sqrt(
        values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length - 1)
      ) || 1
    )
  })
  const standardised = rows.map(row => row.map((value, column) => value / (sds[column] as number)))
  const { covariance } = ledoitWolfCovariance(standardised)
  const matrix = covariance.map((row, i) =>
    row.map((value, j) =>
      i === j
        ? 1
        : value / Math.sqrt((covariance[i]?.[i] as number) * (covariance[j]?.[j] as number))
    )
  )
  return { instrumentIds: series.map(entry => entry.id), matrix }
}

/** Investable vehicles of the market universe, with the wrappers each can sit in. */
export const vehiclesFromPanel = (
  panel: PointInTimePanel
): Array<VehicleChoice & { wrappers: Wrapper[] }> =>
  panel
    .instruments()
    .filter(instrument => instrument.tradable && instrument.assetClass !== 'stablecoin')
    .map(instrument => ({
      instrumentId: instrument.id,
      name: instrument.name,
      assetClass: instrument.assetClass,
      peaEligible: instrument.peaEligible === true,
      wrappers:
        instrument.kind === 'crypto'
          ? (['CRYPTO'] as Wrapper[])
          : instrument.peaEligible === true
            ? (['PEA', 'CTO'] as Wrapper[])
            : (['CTO'] as Wrapper[]),
    }))

/**
 * Held lines without their own forecast are priced through a proxy of their
 * class (a broad fund, Bitcoin for crypto) widened by idiosyncratic risk.
 */
export const proxiesFor = (
  holdings: readonly DecisionHolding[],
  forecasts: ReadonlyMap<string, unknown>,
  panel: PointInTimePanel
): MetaDecisionInput['proxies'] => {
  const proxies = new Map<string, { proxyId: string; extraAnnualVolatility: number }>()
  const broadOf = (assetClass: string) =>
    panel
      .instruments()
      .filter(
        instrument =>
          instrument.assetClass === assetClass &&
          instrument.isBroadIndex &&
          forecasts.has(instrument.id)
      )
      .map(instrument => instrument.id)
      .sort()[0]
  for (const holding of holdings) {
    if (
      forecasts.has(holding.instrumentId) ||
      holding.assetClass === 'cash' ||
      holding.assetClass === 'euro_fund'
    )
      continue
    const proxyId =
      holding.assetClass === 'crypto' && forecasts.has('crypto:BTC')
        ? 'crypto:BTC'
        : broadOf(holding.assetClass)
    if (!proxyId) continue
    proxies.set(holding.instrumentId, {
      proxyId,
      // A single stock or a narrow fund carries risk its broad proxy diversifies away.
      extraAnnualVolatility: holding.isBroadIndex ? 0.05 : 0.25,
    })
  }
  return proxies
}

/**
 * Satellite signals: where a challenger's one-year expected excess return
 * differs from the reference's by more than `threshold`. A signal may act
 * (within the satellite budget) only when its model passed the STRATEGY gate
 * (forecast and decision value, net of fees and taxes, DSR and PBO) —
 * `strategyStandings` keyed by model id; a promoted forecast alone is not
 * enough. Every other signal is recorded as a shadow decision.
 */
export const satelliteSignals = (
  forecasts: readonly MarketForecast[],
  forecastStandings: ReadonlyMap<string, EvidenceLevel>,
  strategyStandings: ReadonlyMap<string, EvidenceLevel>,
  threshold = 0.01
): MetaDecisionInput['satellite'] => {
  const reference = new Map<string, MarketForecast>()
  for (const forecast of forecasts) {
    if (
      forecast.modelId === REFERENCE_MODEL.id &&
      decisionHorizonOf(forecast.horizon.label) === '1y'
    ) {
      reference.set(forecast.instrumentId, forecast)
    }
  }
  const promoted: SatelliteSignal[] = []
  const shadow: SatelliteSignal[] = []
  for (const forecast of forecasts) {
    if (isReference(forecast.modelId) || decisionHorizonOf(forecast.horizon.label) !== '1y')
      continue
    const base = reference.get(forecast.instrumentId)
    if (!forecast.distribution || !base?.distribution) continue
    const difference = forecast.distribution.meanExcess - base.distribution.meanExcess
    if (Math.abs(difference) <= threshold) continue
    const strategyPromoted = strategyStandings.get(forecast.modelId) === 'PROMOTED'
    const signal: SatelliteSignal = {
      strategyId: forecast.modelId,
      instrumentId: forecast.instrumentId,
      expectedExcess: difference,
      evidenceLevel: strategyPromoted
        ? 'PROMOTED'
        : (forecastStandings.get(`${forecast.modelId}@${forecast.horizon.label}`) ?? 'NONE'),
      weight: strategyPromoted ? PROMOTED_MEMBER_WEIGHT : 0,
    }
    if (strategyPromoted) promoted.push(signal)
    else shadow.push(signal)
  }
  return { promoted, shadow }
}

/**
 * Every challenger's view for the robust rule: one view per model and forecast
 * horizon label (its evidence is per label), keyed by decision horizon. The
 * engine lets a view veto an action only when its evidence is plausible
 * (registered and not demoted); a view never tilts the core.
 */
export const modelViewsFrom = (
  forecasts: readonly MarketForecast[],
  standings: ReadonlyMap<string, EvidenceLevel>
): ModelView[] => {
  const views = new Map<
    string,
    {
      view: ModelView
      distributions: Map<string, Map<string, NonNullable<MarketForecast['distribution']>>>
    }
  >()
  for (const forecast of forecasts) {
    if (isReference(forecast.modelId) || !forecast.distribution) continue
    const horizon = decisionHorizonOf(forecast.horizon.label)
    if (!horizon) continue
    const key = `${forecast.modelId}@${forecast.horizon.label}`
    let entry = views.get(key)
    if (!entry) {
      const distributions = new Map<
        string,
        Map<string, NonNullable<MarketForecast['distribution']>>
      >()
      entry = {
        distributions,
        view: { modelId: key, evidenceLevel: standings.get(key) ?? 'NONE', distributions },
      }
      views.set(key, entry)
    }
    const byHorizon = entry.distributions.get(forecast.instrumentId) ?? new Map()
    byHorizon.set(horizon, forecast.distribution)
    entry.distributions.set(forecast.instrumentId, byHorizon)
  }
  return [...views.keys()].sort().map(key => (views.get(key) as { view: ModelView }).view)
}
