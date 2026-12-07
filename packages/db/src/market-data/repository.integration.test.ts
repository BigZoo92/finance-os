/**
 * Market data plane against a real PostgreSQL. Runs only when
 * TEST_DATABASE_URL points at a disposable database; skipped otherwise. Facts
 * are append-only, so every run uses unique identifiers.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { runMigrations } from '../migrate'
import {
  createMarketDataRepository,
  type MarketBarInput,
  type MarketDataRepository,
} from './repository'

const databaseUrl = process.env.TEST_DATABASE_URL
const run = `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`

describe.skipIf(!databaseUrl)('market data repository against PostgreSQL', () => {
  let client: ReturnType<typeof createDbClient>
  let market: MarketDataRepository
  const fund = `test:${run}:world`
  const series = `TEST_${run}_CPI`

  const bar = (
    session: string,
    close: number,
    extra: Partial<MarketBarInput> = {}
  ): MarketBarInput => ({
    instrumentId: fund,
    session,
    open: close,
    high: close,
    low: close,
    close,
    volume: 10,
    currency: 'eur',
    priceBasis: 'split_adjusted',
    source: 'yahoo_chart',
    availableAt: `${session}T15:50:00.000Z`,
    ...extra,
  })

  beforeAll(async () => {
    if (!databaseUrl) return
    await runMigrations({ databaseUrl })
    client = createDbClient(databaseUrl)
    market = createMarketDataRepository(client.db)
    await market.upsertInstruments([
      {
        id: fund,
        name: 'World ETF',
        marketKind: 'etf',
        ledgerKind: 'etf',
        assetClass: 'equity',
        currency: 'EUR',
        isin: null,
        calendar: 'XPAR',
        distribution: 'accumulating',
        isBroadIndex: true,
        peaEligible: true,
        tradable: true,
        listedFrom: '2010-01-04',
        providerSymbols: { yahoo_chart: 'CW8.PA' },
      },
    ])
    await market.upsertSeries([
      {
        id: series,
        name: 'Test CPI',
        unit: 'percent',
        frequency: 'monthly',
        source: 'test',
        sourceRef: 'CPI',
        publicationRule: { lagDays: 15 },
      },
    ])
  })

  afterAll(async () => {
    await client?.close()
  })

  it('records bars idempotently and versions a changed re-delivery', async () => {
    const first = await market.recordBars([bar('2024-01-02', 100), bar('2024-01-03', 101)])
    expect(first).toEqual({ received: 2, inserted: 2 })
    const again = await market.recordBars([bar('2024-01-02', 100), bar('2024-01-03', 101)])
    expect(again.inserted).toBe(0)
    const corrected = await market.recordBars([
      bar('2024-01-03', 101.5, { availableAt: '2024-01-10T08:00:00.000Z' }),
    ])
    expect(corrected.inserted).toBe(1)

    const store = await market.loadMarketStore({ instrumentIds: [fund] })
    const versions = store.bars
      .filter(row => row.session === '2024-01-03')
      .map(row => [row.version, row.close])
    expect(versions).toEqual([
      [1, 101],
      [2, 101.5],
    ])
    expect(store.instruments[0]).toMatchObject({
      id: fund,
      calendar: 'XPAR',
      distribution: 'accumulating',
    })
  })

  it('keeps every vintage of a revised observation', async () => {
    await market.recordSeriesObservations([
      {
        seriesId: series,
        period: '2024-01-01',
        value: 2.9,
        vintageQuality: 'true_vintage',
        source: 'test',
        availableAt: '2024-02-15T10:00:00.000Z',
      },
    ])
    const revised = await market.recordSeriesObservations([
      {
        seriesId: series,
        period: '2024-01-01',
        value: 2.9,
        vintageQuality: 'true_vintage',
        source: 'test',
        availableAt: '2024-03-15T10:00:00.000Z',
      },
      {
        seriesId: series,
        period: '2024-01-01',
        value: 3.1,
        vintageQuality: 'true_vintage',
        source: 'test',
        availableAt: '2024-03-15T10:00:00.000Z',
      },
    ])
    expect(revised.inserted).toBe(1)
    const store = await market.loadMarketStore({ instrumentIds: [], seriesIds: [series] })
    expect(store.series.map(row => [row.value, row.availableAt])).toEqual([
      [2.9, '2024-02-15T10:00:00.000Z'],
      [3.1, '2024-03-15T10:00:00.000Z'],
    ])
  })

  it('stores corporate events and FX, and replays only what was recorded', async () => {
    await market.recordCorporateEvents([
      {
        kind: 'DIVIDEND',
        instrumentId: fund,
        exDate: '2024-01-03',
        amount: 0.5,
        currency: 'EUR',
        source: 'yahoo_chart',
        availableAt: '2024-01-02T23:00:00.000Z',
      },
      {
        kind: 'SPLIT',
        instrumentId: fund,
        exDate: '2024-06-03',
        ratio: 10,
        source: 'yahoo_chart',
        availableAt: '2024-06-02T22:00:00.000Z',
      },
    ])
    const fx = await market.recordFx([
      {
        base: 'EUR',
        quote: `X${run.slice(-2).toUpperCase()}`,
        date: '2024-01-03',
        rate: 1.09,
        source: 'ecb',
        availableAt: '2024-01-03T15:00:00.000Z',
      },
    ])
    expect(fx.inserted).toBe(1)
    const store = await market.loadMarketStore({
      instrumentIds: [fund],
      fxPairs: [{ base: 'EUR', quote: `X${run.slice(-2).toUpperCase()}` }],
    })
    expect(store.events.map(event => event.kind).sort()).toEqual(['DIVIDEND', 'SPLIT'])
    expect(store.fx).toHaveLength(1)

    const before = await market.loadMarketStore({
      instrumentIds: [fund],
      recordedUpTo: new Date('2000-01-01'),
    })
    expect(before.bars).toEqual([])
    expect(before.events).toEqual([])
  })

  it('refuses to edit or delete a market fact', async () => {
    // postgres.js queries are lazy thenables: await them explicitly.
    const failures: string[] = []
    for (const statement of [
      client.sql`update market_bar_daily set close = 1 where instrument_id = ${fund}`,
      client.sql`delete from market_series_observation where series_id = ${series}`,
      client.sql`truncate market_fund_composition`,
    ]) {
      try {
        await statement
        failures.push('succeeded')
      } catch (error) {
        failures.push((error as { code?: string }).code ?? 'unknown')
      }
    }
    expect(failures).toEqual(['23001', '23001', '23001'])
  })
})
