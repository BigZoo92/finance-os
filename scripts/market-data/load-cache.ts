#!/usr/bin/env bun
/**
 * Loads a market-data cache written by `fetch-history.ts` (or owner CSV
 * imports, `manual-*.jsonl`) into the PostgreSQL market data plane. Every
 * write is idempotent: reloading the same cache inserts nothing, a changed
 * bar becomes the next version, a revised observation a new vintage. The
 * cross-check bars (Kraken vs Binance) are diagnostics and are not loaded.
 *
 * Usage: DATABASE_URL=… bun scripts/market-data/load-cache.ts [cache-dir]
 */
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDbClient } from '../../packages/db/src/client'
import { createMarketDataRepository } from '../../packages/db/src/market-data/repository'
import type {
  CorporateEvent,
  DailyBar,
  FxObservation,
  MarketInstrument,
  SeriesObservation,
} from '../../packages/finance-engine/src/market/types'
import { ECB_SERIES } from '../../packages/market-data/src/providers/ecb'
import { RESEARCH_UNIVERSE } from '../../packages/market-data/src/universe'

const readJsonl = async <T>(path: string): Promise<T[]> => {
  try {
    const text = await readFile(path, 'utf8')
    return text
      .split('\n')
      .filter(line => line.trim().length > 0)
      .map(line => JSON.parse(line) as T)
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return []
    throw error
  }
}

const ledgerKindOf = (instrument: MarketInstrument) => {
  if (instrument.assetClass === 'stablecoin') return 'stablecoin' as const
  if (instrument.kind === 'crypto') return 'crypto' as const
  if (instrument.kind === 'etf') return 'etf' as const
  if (instrument.kind === 'fund') return 'fund' as const
  if (instrument.kind === 'equity') return 'equity' as const
  return 'other' as const
}

const main = async () => {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    console.error('DATABASE_URL is required')
    process.exit(2)
  }
  const directory = resolve(process.argv[2] ?? 'data/market-cache')
  const client = createDbClient(databaseUrl)
  const market = createMarketDataRepository(client.db)
  try {
    const instruments = await readJsonl<MarketInstrument>(join(directory, 'instruments.jsonl'))
    const symbols = new Map(RESEARCH_UNIVERSE.map(entry => [entry.id, entry]))
    await market.upsertInstruments(
      instruments.map(instrument => {
        const entry = symbols.get(instrument.id)
        const providerSymbols: Record<string, string> = {}
        for (const [provider, symbol] of Object.entries(entry?.providers ?? {})) {
          if (typeof symbol === 'string') providerSymbols[provider] = symbol
          else if (symbol && typeof symbol === 'object' && 'symbol' in symbol) {
            providerSymbols[provider] = String((symbol as { symbol: unknown }).symbol)
          }
        }
        return {
          id: instrument.id,
          name: instrument.name,
          marketKind: instrument.kind,
          ledgerKind: ledgerKindOf(instrument),
          assetClass: instrument.assetClass,
          currency: instrument.currency,
          isin: instrument.id.startsWith('isin:') ? instrument.id.slice(5) : null,
          calendar: instrument.calendar,
          distribution: instrument.distribution,
          isBroadIndex: instrument.isBroadIndex,
          peaEligible: instrument.peaEligible,
          tradable: instrument.tradable,
          listedFrom: instrument.listedFrom,
          providerSymbols,
        }
      })
    )
    await market.upsertSeries(
      ECB_SERIES.map(series => ({
        id: series.seriesId,
        name: series.description,
        unit: series.unit,
        frequency:
          series.seriesId === 'ecb:HICP_EA_ANR' ? ('monthly' as const) : ('daily' as const),
        source: 'ecb',
        sourceRef: `${series.flow}/${series.key}`,
        publicationRule: series.publication as unknown as Record<string, unknown>,
      }))
    )
    const known = new Set(instruments.map(instrument => instrument.id))
    const currencyOf = new Map(instruments.map(instrument => [instrument.id, instrument.currency]))
    const bars = [
      ...(await readJsonl<DailyBar>(join(directory, 'bars.jsonl'))),
      ...(await readJsonl<DailyBar>(join(directory, 'manual-bars.jsonl'))),
    ].filter(bar => known.has(bar.instrumentId))
    const events = [
      ...(await readJsonl<CorporateEvent>(join(directory, 'events.jsonl'))),
      ...(await readJsonl<CorporateEvent>(join(directory, 'manual-events.jsonl'))),
    ].filter(event => known.has(event.instrumentId))
    const fx = await readJsonl<FxObservation>(join(directory, 'fx.jsonl'))
    const series = await readJsonl<SeriesObservation>(join(directory, 'series.jsonl'))

    const barResult = await market.recordBars(
      bars.map(({ recordedAt: _recorded, version: _version, ...bar }) => bar)
    )
    const eventResult = await market.recordCorporateEvents(
      events.map(event =>
        event.kind === 'SPLIT'
          ? {
              kind: 'SPLIT' as const,
              instrumentId: event.instrumentId,
              exDate: event.exDate,
              ratio: event.ratio,
              source: event.source,
              availableAt: event.availableAt,
            }
          : event.kind === 'DIVIDEND'
            ? {
                kind: 'DIVIDEND' as const,
                instrumentId: event.instrumentId,
                exDate: event.exDate,
                amount: event.amount,
                currency: currencyOf.get(event.instrumentId) ?? 'EUR',
                source: event.source,
                availableAt: event.availableAt,
              }
            : {
                kind: 'DELISTING' as const,
                instrumentId: event.instrumentId,
                exDate: event.exDate,
                amount: event.amount,
                currency: currencyOf.get(event.instrumentId) ?? null,
                source: event.source,
                availableAt: event.availableAt,
              }
      )
    )
    const fxResult = await market.recordFx(fx.map(({ recordedAt: _recorded, ...row }) => row))
    const seriesResult = await market.recordSeriesObservations(
      series.map(({ recordedAt: _recorded, ...row }) => row)
    )
    console.log(
      JSON.stringify(
        {
          directory,
          instruments: instruments.length,
          bars: barResult,
          events: eventResult,
          fx: fxResult,
          series: seriesResult,
        },
        null,
        2
      )
    )
  } finally {
    await client.close()
  }
}

await main()
