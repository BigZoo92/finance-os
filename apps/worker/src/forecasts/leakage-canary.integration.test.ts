/**
 * LEAKAGE CANARY through PostgreSQL: the production read path (market data
 * writer → `loadMarketStore` → point-in-time panel → daily market forecast
 * cycle and regime state) ignores every record published after the cutoff.
 * The pure suite (`packages/finance-engine/src/canaries/leakage.test.ts`)
 * proves the canary bites on deliberately leaky panels; this one proves the
 * database keeps each record's own clocks, so the panel can enforce them.
 *
 * Runs against a database created for this run when TEST_DATABASE_URL is set;
 * skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '@finance-os/db'
import {
  createMarketDataRepository,
  type MarketBarInput,
  type MarketDataRepository,
} from '@finance-os/db/market-data'
import { runMigrations } from '@finance-os/db/migrate'
import { createReferenceForecaster } from '@finance-os/finance-engine/forecast-market'
import {
  createMarketIndex,
  createSyntheticMarket,
  type MarketStore,
  type PanelMode,
} from '@finance-os/finance-engine/market'
import { runMarketForecastCycle } from './market-cycle'

const baseUrl = process.env.TEST_DATABASE_URL
const run = `c${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_canary_${run}`
const DAY_MS = 86_400_000

type Row = Record<string, unknown>

const INSTRUMENTS = ['EQ0', 'EQ1', 'EQ2', 'EQ3'] as const
const ANALYST_SERIES = 'analyst:EPS_FY1:EQ0'

/** Weekday sessions ending before today, so every clean record is already public. */
const SESSION_COUNT = 700
const firstSession = (() => {
  const start = new Date(Date.now() - Math.ceil((SESSION_COUNT * 7) / 5 + 10) * DAY_MS)
  return start.toISOString().slice(0, 10)
})()
const synthetic = createSyntheticMarket({
  seed: 99,
  start: firstSession,
  sessions: SESSION_COUNT,
  estrPercent: 2.5,
  instruments: INSTRUMENTS.map((id, index) => ({
    id,
    annualDrift: 0.02 * index,
    annualVolatility: 0.12 + 0.03 * index,
  })),
})
const sessions = [...new Set(synthetic.bars.map(bar => bar.session))].sort()
const sessionAt = (fromEnd: number) => sessions[sessions.length - 1 + fromEnd] as string

const captureDeps = (market: MarketDataRepository) => {
  const issued: Row[] = []
  const regimes: Row[] = []
  return {
    issued,
    regimes,
    deps: {
      market,
      research: {
        registerModel: async () => ({ created: true }),
        issueForecast: async (input: Row) => {
          issued.push(input)
          return { id: String(input.id), hash: 'h', created: true }
        },
        dueForResolution: async () => [],
        recordResolution: async () => undefined,
        modelStatus: async () => null,
        recordHypothesis: async () => undefined,
        recordModelStatus: async () => undefined,
      },
      alpha: {
        recordRegimeState: async (input: Row) => void regimes.push(input),
        listRegistrations: async () => [],
        registerExperiment: async () => ({ created: true }),
        recordVerdict: async () => undefined,
        latestVerdicts: async () => [],
        resolvedMarketPairs: async () => [],
        resolvedForecastsOfModel: async () => [],
      },
    },
  }
}

const historicalQueries = (store: MarketStore, cutoff: string) => {
  const read = (mode: PanelMode) => {
    const panel = createMarketIndex(store).panelAt(cutoff, mode)
    return {
      instruments: panel.instruments().map(row => row.id),
      prices: INSTRUMENTS.map(id => ({
        closes: Array.from(panel.closes(id).values),
        returns: Array.from(panel.totalReturns(id).values),
        delisting: panel.delisting(id),
      })),
      estr: Array.from(panel.series('ecb:ESTR').values),
      analyst: Array.from(panel.series(ANALYST_SERIES).values),
      composition: panel.composition('EQ0'),
    }
  }
  return JSON.stringify({ replay: read('replay'), research: read('research') })
}

