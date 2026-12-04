import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { describeMarketDataError } from '../errors'
import { createHttpClient, type FetchInit, type FetchLike } from '../http'
import {
  assertEodhdApiKey,
  dividendAvailableAt,
  eodhdUrl,
  fetchEodhdDailyHistory,
  parseEodhdDividends,
  parseEodhdEod,
  parseEodhdSplits,
} from './eodhd'

// Real EODHD payloads recorded on 2026-10-21 with EODHD's documented public
// evaluation token ("demo", AAPL.US and a few other US tickers only).
const fixture = (name: string) =>
  readFileSync(new URL(`../__fixtures__/${name}`, import.meta.url), 'utf8')
const RECORDED = '2026-10-21T20:14:00.000Z'
const context = {
  instrumentId: 'test:AAPL',
  calendar: 'XNAS' as const,
  currency: 'USD',
  recordedAt: RECORDED,
}

describe('parseEodhdEod', () => {
  const bars = parseEodhdEod(fixture('eodhd-aapl-eod-2020-split.json'), context)

  test('raw closes, never adjusted_close; public at 16:00 New York + 20 min', () => {
    expect(bars.map(bar => bar.session)).toEqual([
      '2020-08-26',
      '2020-08-27',
      '2020-08-28',
      '2020-08-31',
      '2020-09-01',
      '2020-09-02',
    ])
    expect(bars[2]).toEqual({
      instrumentId: 'test:AAPL',
      session: '2020-08-28',
      open: 504.05,
      high: 505.77,
      low: 498.31,
      close: 499.23,
      volume: 187630000,
      currency: 'USD',
      priceBasis: 'raw',
      availableAt: '2020-08-28T20:20:00.000Z',
      recordedAt: RECORDED,
      source: 'eodhd',
      version: 1,
    })
    // The 4:1 split shows in raw closes (adjusted_close would have hidden it).
    expect(bars[3]?.close).toBe(129.04)
  })

  test('a session not yet closed at fetch time is dropped', () => {
    const early = parseEodhdEod(fixture('eodhd-aapl-eod-2020-split.json'), {
      ...context,
      recordedAt: '2020-09-02T20:00:00.000Z',
    })
    expect(early.at(-1)?.session).toBe('2020-09-01')
  })

  test('non-array payloads (error objects) are INVALID_PAYLOAD', () => {
    expect(() => parseEodhdEod('{"error":"x"}', context)).toThrow('INVALID_PAYLOAD')
    expect(() => parseEodhdEod('Forbidden', context)).toThrow('INVALID_PAYLOAD')
  })
})

describe('parseEodhdDividends', () => {
  const { events, rejected } = parseEodhdDividends(fixture('eodhd-aapl-div-2020.json'), context)

  test('unadjusted amounts match raw closes; public the day after declaration', () => {
    expect(rejected).toEqual([])
    expect(
      events.map(event => [
        event.exDate,
        event.kind === 'DIVIDEND' ? event.amount : null,
        event.availableAt,
      ])
    ).toEqual([
      ['2020-02-07', 0.77, '2020-01-29T05:00:00.000Z'],
      ['2020-05-08', 0.82, '2020-05-01T04:00:00.000Z'],
      ['2020-08-07', 0.82, '2020-07-31T04:00:00.000Z'],
      ['2020-11-06', 0.205, '2020-10-30T04:00:00.000Z'],
    ])
    expect(events[0]?.source).toBe('eodhd')
  })

  test('a dividend in another currency than the listing is rejected, not converted', () => {
    const result = parseEodhdDividends(fixture('eodhd-aapl-div-2020.json'), {
      ...context,
      currency: 'EUR',
    })
    expect(result.events).toEqual([])
    expect(result.rejected).toHaveLength(4)
    expect(result.rejected[0]).toEqual({ exDate: '2020-02-07', reason: 'currency_mismatch' })
  })

  test('without a usable declaration date: 00:00 on the ex-date', () => {
    expect(dividendAvailableAt('XAMS', '2026-03-19', null)).toBe('2026-03-18T23:00:00.000Z')
    expect(dividendAvailableAt('XAMS', '2026-03-19', '2026-03-25')).toBe('2026-03-18T23:00:00.000Z')
    // Declared the day before the ex-date: still capped at the ex-date.
    expect(dividendAvailableAt('XPAR', '2026-03-19', '2026-03-18')).toBe('2026-03-18T23:00:00.000Z')
  })
})

