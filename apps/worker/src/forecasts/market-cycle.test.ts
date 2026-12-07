import { describe, expect, it } from 'bun:test'
import {
  createGarchForecaster,
  createReferenceForecaster,
  type MarketForecaster,
  SHORT_HISTORY_MODEL,
} from '@finance-os/finance-engine/forecast-market'
import {
  createSyntheticMarket,
  weekdaySessions,
  type MarketStore,
} from '@finance-os/finance-engine/market'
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

  it('forecasts a one-year instrument with the short-history reference only, probed for leakage', async () => {
    const { deps, forecasts, registrations } = fakeDeps()
    const young = createSyntheticMarket({
      seed: 8,
      start: '2025-01-01',
      sessions: 300,
      estrPercent: 2,
      instruments: [{ id: 'NEWETF', annualDrift: 0.05 }],
    })
    const now = new Date(`${weekdaySessions('2025-01-01', 300)[260]}T22:00:00.000Z`)
    const result = await runMarketForecastCycle(deps as never, { now, store: young })
    const issuedBy = new Set(
      [...forecasts.values()].filter(row => row.status === 'issued').map(row => row.modelId)
    )
    expect([...issuedBy]).toEqual([SHORT_HISTORY_MODEL.id])
    expect(result.leakage?.leakingModels).toEqual([])
    expect(result.leakage?.compared).toBeGreaterThan(0)
    // A reference: no experiment registered for it, no ledger slot spent.
    expect(registrations.some(row => row.modelId === SHORT_HISTORY_MODEL.id)).toBe(false)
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

  it('probes every model for leakage each cycle and rejects the gates of a peeking one', async () => {
    const { deps, registrations, verdicts } = fakeDeps()
    // A deliberately leaking challenger: built from the store it is given, it reads the
    // latest close in storage whatever the cutoff.
    const peeking = (world: MarketStore): MarketForecaster => {
      const reference = createReferenceForecaster()
      return {
        ...reference,
        id: 'test.peeking',
        version: '1',
        family: 'trend',
        hypothesis: 'Reads the latest close in storage.',
        forecast: request =>
          reference.forecast(request).map(forecast => ({
            ...forecast,
            modelId: 'test.peeking',
            modelVersion: '1',
            diagnostics: {
              ...forecast.diagnostics,
              notes: {
                peek: world.bars.filter(bar => bar.instrumentId === forecast.instrumentId).at(-1)
                  ?.close as number,
              },
            },
          })),
      }
    }
    const catalogFor = (world: MarketStore) => [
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
      { forecaster: peeking(world), kind: 'challenger' as const, initialStatus: 'shadow' as const },
    ]
    const now = new Date(`${sessions[2000]}T22:00:00.000Z`)
    const result = await runMarketForecastCycle(deps as never, { now, store, catalogFor })
    expect(result).toMatchObject({ leakage: { leakingModels: ['test.peeking@1'] } })
    const modelOf = new Map(registrations.map(row => [row.hash, row.modelId]))
    const byModel = (modelId: string) =>
      verdicts.filter(row => modelOf.get(row.registrationHash) === modelId)
    expect(byModel('test.peeking').map(row => row.verdict)).toEqual(['REJECT', 'REJECT', 'REJECT'])
    expect(
      byModel('test.peeking').every(
        row =>
          row.checks.find((check: { id: string }) => check.id === 'no_pit_leakage')?.passed ===
          false
      )
    ).toBe(true)
    // The honest challenger keeps collecting evidence.
    expect(byModel('market.vol.garch11').map(row => row.verdict)).toEqual([
      'CONTINUE',
      'CONTINUE',
      'CONTINUE',
    ])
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

describe('language-model challenger in the cycle', () => {
  it('issues shadow forecasts only from validated answers and counts every outcome', async () => {
    const { deps, forecasts } = fakeDeps()
    let calls = 0
    const llm = {
      extract: async () => {
        calls += 1
        // First answer valid, second refused by the budget, the rest not configured.
        if (calls === 1) {
          return {
            status: 'ok' as const,
            task: 'market_return_quantiles' as const,
            tier: 'medium' as const,
            modelId: 'anthropic:claude-sonnet-4-6',
            extractorVersion: 'market-llm-quantiles-v1',
            schemaVersion: 'market-quantiles-1',
            cacheKey: 'k',
            cacheHit: false,
            output: { q05: -0.06, q25: -0.02, q50: 0.005, q75: 0.03, q95: 0.07, rationale: 'r' },
            rejected: [],
          }
        }
        if (calls === 2) {
          return {
            status: 'budget_blocked' as const,
            task: 'market_return_quantiles' as const,
            tier: 'medium' as const,
            reasons: ['daily budget reached'],
          }
        }
        return {
          status: 'not_configured' as const,
          task: 'market_return_quantiles' as const,
          tier: 'medium' as const,
          reason: 'no model',
        }
      },
    }
    const now = new Date(`${sessions[2000]}T22:00:00.000Z`)
    const result = await runMarketForecastCycle({ ...deps, llm } as never, { now, store })
    expect(result).toMatchObject({ status: 'ran' })
    expect('llmAnswers' in result ? result.llmAnswers : null).toEqual({
      ok: 1,
      budget_blocked: 1,
      not_configured: 4,
    })
    const llmForecasts = [...forecasts.values()].filter(
      row => row.modelId === 'market.llm.quantiles'
    )
    expect(llmForecasts.filter(row => row.status === 'issued')).toHaveLength(1)
    expect(llmForecasts[0]?.modelVersion).toBe(
      'anthropic:claude-sonnet-4-6:market-llm-quantiles-v1'
    )
  })

  it('leaves the challenger out of the catalog when no model is configured', async () => {
    const { deps, models } = fakeDeps()
    const now = new Date(`${sessions[2000]}T22:00:00.000Z`)
    await runMarketForecastCycle(deps as never, { now, store })
    expect(models.some(model => model.modelId === 'market.llm.quantiles')).toBe(false)
  })
})