describe.skipIf(!baseUrl)('LEAKAGE CANARY: market data through PostgreSQL', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  let market: MarketDataRepository
  let cutoff: Date
  const after = (days: number) => new Date(cutoff.getTime() + days * DAY_MS).toISOString()

  const forecastCycle = async (now: Date) => {
    const captured = captureDeps(market)
    const catalog = [
      {
        forecaster: createReferenceForecaster(),
        kind: 'reference' as const,
        initialStatus: 'champion' as const,
      },
    ]
    await runMarketForecastCycle(captured.deps as never, { now, catalog })
    // `issuedAt`/`knowledgeWatermark` are the cutoff itself; everything else is computed.
    return JSON.stringify({ issued: captured.issued, regimes: captured.regimes })
  }
  const load = () => market.loadMarketStore({ fxPairs: [] }) as Promise<MarketStore>

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
    market = createMarketDataRepository(client.db)

    await market.upsertInstruments(
      INSTRUMENTS.map(id => ({
        id,
        name: id,
        marketKind: 'etf' as const,
        ledgerKind: 'etf' as const,
        assetClass: 'equity',
        currency: 'EUR',
        isin: null,
        calendar: 'XPAR' as const,
        distribution: 'accumulating' as const,
        isBroadIndex: id === 'EQ0',
        peaEligible: true,
        tradable: true,
        listedFrom: firstSession,
        providerSymbols: {},
      }))
    )
    await market.upsertSeries(
      ['ecb:ESTR', ANALYST_SERIES].map(id => ({
        id,
        name: id,
        unit: 'percent',
        frequency: 'daily' as const,
        source: 'canary',
        sourceRef: id,
        publicationRule: {},
      }))
    )
    await market.recordBars(
      synthetic.bars.map((bar): MarketBarInput => ({
        instrumentId: bar.instrumentId,
        session: bar.session,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
        currency: bar.currency,
        priceBasis: bar.priceBasis,
        source: 'canary',
        availableAt: bar.availableAt,
      }))
    )
    await market.recordSeriesObservations([
      ...synthetic.series.map(row => ({
        seriesId: row.seriesId,
        period: row.period,
        value: row.value,
        vintageQuality: row.vintageQuality,
        source: 'canary',
        availableAt: row.availableAt,
      })),
      {
        seriesId: ANALYST_SERIES,
        period: sessionAt(-20),
        value: 1.25,
        vintageQuality: 'true_vintage' as const,
        source: 'canary',
        availableAt: `${sessionAt(-19)}T08:00:00.000Z`,
      },
    ])
    await market.recordCompositions([
      {
        fundInstrumentId: 'EQ0',
        asOf: sessionAt(-40),
        holdings: [{ entityId: 'issuer:A', weight: 1 }],
        source: 'canary',
        availableAt: `${sessionAt(-38)}T08:00:00.000Z`,
      },
    ])
    const [row] = await client.sql<{ now: Date }[]>`select clock_timestamp() as now`
    cutoff = new Date(row?.now ?? Date.now())
  })

  afterAll(async () => {
    await client?.close()
    if (admin) {
      await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
      await admin.close()
    }
  })

  it('stores late publications with their own clocks and leaves every output at the cutoff unchanged', async () => {
    const cleanStore = await load()
    const cleanQueries = historicalQueries(cleanStore, cutoff.toISOString())
    const cleanCycle = await forecastCycle(cutoff)
    expect(JSON.parse(cleanCycle).issued.length).toBeGreaterThan(0)

    const lastClose = (id: string, session: string) =>
      synthetic.bars.find(bar => bar.instrumentId === id && bar.session === session)?.close ?? 0
    const bar = (id: string, session: string, close: number, availableAt: string) => ({
      instrumentId: id,
      session,
      open: close,
      high: close,
      low: close,
      close,
      volume: 1,
      currency: 'EUR',
      priceBasis: 'raw' as const,
      source: 'canary',
      availableAt,
    })

    // revised macro: a later vintage of the last €STR fixing (every forecast's risk-free).
    // future analyst revision: a later vintage of an estimate the cutoff knew.
    await market.recordSeriesObservations([
      {
        seriesId: 'ecb:ESTR',
        period: sessionAt(0),
        value: 9.5,
        vintageQuality: 'true_vintage',
        source: 'canary',
        availableAt: after(1),
      },
      {
        seriesId: ANALYST_SERIES,
        period: sessionAt(-20),
        value: 3.9,
        vintageQuality: 'true_vintage',
        source: 'canary',
        availableAt: after(2),
      },
    ])
    // future corporate action and delisted asset knowledge, published after the cutoff
    // about ex-dates before it.
    await market.recordCorporateEvents([
      {
        kind: 'DIVIDEND',
        instrumentId: 'EQ1',
        exDate: sessionAt(-3),
        amount: 9,
        currency: 'EUR',
        source: 'canary',
        availableAt: after(2),
      },
      {
        kind: 'DELISTING',
        instrumentId: 'EQ3',
        exDate: sessionAt(-10),
        amount: 0,
        currency: 'EUR',
        source: 'canary',
        availableAt: after(3),
      },
    ])
    // A correction of a past close, and a session after the cutoff.
    await market.recordBars([
      { ...bar('EQ2', sessionAt(-4), lastClose('EQ2', sessionAt(-4)) * 0.6, after(2)) },
      bar('EQ0', new Date(cutoff.getTime() + 3 * DAY_MS).toISOString().slice(0, 10), 1, after(3)),
    ])
    // future ETF composition: dated before the cutoff, published after it.
    await market.recordCompositions([
      {
        fundInstrumentId: 'EQ0',
        asOf: sessionAt(-5),
        holdings: [{ entityId: 'issuer:B', weight: 1 }],
        source: 'canary',
        availableAt: after(1),
      },
    ])

    const injectedStore = await load()
    expect(historicalQueries(injectedStore, cutoff.toISOString())).toBe(cleanQueries)
    expect(await forecastCycle(cutoff)).toBe(cleanCycle)

    // The canary is not vacuous: once published, the same records do change the reads.
    const later = new Date(cutoff.getTime() + 30 * DAY_MS).toISOString()
    const laterRead = JSON.parse(historicalQueries(injectedStore, later)).research
    expect(laterRead.composition.holdings).toEqual([{ entityId: 'issuer:B', weight: 1 }])
    expect(laterRead.analyst).toEqual([3.9])
    expect(laterRead.estr.at(-1)).toBe(9.5)
    expect(laterRead.prices[3].delisting).toEqual({ exDate: sessionAt(-10), amount: 0 })
    expect(historicalQueries(cleanStore, later)).not.toBe(historicalQueries(injectedStore, later))
  })
})
