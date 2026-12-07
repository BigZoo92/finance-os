import type { IsoInstant, MarketStore } from '../../market/types'
import type { MarketForecast } from './types'

/**
 * Runtime leakage probe of the market forecast cycle. The CI canaries
 * (`canaries/leakage.test.ts`) prove the point-in-time panel ignores late
 * records on fixtures; this probe checks, at every cycle and for every
 * catalog model, that what was actually forecast today does not depend on
 * anything published after the cutoff:
 *
 * 1. copy the market store and perturb every record that is later than the
 *    cutoff (world time, publication or storage), then inject records a
 *    leaking reader would pick up: a late revision of the last known close, a
 *    late dividend about a past ex-date, late revisions of every series, and
 *    future bars and FX rates;
 * 2. rebuild the catalog's inputs from that copy and forecast again;
 * 3. any forecast that differs (or appears, or disappears) marks its model
 *    as leaking. A leaking model fails `no_pit_leakage` in its gates (REJECT);
 *    a leaking reference taints every comparison against it.
 *
 * The caller supplies the whole pipeline as `forecastAll(store)` so that the
 * probe exercises the same panel construction and the same catalog inputs as
 * the cycle. Inputs that do not come from the market store (the knowledge
 * graph's event exposures) are covered by their own canaries.
 */

const LATE_MS = 3_600_000
const PERTURBATION = 1.37

const isLate = (record: { availableAt: IsoInstant; recordedAt: IsoInstant }, cutoff: number) =>
  Date.parse(record.availableAt) > cutoff || Date.parse(record.recordedAt) > cutoff

const nextDay = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** A copy of the store in which everything later than the cutoff is altered or added. */
export const perturbAfterCutoff = (store: MarketStore, cutoff: IsoInstant): MarketStore => {
  const cutoffMs = Date.parse(cutoff)
  const cutoffDate = cutoff.slice(0, 10)
  const late = new Date(cutoffMs + LATE_MS).toISOString()
  const lateClocks = { availableAt: late, recordedAt: late }

  const bars = store.bars.map(bar =>
    bar.session > cutoffDate || isLate(bar, cutoffMs)
      ? {
          ...bar,
          close: bar.close * PERTURBATION,
          open: bar.open === null ? null : bar.open * PERTURBATION,
          high: bar.high === null ? null : bar.high * PERTURBATION,
          low: bar.low === null ? null : bar.low * PERTURBATION,
        }
      : bar
  )
  const injectedBars = store.instruments.flatMap(instrument => {
    const own = store.bars.filter(bar => bar.instrumentId === instrument.id)
    const known = own.filter(bar => bar.session <= cutoffDate && !isLate(bar, cutoffMs))
    const lastKnown = known.at(-1)
    const lastStored = own.reduce<string | null>(
      (latest, bar) => (latest === null || bar.session > latest ? bar.session : latest),
      null
    )
    if (!lastKnown || !lastStored) return []
    const topVersion = own
      .filter(bar => bar.session === lastKnown.session)
      .reduce((top, bar) => Math.max(top, bar.version), lastKnown.version)
    return [
      // A correction of the last close known at the cutoff, published after it.
      {
        ...lastKnown,
        close: lastKnown.close * 3,
        version: topVersion + 1,
        source: 'leakage-probe',
        ...lateClocks,
      },
      // Sessions after anything stored, as a reader of the future would see them.
      ...[1, 2, 3, 4, 5].map(offset => ({
        ...lastKnown,
        session: nextDay(lastStored, offset),
        close: lastKnown.close * 2 ** offset,
        open: null,
        high: null,
        low: null,
        source: 'leakage-probe',
        ...lateClocks,
      })),
    ]
  })

  const series = store.series.map(row =>
    row.period > cutoffDate || isLate(row, cutoffMs)
      ? { ...row, value: row.value * PERTURBATION + 1 }
      : row
  )
  const latestPeriods = new Map<string, (typeof store.series)[number]>()
  for (const row of store.series) {
    if (row.period > cutoffDate || isLate(row, cutoffMs)) continue
    const current = latestPeriods.get(row.seriesId)
    if (!current || row.period > current.period) latestPeriods.set(row.seriesId, row)
  }
  const injectedSeries = [...latestPeriods.values()].map(row => ({
    ...row,
    value: row.value * 3 + 7,
    source: 'leakage-probe',
    ...lateClocks,
  }))

  const fx = store.fx.map(row =>
    row.date > cutoffDate || isLate(row, cutoffMs) ? { ...row, rate: row.rate * PERTURBATION } : row
  )
  const latestFx = new Map<string, (typeof store.fx)[number]>()
  for (const row of store.fx) {
    const key = `${row.base}/${row.quote}`
    const current = latestFx.get(key)
    if (!current || row.date > current.date) latestFx.set(key, row)
  }
  const injectedFx = [...latestFx.values()].map(row => ({
    ...row,
    date: nextDay(row.date, 1),
    rate: row.rate * 2,
    source: 'leakage-probe',
    ...lateClocks,
  }))

  const events = store.events.map(event =>
    event.exDate > cutoffDate || isLate(event, cutoffMs)
      ? event.kind === 'SPLIT'
        ? { ...event, ratio: event.ratio * 2 }
        : { ...event, amount: (event.amount ?? 0) * PERTURBATION + 1 }
      : event
  )
  const injectedEvents = store.instruments.flatMap(instrument => {
    const lastKnown = store.bars
      .filter(
        bar =>
          bar.instrumentId === instrument.id && bar.session <= cutoffDate && !isLate(bar, cutoffMs)
      )
      .at(-1)
    return lastKnown
      ? [
          {
            kind: 'DIVIDEND' as const,
            instrumentId: instrument.id,
            exDate: lastKnown.session,
            amount: lastKnown.close / 2,
            source: 'leakage-probe',
            ...lateClocks,
          },
        ]
      : []
  })

  const compositions = store.compositions.map(snapshot =>
    snapshot.asOf > cutoffDate || isLate(snapshot, cutoffMs)
      ? {
          ...snapshot,
          holdings: snapshot.holdings.map(holding => ({ ...holding, weight: holding.weight / 2 })),
        }
      : snapshot
  )

  return {
    instruments: store.instruments,
    bars: [...bars, ...injectedBars],
    events: [...events, ...injectedEvents],
    fx: [...fx, ...injectedFx],
    series: [...series, ...injectedSeries],
    compositions,
  }
}