describe('parseEodhdSplits', () => {
  test('ratio = new / old shares, at 00:00 New York on the ex-date', () => {
    const events = parseEodhdSplits(fixture('eodhd-aapl-splits.json'), context)
    expect(
      events.map(event => [
        event.exDate,
        event.kind === 'SPLIT' ? event.ratio : null,
        event.availableAt,
      ])
    ).toEqual([
      ['2014-06-09', 7, '2014-06-09T04:00:00.000Z'],
      ['2020-08-31', 4, '2020-08-31T04:00:00.000Z'],
    ])
  })

  test('a malformed ratio is INVALID_PAYLOAD', () => {
    expect(() => parseEodhdSplits('[{"date":"2020-08-31","split":"4:1"}]', context)).toThrow(
      'INVALID_PAYLOAD'
    )
  })
})

describe('key handling', () => {
  test('no key: refused before any request', async () => {
    let calls = 0
    const fetch: FetchLike = async () => {
      calls += 1
      return new Response('[]', { status: 200 })
    }
    const client = createHttpClient({ fetch, sleep: async () => {} })
    for (const apiKey of [undefined, null, '', '  ']) {
      const error = await fetchEodhdDailyHistory(client, {
        ...context,
        symbol: 'AAPL.US',
        apiKey,
      }).catch(caught => caught)
      expect(error.code).toBe('CONFIGURATION_MISSING')
    }
    expect(calls).toBe(0)
  })

  test('the key travels only in the URL and never reaches errors or labels', async () => {
    const key = 'k3y-SECRET.value'
    const calls: { url: string; init: FetchInit }[] = []
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, init })
      return new Response('Unauthenticated', { status: 401 })
    }
    const client = createHttpClient({ fetch, sleep: async () => {} })
    const error = await fetchEodhdDailyHistory(client, {
      ...context,
      symbol: 'AAPL.US',
      apiKey: key,
    }).catch(caught => caught)
    expect(calls).toHaveLength(1)
    expect(new URL(calls[0]?.url ?? '').searchParams.get('api_token')).toBe(key)
    expect(error.code).toBe('HTTP_ERROR')
    expect(error.label).toBe('eod AAPL.US')
    expect(describeMarketDataError(error)).not.toContain('SECRET')
    expect(describeMarketDataError(error)).not.toContain('eodhd.com')
  })

  test('a full fetch: three calls, events merged and sorted, payload labels key-free', async () => {
    const bodies: Record<string, string> = {
      eod: fixture('eodhd-aapl-eod-2020-split.json'),
      div: fixture('eodhd-aapl-div-2020.json'),
      splits: fixture('eodhd-aapl-splits.json'),
    }
    const fetch: FetchLike = async url => {
      const endpoint = new URL(url).pathname.split('/')[2] ?? ''
      return new Response(bodies[endpoint] ?? '[]', { status: 200 })
    }
    const client = createHttpClient({
      fetch,
      sleep: async () => {},
      now: () => Date.parse(RECORDED),
    })
    const history = await fetchEodhdDailyHistory(client, {
      ...context,
      symbol: 'AAPL.US',
      apiKey: 'demo',
    })
    expect(history.records).toHaveLength(6)
    expect(history.events.map(event => `${event.kind}:${event.exDate}`)).toEqual([
      'SPLIT:2014-06-09',
      'DIVIDEND:2020-02-07',
      'DIVIDEND:2020-05-08',
      'DIVIDEND:2020-08-07',
      'SPLIT:2020-08-31',
      'DIVIDEND:2020-11-06',
    ])
    expect(history.payloads.map(payload => payload.label)).toEqual([
      'eod AAPL.US',
      'div AAPL.US',
      'splits AAPL.US',
    ])
  })

  test('bars only: one call, no events', async () => {
    const endpoints: string[] = []
    const fetch: FetchLike = async url => {
      endpoints.push(new URL(url).pathname.split('/')[2] ?? '')
      return new Response(fixture('eodhd-aapl-eod-2020-split.json'), { status: 200 })
    }
    const client = createHttpClient({ fetch, sleep: async () => {} })
    const history = await fetchEodhdDailyHistory(client, {
      ...context,
      symbol: 'AAPL.US',
      apiKey: 'demo',
      events: false,
    })
    expect(endpoints).toEqual(['eod'])
    expect(history.records).toHaveLength(6)
    expect(history.events).toEqual([])
    expect(history.payloads).toHaveLength(1)
  })

  test('URL builder validates symbol, dates and key', () => {
    const url = new URL(eodhdUrl('eod', 'CW8.PA', 'abc123', { from: '2020-01-01' }))
    expect(url.origin + url.pathname).toBe('https://eodhd.com/api/eod/CW8.PA')
    expect(url.searchParams.get('fmt')).toBe('json')
    expect(url.searchParams.get('period')).toBe('d')
    expect(() => eodhdUrl('eod', '../user', 'abc')).toThrow('REFUSED')
    expect(() => eodhdUrl('eod', 'CW8.PA', 'abc', { from: '01/02/2020' })).toThrow('REFUSED')
    expect(() => assertEodhdApiKey('abc&x=1')).toThrow('REFUSED')
  })
})
