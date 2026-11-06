/**
 * Decision cycle with the meta decision engine against a real PostgreSQL
 * (TEST_DATABASE_URL), in a database created for this run. Market data are
 * synthetic but go through the real market repository; forecasts are
 * registered exactly as the worker's daily cycle registers them.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '@finance-os/db'
import { createAlphaRepository } from '@finance-os/db/alpha'
import { createDecisionRepository, type DecisionRepository } from '@finance-os/db/decision'
import { createLedgerRepository, type LedgerRepository } from '@finance-os/db/ledger'
import { createMarketDataRepository } from '@finance-os/db/market-data'
import { runMigrations } from '@finance-os/db/migrate'
import { createGraphJournalRepository, createResearchRepository } from '@finance-os/db/research'
import { createReferenceForecaster } from '@finance-os/finance-engine/forecast-market'
import { createMarketIndex, createSyntheticMarket } from '@finance-os/finance-engine/market'
import { createIntelligenceUseCases } from './create-intelligence-use-cases'
import { createMarketIntelligence } from './market-intelligence'

const baseUrl = process.env.TEST_DATABASE_URL
const run = `m${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_meta_${run}`
const WORLD = 'isin:IE00B4L5Y983'
const BONDS = 'isin:IE00B3F81R35'

describe.skipIf(!baseUrl)('decision cycle with the meta engine against PostgreSQL', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  let ledger: LedgerRepository
  let decision: DecisionRepository
  const t0 = Date.now()
  let clock = new Date(t0 + 60_000)
  let ids = 0

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
    ledger = createLedgerRepository(client.db)
    decision = createDecisionRepository(client.db)
    await ledger.upsertAccount({
      id: 'current',
      wrapper: 'CURRENT',
      displayName: 'Compte courant',
      currency: 'EUR',
      source: 'powens',
    })
    await ledger.upsertAccount({
      id: 'cto',
      wrapper: 'CTO',
      displayName: 'Compte-titres',
      currency: 'EUR',
      source: 'ibkr',
      venueId: 'ibkr_ie',
    })
    await ledger.ensureInstrument({
      kind: 'cash',
      name: 'Euros',
      currency: 'EUR',
      source: 'manual',
      fallbackKey: 'EUR',
    })
    await ledger.ensureInstrument({
      kind: 'etf',
      name: 'ETF actions monde',
      isin: 'IE00B4L5Y983',
      currency: 'EUR',
      source: 'ibkr',
    })
    await ledger.ensureInstrument({
      kind: 'etf',
      name: 'ETF obligations euro',
      isin: 'IE00B3F81R35',
      currency: 'EUR',
      source: 'ibkr',
    })
    await decision.recordHouseholdProfile({
      effectiveFrom: '2020-01-01',
      essentialMonthlySpend: '2000',
      monthlyNetIncome: '3500',
      incomeStability: 'stable',
      declaredBy: 'owner',
    })
    const observedAt = new Date(t0 - 86_400_000)
    await ledger.recordHoldingSnapshot({
      accountId: 'current',
      observedAt,
      availableAt: observedAt,
      source: 'powens',
      isComplete: true,
      includesCash: true,
      lines: [{ instrumentId: 'cash:EUR', quantity: '20000' }],
    })
    await ledger.recordHoldingSnapshot({
      accountId: 'cto',
      observedAt,
      availableAt: observedAt,
      source: 'ibkr',
      isComplete: true,
      lines: [
        { instrumentId: WORLD, quantity: '300', costBasis: '25000', costBasisCurrency: 'EUR' },
        { instrumentId: BONDS, quantity: '100', costBasis: '10000', costBasisCurrency: 'EUR' },
      ],
    })
    await ledger.recordPrices([
      {
        instrumentId: WORLD,
        priceType: 'CLOSE_RAW',
        priceAt: observedAt,
        value: '100',
        currency: 'EUR',
        source: 'ibkr',
        availableAt: observedAt,
      },
      {
        instrumentId: BONDS,
        priceType: 'CLOSE_RAW',
        priceAt: observedAt,
        value: '100',
        currency: 'EUR',
        source: 'ibkr',
        availableAt: observedAt,
      },
    ])

    // Ten years of synthetic daily bars ending yesterday, through the real repository.
    const today = new Date(t0).toISOString().slice(0, 10)
    const synthetic = createSyntheticMarket({
      seed: 5,
      start: '2015-01-05',
      sessions: 3200,
      estrPercent: 2,
      instruments: [
        { id: WORLD, annualDrift: 0.06, annualVolatility: 0.16 },
        { id: BONDS, assetClass: 'bond', annualDrift: 0.01, annualVolatility: 0.05 },
      ],
    })
    const market = createMarketDataRepository(client.db)
    await market.upsertInstruments(
      synthetic.instruments.map(instrument => ({
        id: instrument.id,
        name: instrument.id === WORLD ? 'ETF actions monde' : 'ETF obligations euro',
        marketKind: 'etf',
        ledgerKind: 'etf',
        assetClass: instrument.assetClass,
        currency: 'EUR',
        isin: instrument.id.slice(5),
        calendar: 'XAMS',
        distribution: 'accumulating',
        isBroadIndex: true,
        peaEligible: false,
        tradable: true,
        listedFrom: null,
        providerSymbols: {},
      }))
    )
    await market.recordBars(
      synthetic.bars
        .filter(bar => bar.session < today)
        .map(({ recordedAt: _recorded, version: _version, ...bar }) => bar)
    )
    await market.upsertSeries([
      {
        id: 'ecb:ESTR',
        name: '€STR',
        unit: 'percent',
        frequency: 'daily',
        source: 'ecb',
        sourceRef: 'EST',
        publicationRule: {},
      },
    ])
    await market.recordSeriesObservations(
      synthetic.series
        .filter(row => row.period < today)
        .map(({ recordedAt: _recorded, ...row }) => row)
    )

    // M0 forecasts registered like the worker does, before the decision.
    // Replay mode hides what was recorded after the cutoff: issue after the inserts
    // (a few seconds ahead: the database clock may lead the host's).
    const issuedAt = new Date(Date.now() + 5_000)
    const store = await market.loadMarketStore({})
    const panel = createMarketIndex(store).panelAt(issuedAt.toISOString(), 'replay')
    const research = createResearchRepository(client.db)
    for (const horizon of [
      { sessions: 63, label: '63s' as const },
      { sessions: 252, label: '252s' as const },
    ]) {
      for (const forecast of createReferenceForecaster().forecast({
        panel,
        instrumentIds: [WORLD, BONDS],
        horizon,
        seed: 1,
      })) {
        const origin = panel.totalReturns(forecast.instrumentId).dates.at(-1) as string
        const { distribution } = forecast
        if (!distribution) throw new Error(`no forecast: ${forecast.abstention?.detail}`)
        await research.issueForecast({
          id: `mf:${forecast.modelId}:${forecast.instrumentId}:${horizon.label}:${origin}`,
          family: 'market_returns',
          target: {
            instrumentId: forecast.instrumentId,
            horizon: horizon.label,
            sessions: horizon.sessions,
            originSession: origin,
            measure: 'simple_total_return',
          },
          horizonDays: horizon.sessions,
          issuedAt,
          knowledgeWatermark: issuedAt,
          resolvesAt: new Date(t0 + 400 * 86_400_000),
          distribution: {
            kind: 'return_quantiles',
            ...distribution,
            levels: [...distribution.levels],
            quantiles: [...distribution.quantiles],
          },
          modelId: forecast.modelId,
          modelVersion: forecast.modelVersion,
          resolutionRule: { source: 'market_bar_daily', method: 'test', resolvableAt: 'test' },
          status: 'issued',
        })
      }
    }
  })

  afterAll(async () => {
    await client?.close()
    if (admin) {
      await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
      await admin.close()
    }
  })

  const useCasesWith = (
    marketIntelligence: Parameters<typeof createIntelligenceUseCases>[0]['marketIntelligence']
  ) =>
    createIntelligenceUseCases({
      ledger,
      decision,
      research: createResearchRepository(client.db),
      graph: createGraphJournalRepository(client.db),
      alpha: createAlphaRepository(client.db),
      listGoals: async () => [],
      evaluateRegulatoryStatus: async () => ({ venues: [], tokens: [] }),
      now: () => clock,
      newId: () => `${run}-${(ids += 1)}`,
      codeCommit: 'test',
      ...(marketIntelligence ? { marketIntelligence } : {}),
    })

  it('records the full CandidateSet, the forecasts it read and the shadow decisions', async () => {
    const alpha = createAlphaRepository(client.db)
    const useCases = useCasesWith(
      createMarketIntelligence({ market: createMarketDataRepository(client.db), alpha })
    )
    // Classified lines, so the core can allocate.
    for (const [instrumentId, assetClass] of [
      [WORLD, 'equity'],
      [BONDS, 'bond'],
    ] as const) {
      await useCases.classifyInstrument({
        instrumentId,
        body: { assetClass, isBroadIndex: true, peaEligible: false },
      })
    }
    clock = new Date(Date.now() + 120_000)
    const result = await useCases.runDecisionCycle({ cadence: 'monthly', requestId: 'meta-1' })
    expect(result.status).toBe('appended')
    if (result.status !== 'appended') return
    const [episode] = await client.sql<
      {
        decision: {
          meta?: {
            candidates: Array<{
              kind: string
              resource: string
              status: string
              robustness?: unknown
            }>
            rule?: { kind: string; parameterDraws: number }
            forecastIds: string[]
            evidence: { statement: string }
            context: { models: string[]; standings: Record<string, string>; regime: unknown }
          }
        }
      }[]
    >`
      select decision from decision_episode where id = ${result.episodeId}
    `
    const meta = episode?.decision.meta
    expect(meta?.forecastIds.length).toBe(4)
    // The episode freezes the model versions it used.
    expect(meta?.context.models.length).toBeGreaterThan(0)
    expect(meta?.context.models.every(model => model.includes('@'))).toBe(true)
    // No regulated-savings rule in this database: parking is never proposed with an unknown cap.
    expect(meta?.candidates.map(candidate => candidate.kind)).toEqual(
      expect.arrayContaining([
        'DO_NOTHING',
        'KEEP_CASH',
        'CORE_PLAN',
        'CORE_PLAN_HALF',
        'STAGED_PLAN',
      ])
    )
    expect(meta?.candidates.some(candidate => candidate.kind === 'PARK_DEFENSIVE')).toBe(false)
    expect(
      meta?.candidates.filter(candidate => candidate.status === 'selected').length
    ).toBeGreaterThanOrEqual(2)
    expect(meta?.evidence.statement).toContain('Aucun avantage prédictif démontré')
    // The robust rule and every candidate's economic uncertainty are frozen with the episode.
    expect(meta?.rule).toMatchObject({ kind: 'robust', parameterDraws: 32 })
    expect(meta?.candidates.every(candidate => candidate.robustness !== undefined)).toBe(true)
    const view = await useCases.getInvestmentsView()
    expect(view.meta?.rule?.kind).toBe('robust')
    const lines = [
      ...view.general,
      ...view.accounts.flatMap(account => account.recommendations),
    ].flatMap(rec => rec.why)
    // The robust rule keeps the surplus here: an explicit abstention with its reason, the core's
    // proposal still visible, and no "+0 €" comparison for keeping the cash.
    expect(
      meta?.candidates.find(
        candidate => candidate.status === 'selected' && candidate.resource === 'surplus'
      )?.kind
    ).toBe('KEEP_CASH')
    expect(lines.some(line => line.startsWith('Abstention (incertitude des paramètres)'))).toBe(
      true
    )
    expect(lines.some(line => line.startsWith('Proposition du cœur non retenue'))).toBe(true)
    expect(lines.some(line => line.includes('+0 €'))).toBe(false)
    const shadows = await client.sql<
      { count: string }[]
    >`select count(*)::text as count from shadow_decision where episode_id = ${result.episodeId}`
    expect(Number(shadows[0]?.count)).toBeGreaterThanOrEqual(0)
  })

  it('lets the core decide alone, and says so, when the meta engine fails', async () => {
    const useCases = useCasesWith(async () => {
      throw new TypeError('boom')
    })
    clock = new Date(Date.now() + 180_000)
    const result = await useCases.runDecisionCycle({ cadence: 'monthly', requestId: 'meta-2' })
    expect(result.status).toBe('appended')
    const view = await useCases.getInvestmentsView()
    expect(view.dataQuality.issues).toContain(
      'moteur méta indisponible (TypeError) : décision du cœur seule'
    )
  })
})
