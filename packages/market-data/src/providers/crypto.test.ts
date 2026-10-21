import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { createHttpClient, type FetchInit, type FetchLike } from '../http'
import {
  BINANCE_KLINES_PARAMS,
  binanceKlinesUrl,
  fetchBinanceDailyHistory,
  parseBinanceKlines,
} from './binance-public'
import { compareCloseSeries, krakenOhlcUrl, parseKrakenOhlc } from './kraken-public'

// Real Binance (data-api.binance.vision) and Kraken payloads recorded on 2026-10-21.
const fixture = (name: string) =>
  readFileSync(new URL(`../__fixtures__/${name}`, import.meta.url), 'utf8')
const RECORDED = '2026-10-21T20:14:00.000Z'

describe('Binance klines URL builder', () => {
  test('only builds unsigned data-api.binance.vision klines URLs', () => {
    const url = new URL(binanceKlinesUrl({ symbol: 'BTCEUR', startTime: 0, endTime: 86_400_000 }))
    expect(url.origin).toBe('https://data-api.binance.vision')
    expect(url.pathname).toBe('/api/v3/klines')
    for (const key of url.searchParams.keys()) {
      expect(BINANCE_KLINES_PARAMS as readonly string[]).toContain(key)
    }
    expect(url.searchParams.has('signature')).toBe(false)
    expect(url.searchParams.has('timestamp')).toBe(false)
    expect(url.searchParams.get('interval')).toBe('1d')
  })

  test('a symbol cannot smuggle a parameter, a path or a host', () => {
    for (const symbol of [
      'BTCEUR&signature=abc',
      'BTCEUR/../../sapi/v1/account',
      'api.binance.com',
      'btceur',
      '',
    ]) {
      expect(() => binanceKlinesUrl({ symbol, startTime: 0 })).toThrow('REFUSED')
    }
    expect(() => binanceKlinesUrl({ symbol: 'BTCEUR', startTime: -1 })).toThrow('REFUSED')
    expect(() => binanceKlinesUrl({ symbol: 'BTCEUR', startTime: 0, limit: 5000 })).toThrow(
      'REFUSED'
    )
  })

  test('the fetch layer sends no API key header and only klines URLs', async () => {
    const calls: { url: string; init: FetchInit }[] = []
    const body = fixture('binance-btceur-2026-03.json')
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, init })
      return new Response(body, { status: 200 })
    }
    const client = createHttpClient({
      fetch,
      sleep: async () => {},
      now: () => Date.parse(RECORDED),
    })
    const result = await fetchBinanceDailyHistory(client, {
      instrumentId: 'crypto:BTC',
      mapping: { symbol: 'BTCEUR' },
      nowMs: Date.parse(RECORDED),
    })
    // Fewer than 1000 klines: a single page.
    expect(calls).toHaveLength(1)
    expect(result.records).toHaveLength(5)
    for (const call of calls) {
      expect(new URL(call.url).origin).toBe('https://data-api.binance.vision')
      expect(new URL(call.url).pathname).toBe('/api/v3/klines')
      expect(Object.keys(call.init.headers).map(key => key.toLowerCase())).not.toContain(
        'x-mbx-apikey'
      )
    }
  })
})

describe('parseBinanceKlines', () => {
  test('daily UTC bars, available one minute after the kline close', () => {
    const bars = parseBinanceKlines(fixture('binance-btceur-2026-03.json'), {
      instrumentId: 'crypto:BTC',
      recordedAt: RECORDED,
    })
    expect(bars[0]).toEqual({
      instrumentId: 'crypto:BTC',
      session: '2026-03-27',
      open: 59658.47,
      high: 59928.71,
      low: 56945.04,
      close: 57681.32,
      volume: 511.66677,
      currency: 'EUR',
      priceBasis: 'raw',
      availableAt: '2026-03-28T00:01:00.000Z',
      recordedAt: RECORDED,
      source: 'binance_public',
      version: 1,
    })
  })

  test('the still-open kline is dropped', () => {
    const bars = parseBinanceKlines(fixture('binance-btceur-2026-03.json'), {
      instrumentId: 'crypto:BTC',
      recordedAt: '2026-03-30T12:00:00.000Z',
    })
    expect(bars.map(bar => bar.session)).toEqual(['2026-03-27', '2026-03-28', '2026-03-29'])
  })

  test('EURUSDC is inverted into USDC in EUR (high and low swap, quote volume)', () => {
    const [bar] = parseBinanceKlines(fixture('binance-eurusdc-2026-03.json'), {
      instrumentId: 'crypto:USDC',
      invert: true,
      recordedAt: RECORDED,
    })
    expect(bar?.close).toBeCloseTo(1 / 1.1507, 12)
    expect(bar?.high).toBeCloseTo(1 / 1.15, 12)
    expect(bar?.low).toBeCloseTo(1 / 1.1545, 12)
    expect(bar?.volume).toBeCloseTo(26681811.03255, 5)
  })
})

describe('Kraken OHLC', () => {
  test('drops the uncommitted frame after `last`', () => {
    const bars = parseKrakenOhlc(fixture('kraken-xbteur-recent.json'), {
      instrumentId: 'crypto:BTC',
      recordedAt: RECORDED,
    })
    expect(bars.map(bar => bar.session)).toEqual([
      '2026-10-17',
      '2026-10-18',
      '2026-10-19',
      '2026-10-20',
    ])
    expect(bars.at(-1)).toMatchObject({
      close: 73884.2,
      availableAt: '2026-10-21T00:01:00.000Z',
      source: 'kraken_public',
    })
  })

  test('unknown pair is NOT_FOUND', () => {
    expect(() =>
      parseKrakenOhlc(fixture('kraken-unknown-pair.json'), {
        instrumentId: 'x',
        recordedAt: RECORDED,
      })
    ).toThrow('NOT_FOUND')
    expect(() => krakenOhlcUrl('XBT/EUR&x=1')).toThrow('REFUSED')
  })
})

describe('compareCloseSeries', () => {
  const reference = parseKrakenOhlc(fixture('kraken-xbteur-recent.json'), {
    instrumentId: 'crypto:BTC',
    recordedAt: RECORDED,
  })

  test('identical series: no deviation', () => {
    const report = compareCloseSeries(reference, reference)
    expect(report).toMatchObject({ compared: 4, maxRelativeDeviation: 0, deviations: [] })
  })

  test('reports deviations above the threshold and gaps within the overlap', () => {
    const primary = reference
      .filter(bar => bar.session !== '2026-10-18')
      .map(bar =>
        bar.session === '2026-10-19'
          ? { ...bar, close: bar.close * 1.03 }
          : { ...bar, close: bar.close * 1.001 }
      )
    const report = compareCloseSeries(primary, reference, { threshold: 0.01 })
    expect(report.compared).toBe(3)
    expect(report.missingInPrimary).toEqual(['2026-10-18'])
    expect(report.deviations.map(row => row.session)).toEqual(['2026-10-19'])
    expect(report.maxRelativeDeviation).toBeCloseTo(0.03, 10)
  })

  test('sessions outside the common window are not gaps', () => {
    const report = compareCloseSeries(reference.slice(0, 2), reference)
    expect(report.compared).toBe(2)
    expect(report.missingInPrimary).toEqual([])
  })
})
