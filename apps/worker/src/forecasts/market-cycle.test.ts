import { describe, expect, it } from 'bun:test'
import {
  createGarchForecaster,
  createReferenceForecaster,
} from '@finance-os/finance-engine/forecast-market'
import { createSyntheticMarket, weekdaySessions } from '@finance-os/finance-engine/market'
import { expectedResolution, runMarketForecastCycle } from './market-cycle'

type Row = Record<string, any>

const fakeDeps = () => {
  const forecasts = new Map<string, Row>()
  const resolutions = new Map<string, Row>()
  const models: Row[] = []
  const regimes: Row[] = []
  const registrations: Row[] = []
  const verdicts: Row[] = []
  const statusEvents: Row[] = []
  return {
    registrations,
    verdicts,
    statusEvents,
    forecasts,
    resolutions,
    models,
    regimes,
    deps: {
      market: {
        loadMarketStore: async () => {
          throw new Error('store is injected in tests')
        },
      },
      research: {
        registerModel: async (input: Row) => {
          const exists = models.some(
            model => model.modelId === input.modelId && model.version === input.version
          )
          if (!exists) models.push(input)
          return { created: !exists }
        },
        issueForecast: async (input: Row) => {
          if (forecasts.has(input.id)) return { id: input.id, hash: 'h', created: false }
          forecasts.set(input.id, { ...input, recordedAt: input.issuedAt })
          return { id: input.id, hash: 'h', created: true }
        },
        dueForResolution: async ({ now }: { now: Date }) =>
          [...forecasts.values()].filter(row => !resolutions.has(row.id) && row.resolvesAt <= now),
        recordResolution: async (input: Row) => {
          resolutions.set(input.forecastId, input)
        },
        modelStatus: async () => null,
        recordHypothesis: async () => undefined,
        recordModelStatus: async (input: Row) => void statusEvents.push(input),
      },
      alpha: {
        recordRegimeState: async (input: Row) => void regimes.push(input),
        listRegistrations: async () => registrations,
        registerExperiment: async (input: Row) => {
          registrations.push({
            ...input,
            id: registrations.length + 1,
            recordedAt: input.registeredAt,
          })
          return { created: true }
        },
        recordVerdict: async (input: Row) => void verdicts.push(input),
        latestVerdicts: async () => [],
        resolvedMarketPairs: async () => [],
        resolvedForecastsOfModel: async () => [],
      },
    },
  }
}

const store = createSyntheticMarket({
  seed: 7,
  start: '2018-01-01',
  sessions: 2200,
  estrPercent: 2,
  instruments: [
    { id: 'WORLD', annualDrift: 0.05 },
    { id: 'BONDS', assetClass: 'bond', annualVolatility: 0.05 },
  ],
})
const sessions = weekdaySessions('2018-01-01', 2200)

describe('market forecast cycle', () => {
  it('registers the catalog, issues each forecast once per origin and records the regime', async () => {
    const { deps, forecasts, models, regimes } = fakeDeps()
    const catalog = [
      {
        forecaster: createReferenceForecaster(),
        kind: 'reference' as const,
        initialStatus: 'champion' as const,
      },
    ]
    const now = new Date(`${sessions[2000]}T22:00:00.000Z`)
    const first = await runMarketForecastCycle(deps as never, { now, store, catalog })
    expect(first).toMatchObject({ status: 'ran', issued: 6, abstained: 0 })
    expect(models.map(model => model.modelId)).toEqual(['market.m0.fhs_shrunk'])
    expect(regimes).toHaveLength(1)
    // Same day, same origin session: nothing new.
    const rerun = await runMarketForecastCycle(deps as never, {
      now: new Date(now.getTime() + 3_600_000),
      store,
      catalog,
    })
    expect(rerun.issued).toBe(0)
    const sample = [...forecasts.values()][0] as Row
    expect(sample.target.originSession).toBe(sessions[2000])
    expect(sample.distribution.kind).toBe('return_quantiles')
    expect(sample.issuedAt.getTime()).toBeLessThan(sample.resolvesAt.getTime())
  })

  it('pre-registers each challenger once per horizon and records a verdict every day', async () => {
    const { deps, registrations, verdicts } = fakeDeps()
    const catalog = [
      {
        forecaster: createReferenceForecaster(),
        kind: 'reference' as const,
        initialStatus: 'champion' as const,
      },
      {
        forecaster: createGarchForecaster(),
        kind: 'challenger' as const,
        initialStatus: 'shadow' as const,
      },
    ]
    const now = new Date(`${sessions[2000]}T22:00:00.000Z`)
    await runMarketForecastCycle(deps as never, { now, store, catalog })
    await runMarketForecastCycle(deps as never, {
      now: new Date(now.getTime() + 86_400_000),
      store,
      catalog,
    })
    // One challenger × three listed horizons, registered once; verdicts every run.
    expect(registrations).toHaveLength(3)
    expect(new Set(registrations.map(row => row.hash)).size).toBe(3)
    expect(verdicts).toHaveLength(6)
    expect(
      verdicts.every(row => row.verdict === 'CONTINUE' && row.evidenceKind === 'prospective')
    ).toBe(true)
  })

  it('resolves only once the horizon has completed in the data, then scores', async () => {
    const { deps, resolutions } = fakeDeps()
    const catalog = [
      {
        forecaster: createReferenceForecaster(),
        kind: 'reference' as const,
        initialStatus: 'champion' as const,
      },
    ]
    const issueDay = new Date(`${sessions[2000]}T22:00:00.000Z`)
    await runMarketForecastCycle(deps as never, { now: issueDay, store, catalog })
    // 30 sessions later the 21-session forecasts are resolvable, the 63 and 252 are not.
    const later = new Date(`${sessions[2030]}T22:00:00.000Z`)
    await runMarketForecastCycle(deps as never, { now: later, store, catalog })
    const resolved = [...resolutions.values()]
    expect(resolved).toHaveLength(2)
    for (const row of resolved) {
      expect(row.scores.crps).toBeGreaterThan(0)
      expect(row.scores.pit).toBeGreaterThan(0)
      expect(row.scores.pit).toBeLessThan(1)
    }
  })

  it('never dates a resolution before the issue, even for a stale instrument', async () => {
    const { deps, forecasts } = fakeDeps()
    const catalog = [
      {
        forecaster: createReferenceForecaster(),
        kind: 'reference' as const,
        initialStatus: 'champion' as const,
      },
    ]
    // Twenty days after the last bar: M0 abstains (stale) but the row is still registered.
    const late = new Date(Date.parse(`${sessions.at(-1)}T22:00:00.000Z`) + 20 * 86_400_000)
    const result = await runMarketForecastCycle(deps as never, { now: late, store, catalog })
    expect(result.abstained).toBeGreaterThan(0)
    for (const row of forecasts.values())
      expect(row.resolvesAt.getTime()).toBeGreaterThan(late.getTime())
  })

  it('estimates the resolution date from sessions (listed) or days (crypto)', () => {
    expect(
      expectedResolution('2026-10-20', { sessions: 21, label: '21s' }, false)
        .toISOString()
        .slice(0, 10)
    ).toBe('2026-11-21')
    expect(
      expectedResolution('2026-10-20', { sessions: 7, label: '7d' }, true)
        .toISOString()
        .slice(0, 10)
    ).toBe('2026-10-28')
  })
})