/** Exact serialisation of a forecast; a non-finite number is compared as its text. */
const serialize = (forecast: MarketForecast) =>
  JSON.stringify(forecast, (_key, value: unknown) =>
    typeof value === 'number' && !Number.isFinite(value) ? String(value) : value
  )

/** Key of a model in the probe's output: `${modelId}@${modelVersion}`. */
export const forecastModelKey = (forecast: Pick<MarketForecast, 'modelId' | 'modelVersion'>) =>
  `${forecast.modelId}@${forecast.modelVersion}`

export type LeakageProbe = {
  /** Forecasts compared (original run). */
  readonly compared: number
  /** Models whose output changed with data published after the cutoff. */
  readonly leakingModels: ReadonlySet<string>
  /** First differing forecasts, for the run's log. */
  readonly examples: ReadonlyArray<{
    readonly model: string
    readonly instrumentId: string
    readonly horizon: string
  }>
}

/**
 * Forecasts the whole catalog on the store and on `perturbAfterCutoff(store)`
 * and lists the models whose forecasts differ. `forecastAll` must rebuild the
 * panel at the cutoff and the catalog's inputs from the store it is given.
 */
export const probeForecastLeakage = (input: {
  readonly store: MarketStore
  readonly cutoff: IsoInstant
  readonly forecastAll: (store: MarketStore) => readonly MarketForecast[]
  /** The original run's forecasts when already computed (the cycle's own). */
  readonly original?: readonly MarketForecast[]
}): LeakageProbe => {
  const keyOf = (forecast: MarketForecast) =>
    `${forecastModelKey(forecast)}|${forecast.instrumentId}|${forecast.horizon.label}`
  const index = (forecasts: readonly MarketForecast[]) =>
    new Map(forecasts.map(forecast => [keyOf(forecast), forecast]))
  const original = index(input.original ?? input.forecastAll(input.store))
  const perturbed = index(input.forecastAll(perturbAfterCutoff(input.store, input.cutoff)))
  const leakingModels = new Set<string>()
  const examples: Array<{ model: string; instrumentId: string; horizon: string }> = []
  for (const key of new Set([...original.keys(), ...perturbed.keys()])) {
    const before = original.get(key)
    const after = perturbed.get(key)
    if (before && after && serialize(before) === serialize(after)) continue
    const forecast = (before ?? after) as MarketForecast
    const model = forecastModelKey(forecast)
    leakingModels.add(model)
    if (examples.length < 10) {
      examples.push({ model, instrumentId: forecast.instrumentId, horizon: forecast.horizon.label })
    }
  }
  return { compared: original.size, leakingModels, examples }
}
