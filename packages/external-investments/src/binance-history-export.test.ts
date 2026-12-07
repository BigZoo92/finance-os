import { describe, expect, it } from 'bun:test'
import {
  type BinanceHistoryExportBundle,
  computeBinanceHistoryPacing,
  exportBinanceHistory,
  reconcileBinanceHistory,
  splitTimeRange,
} from './binance-history-export'
import {
  BINANCE_READONLY_ALLOWED_ENDPOINTS,
  createBinanceReadonlyClient,
} from './binance-readonly-client'
import type { ExternalInvestmentFetch } from './types'

const DAY_MS = 86_400_000
const NOW = Date.parse('2024-07-15T12:00:00.000Z')
const API_SECRET = 'export-test-secret'

type Handler = (params: URLSearchParams) => Response | Promise<Response>
type Call = { path: string; params: URLSearchParams }

const emptyFiatPage = () =>
  Response.json({ code: '000000', message: 'success', data: [], total: 0, success: true })

const DEFAULT_HANDLERS: Record<string, Handler> = {
  '/api/v3/account': () => Response.json({ accountType: 'SPOT', balances: [] }),
  '/api/v3/exchangeInfo': () =>
    Response.json({
      rateLimits: [
        { rateLimitType: 'REQUEST_WEIGHT', interval: 'MINUTE', intervalNum: 1, limit: 6000 },
      ],
      symbols: [],
    }),
  '/api/v3/myTrades': () => Response.json([]),
  '/sapi/v1/capital/deposit/hisrec': () => Response.json([]),
  '/sapi/v1/capital/withdraw/history': () => Response.json([]),
  '/sapi/v1/convert/tradeFlow': () => Response.json({ list: [], moreData: false }),
  '/sapi/v1/asset/dribblet': () => Response.json({ total: 0, userAssetDribblets: [] }),
  '/sapi/v1/asset/assetDividend': () => Response.json({ rows: [], total: 0 }),
  '/sapi/v1/fiat/orders': emptyFiatPage,
  '/sapi/v1/fiat/payments': emptyFiatPage,
}

const createBinanceMock = (handlers: Record<string, Handler> = {}) => {
  const calls: Call[] = []
  const routes = { ...DEFAULT_HANDLERS, ...handlers }
  const fetchImpl: ExternalInvestmentFetch = async (input, init) => {
    const url = new URL(String(input))
    // Read-only transport: every request is a signed or public GET on the allowlist.
    expect(init?.method).toBe('GET')
    expect(BINANCE_READONLY_ALLOWED_ENDPOINTS.has(url.pathname)).toBe(true)
    expect(String(input)).not.toContain(API_SECRET)
    calls.push({ path: url.pathname, params: url.searchParams })
    const handler = routes[url.pathname]
    if (!handler) throw new Error(`unexpected path ${url.pathname}`)
    return handler(url.searchParams)
  }
  return { fetchImpl, calls }
}

const createClient = (
  fetchImpl: ExternalInvestmentFetch,
  retry?: { maxAttempts: number; baseDelayMs: number; maxDelayMs: number; jitter: boolean }
) =>
  createBinanceReadonlyClient({
    apiKey: 'export-test-key',
    apiSecret: API_SECRET,
    recvWindowMs: 5000,
    timeoutMs: 1000,
    now: () => NOW,
    fetchImpl,
    ...(retry ? { retry } : {}),
  })

const FAST_RETRY = { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 1, jitter: false }
const instantSleep = async () => {}

const exchangeInfo = (
  symbols: Array<[symbol: string, base: string, quote: string, status?: string]>
) =>
  Response.json({
    rateLimits: [
      { rateLimitType: 'REQUEST_WEIGHT', interval: 'MINUTE', intervalNum: 1, limit: 6000 },
    ],
    symbols: symbols.map(([symbol, baseAsset, quoteAsset, status = 'TRADING']) => ({
      symbol,
      baseAsset,
      quoteAsset,
      status,
    })),
  })

const trade = (symbol: string, id: number, overrides: Record<string, unknown> = {}) => ({
  symbol,
  id,
  orderId: id * 10,
  price: '50000',
  qty: '0.001',
  quoteQty: '50',
  commission: '0.000001',
  commissionAsset: 'BTC',
  time: NOW - 30 * DAY_MS + id,
  isBuyer: true,
  isMaker: false,
  ...overrides,
})

const exportWith = (
  handlers: Record<string, Handler>,
  options: { since?: number; retry?: typeof FAST_RETRY; scanAllSymbols?: boolean } = {}
) => {
  const mock = createBinanceMock(handlers)
  const result = exportBinanceHistory({
    client: createClient(mock.fetchImpl, options.retry),
    since: options.since ?? NOW - 10 * DAY_MS,
    until: NOW,
    now: () => NOW,
    sleep: instantSleep,
    ...(options.scanAllSymbols ? { scanAllSymbols: true } : {}),
  })
  return { mock, result }
}

describe('splitTimeRange', () => {
  it('covers the range with contiguous inclusive windows strictly below the maximum', () => {
    const since = Date.parse('2024-01-01T00:00:00.000Z')
    const until = Date.parse('2024-07-15T12:00:00.000Z')
    const windows = splitTimeRange(since, until, 90 * DAY_MS)

    expect(windows).toHaveLength(3)
    expect(windows[0]?.startTime).toBe(since)
    expect(windows.at(-1)?.endTime).toBe(until)
    for (const [index, window] of windows.entries()) {
      expect(window.endTime - window.startTime).toBeLessThan(90 * DAY_MS)
      const next = windows[index + 1]
      if (next) expect(next.startTime).toBe(window.endTime + 1)
    }
  })
})

describe('exportBinanceHistory trades', () => {
  it('pages myTrades with fromId until a short page', async () => {
    const { mock, result } = exportWith({
      '/api/v3/account': () =>
        Response.json({ balances: [{ asset: 'BTC', free: '0.5', locked: '0' }] }),
      '/api/v3/exchangeInfo': () => exchangeInfo([['BTCEUR', 'BTC', 'EUR']]),
      '/api/v3/myTrades': params => {
        // Pages only exist at the expected fromIds, so broken pagination fails instead of looping.
        const pages: Record<string, [firstId: number, count: number]> = {
          '0': [1, 1000],
          '1001': [1001, 1000],
          '2001': [2001, 3],
        }
        const [firstId, count] = pages[params.get('fromId') ?? ''] ?? [0, 0]
        return Response.json(
          Array.from({ length: count }, (_, index) => trade('BTCEUR', firstId + index))
        )
      },
    })
    const bundle = await result

    const tradeCalls = mock.calls.filter(call => call.path === '/api/v3/myTrades')
    expect(tradeCalls.map(call => call.params.get('fromId'))).toEqual(['0', '1001', '2001'])
    expect(tradeCalls.every(call => call.params.get('limit') === '1000')).toBe(true)
    expect(tradeCalls.every(call => call.params.get('signature'))).toBe(true)
    expect(bundle.trades).toHaveLength(2003)
    expect(bundle.trades[0]?.id).toBe(1)
    expect(bundle.trades.at(-1)?.id).toBe(2003)
    expect(bundle.symbols.traded).toEqual([
      { symbol: 'BTCEUR', baseAsset: 'BTC', quoteAsset: 'EUR' },
    ])
    expect(bundle.sections.trades.status).toBe('complete')
    expect(bundle.complete).toBe(true)
  })

  it('discovers symbols over any quote asset, delisted pairs and assets reached through histories', async () => {
    const { mock, result } = exportWith({
      '/api/v3/account': () =>
        Response.json({ balances: [{ asset: 'ETH', free: '1', locked: '0.5' }] }),
      '/api/v3/exchangeInfo': () =>
        exchangeInfo([
          ['ETHBTC', 'ETH', 'BTC'],
          ['ETHEUR', 'ETH', 'EUR', 'BREAK'],
          ['BNBETH', 'BNB', 'ETH'],
          ['BTCEUR', 'BTC', 'EUR'],
          ['ADAUSDT', 'ADA', 'USDT'],
          ['XRPUSDT', 'XRP', 'USDT'],
        ]),
      '/api/v3/myTrades': params =>
        Response.json(
          params.get('symbol') === 'ETHBTC' ? [trade('ETHBTC', 7, { commissionAsset: 'BNB' })] : []
        ),
      '/sapi/v1/capital/deposit/hisrec': () =>
        Response.json([
          { id: 'dep-ada', coin: 'ADA', amount: '100', status: 1, insertTime: NOW - DAY_MS },
        ]),
    })
    const bundle = await result
    const scannedSymbols = [
      ...new Set(
        mock.calls
          .filter(call => call.path === '/api/v3/myTrades')
          .map(call => call.params.get('symbol'))
      ),
    ]

    // ETH from balances; BTC and BNB from the ETHBTC fills; ADA from deposits.
    expect(bundle.symbols.scanned).toEqual(['ADAUSDT', 'BNBETH', 'BTCEUR', 'ETHBTC', 'ETHEUR'])
    expect(scannedSymbols).not.toContain('XRPUSDT')
    expect(bundle.symbols.assets).toEqual(['ADA', 'BNB', 'BTC', 'ETH'])
    expect(bundle.symbols.mode).toBe('discovered')
    expect(bundle.trades).toHaveLength(1)
  })

  it('can scan every exchange symbol', async () => {
    const { result } = exportWith(
      {
        '/api/v3/exchangeInfo': () =>
          exchangeInfo([
            ['ETHBTC', 'ETH', 'BTC'],
            ['XRPUSDT', 'XRP', 'USDT', 'BREAK'],
          ]),
      },
      { scanAllSymbols: true }
    )
    const bundle = await result

    expect(bundle.symbols.mode).toBe('all_exchange_symbols')
    expect(bundle.symbols.scanned).toEqual(['ETHBTC', 'XRPUSDT'])
  })
})

describe('exportBinanceHistory windowed histories', () => {
  it('walks deposits and withdrawals in windows below 90 days and pages with offset', async () => {
    const since = Date.parse('2024-01-01T00:00:00.000Z')
    const { mock, result } = exportWith(
      {
        '/sapi/v1/capital/deposit/hisrec': params => {
          const first = Number(params.get('startTime')) === since
          const offset = Number(params.get('offset'))
          if (!first) return Response.json([])
          const count = offset === 0 ? 1000 : 2
          return Response.json(
            Array.from({ length: count }, (_, index) => ({
              id: `dep-${offset + index}`,
              coin: 'USDT',
              amount: '1',
              status: 1,
              insertTime: since + offset + index,
            }))
          )
        },
      },
      { since }
    )
    const bundle = await result

    const depositCalls = mock.calls.filter(call => call.path === '/sapi/v1/capital/deposit/hisrec')
    const windows = [
      ...new Set(
        depositCalls.map(call => `${call.params.get('startTime')}:${call.params.get('endTime')}`)
      ),
    ].map(key => key.split(':').map(Number) as [number, number])
    expect(windows).toHaveLength(3)
    expect(windows[0]?.[0]).toBe(since)
    expect(windows.at(-1)?.[1]).toBe(NOW)
    for (const [index, [start, end]] of windows.entries()) {
      expect(end - start).toBeLessThan(90 * DAY_MS)
      const next = windows[index + 1]
      if (next) expect(next[0]).toBe(end + 1)
    }
    expect(
      depositCalls
        .filter(call => Number(call.params.get('startTime')) === since)
        .map(call => call.params.get('offset'))
    ).toEqual(['0', '1000'])
    expect(bundle.deposits).toHaveLength(1002)

    const withdrawalWindows = mock.calls.filter(
      call => call.path === '/sapi/v1/capital/withdraw/history'
    )
    expect(withdrawalWindows).toHaveLength(3)

    const convertCalls = mock.calls.filter(call => call.path === '/sapi/v1/convert/tradeFlow')
    for (const call of convertCalls) {
      expect(
        Number(call.params.get('endTime')) - Number(call.params.get('startTime'))
      ).toBeLessThan(30 * DAY_MS)
    }
    const dividendCalls = mock.calls.filter(call => call.path === '/sapi/v1/asset/assetDividend')
    expect(dividendCalls).toHaveLength(2)
    const fiatTypes = mock.calls
      .filter(call => call.path === '/sapi/v1/fiat/orders')
      .map(call => call.params.get('transactionType'))
    expect(new Set(fiatTypes)).toEqual(new Set(['0', '1']))
    expect(bundle.complete).toBe(true)
  })

  it('halves a convert window that reports more data and keeps both halves', async () => {
    const since = NOW - 10 * DAY_MS
    const { mock, result } = exportWith({
      '/sapi/v1/convert/tradeFlow': params => {
        const start = Number(params.get('startTime'))
        const end = Number(params.get('endTime'))
        if (end - start + 1 > 6 * DAY_MS) {
          return Response.json({ list: [{ quoteId: 'truncated' }], moreData: true })
        }
        return Response.json({
          list: [
            {
              quoteId: `q-${start}`,
              orderStatus: 'SUCCESS',
              fromAsset: 'USDT',
              fromAmount: '10',
              toAsset: 'BNB',
              toAmount: '0.02',
              createTime: start,
            },
          ],
          moreData: false,
        })
      },
    })
    const bundle = await result
    const windows = mock.calls
      .filter(call => call.path === '/sapi/v1/convert/tradeFlow')
      .map(call => [Number(call.params.get('startTime')), Number(call.params.get('endTime'))])

    expect(windows).toHaveLength(3)
    expect(windows[0]).toEqual([since, NOW])
    expect(windows[1]?.[0]).toBe(since)
    expect(windows[2]?.[1]).toBe(NOW)
    expect(windows[2]?.[0]).toBe((windows[1]?.[1] ?? 0) + 1)
    expect(bundle.convertTrades.map(convert => convert.quoteId)).toEqual([
      `q-${since}`,
      `q-${windows[2]?.[0]}`,
    ])
  })
})

describe('exportBinanceHistory rate limits and failures', () => {
  it('retries a 429 through the provider operation policy and completes', async () => {
    let tradeCalls = 0
    const { result } = exportWith(
      {
        '/api/v3/account': () =>
          Response.json({ balances: [{ asset: 'BTC', free: '1', locked: '0' }] }),
        '/api/v3/exchangeInfo': () => exchangeInfo([['BTCEUR', 'BTC', 'EUR']]),
        '/api/v3/myTrades': () => {
          tradeCalls += 1
          return tradeCalls === 1
            ? new Response('{"code":-1003}', { status: 429 })
            : Response.json([])
        },
      },
      { retry: FAST_RETRY }
    )
    const bundle = await result

    expect(tradeCalls).toBe(2)
    expect(bundle.sections.trades.status).toBe('complete')
    expect(bundle.complete).toBe(true)
  })

  it('stops hitting an endpoint that stays rate limited, without stopping the other sections', async () => {
    let withdrawalCalls = 0
    const { result } = exportWith(
      {
        '/sapi/v1/capital/withdraw/history': () => {
          withdrawalCalls += 1
          return new Response('{"code":-1003}', { status: 429 })
        },
      },
      { retry: FAST_RETRY, since: NOW - 200 * DAY_MS }
    )
    const bundle = await result

    // One window, retried up to the policy's attempt budget, then the section halts.
    expect(withdrawalCalls).toBe(FAST_RETRY.maxAttempts)
    expect(bundle.sections.withdrawals.status).toBe('failed')
    expect(bundle.sections.withdrawals.failures[0]?.code).toBe('PROVIDER_RATE_LIMITED')
    expect(bundle.sections.withdrawals.notes.join(' ')).toContain('2 window(s) not fetched')
    expect(bundle.sections.deposits.status).toBe('complete')
    expect(bundle.stopReason).toBeNull()
    expect(bundle.complete).toBe(false)
  })

  it('stops the whole run on HTTP 418 without retrying', async () => {
    const { mock, result } = exportWith(
      {
        '/api/v3/account': () =>
          Response.json({
            balances: [
              { asset: 'BTC', free: '1', locked: '0' },
              { asset: 'ETH', free: '1', locked: '0' },
            ],
          }),
        '/api/v3/exchangeInfo': () =>
          exchangeInfo([
            ['BTCEUR', 'BTC', 'EUR'],
            ['ETHEUR', 'ETH', 'EUR'],
          ]),
        '/api/v3/myTrades': () => new Response('{"code":-1003}', { status: 418 }),
      },
      { retry: FAST_RETRY }
    )
    const bundle = await result

    expect(mock.calls.filter(call => call.path === '/api/v3/myTrades')).toHaveLength(1)
    expect(bundle.stopReason).toBe('PROVIDER_RATE_LIMITED (HTTP 418) during trades')
    expect(bundle.sections.trades.notes.join(' ')).toContain('symbol(s) not scanned')
    expect(bundle.complete).toBe(false)
  })

  it('stops before any history when the account call rejects the credentials', async () => {
    const { mock, result } = exportWith({
      '/api/v3/account': () => new Response('{"code":-2015}', { status: 401 }),
    })
    const bundle = await result

    expect(mock.calls.map(call => call.path)).toEqual(['/api/v3/account'])
    expect(bundle.stopReason).toBe('PROVIDER_CREDENTIALS_INVALID (HTTP 401) during account')
    expect(bundle.sections.deposits.status).toBe('not_run')
  })

  it('stops when the account call keeps failing for any reason, a skewed clock included', async () => {
    const { mock, result } = exportWith({
      '/api/v3/account': () => new Response('{"code":-1021}', { status: 400 }),
    })
    const bundle = await result

    expect(mock.calls).toHaveLength(1)
    expect(bundle.stopReason).toBe('PROVIDER_SCHEMA_CHANGED (HTTP 400) during account')
    expect(bundle.sections.account.status).toBe('failed')
  })

  it('records failures with redacted messages and keeps exporting the other windows', async () => {
    let calls = 0
    const { result } = exportWith(
      {
        '/sapi/v1/capital/deposit/hisrec': () => {
          calls += 1
          if (calls === 1) {
            throw new TypeError(
              'fetch failed for https://api.binance.com/sapi/v1/capital/deposit/hisrec?timestamp=1&signature=deadbeefcafe'
            )
          }
          return Response.json([])
        },
      },
      { since: NOW - 100 * DAY_MS }
    )
    const bundle = await result

    const failure = bundle.sections.deposits.failures[0]
    expect(failure?.message).toContain('signature=[REDACTED]')
    expect(JSON.stringify(bundle)).not.toContain('deadbeefcafe')
    expect(bundle.sections.deposits.status).toBe('partial')
    expect(calls).toBe(2)
  })

  it('cancels promptly through the abort signal', async () => {
    const controller = new AbortController()
    const mock = createBinanceMock({
      '/api/v3/account': () => {
        controller.abort()
        return Response.json({ balances: [] })
      },
    })
    const bundle = await exportBinanceHistory({
      client: createClient(mock.fetchImpl),
      since: NOW - DAY_MS,
      until: NOW,
      now: () => NOW,
      sleep: instantSleep,
      signal: controller.signal,
    })

    expect(bundle.stopReason).toBe('cancelled')
    expect(bundle.complete).toBe(false)
    expect(mock.calls).toHaveLength(1)
  })
})

describe('computeBinanceHistoryPacing', () => {
  it('spaces each endpoint from its documented weight with headroom', () => {
    const pacing = computeBinanceHistoryPacing(6000)

    expect(pacing['/api/v3/myTrades']).toBe(250)
    expect(pacing['/sapi/v1/capital/withdraw/history']).toBe(7500)
    expect(pacing['/sapi/v1/convert/tradeFlow']).toBe(1250)
    expect(pacing['/sapi/v1/fiat/orders']).toBe(18_750)
    expect(pacing['/sapi/v1/capital/deposit/hisrec']).toBe(100)
    expect(computeBinanceHistoryPacing(1200)['/api/v3/myTrades']).toBe(1250)
  })
})

const emptySection = {
  status: 'complete' as const,
  requests: 1,
  records: 0,
  failures: [],
  notes: [],
}

const bundleWith = (
  overrides: Partial<BinanceHistoryExportBundle>
): BinanceHistoryExportBundle => ({
  schemaVersion: 'finance-os.binance-history-export.v1',
  provider: 'binance',
  generatedAt: '2024-07-15T12:00:00.000Z',
  range: { since: '2017-07-01T00:00:00.000Z', until: '2024-07-15T12:00:00.000Z' },
  complete: true,
  stopReason: null,
  account: { snapshotAt: '2024-07-15T12:00:00.000Z', accountType: 'SPOT', balances: [] },
  symbols: { mode: 'discovered', exchangeSymbolCount: 1, assets: [], scanned: [], traded: [] },
  trades: [],
  deposits: [],
  withdrawals: [],
  convertTrades: [],
  dustLog: [],
  assetDividends: [],
  fiatDeposits: [],
  fiatWithdrawals: [],
  fiatBuys: [],
  fiatSells: [],
  sections: {
    account: emptySection,
    exchangeInfo: emptySection,
    trades: emptySection,
    deposits: emptySection,
    withdrawals: emptySection,
    convertTrades: emptySection,
    dustLog: emptySection,
    assetDividends: emptySection,
    fiatOrders: emptySection,
    fiatPayments: emptySection,
  },
  ...overrides,
})

describe('reconcileBinanceHistory', () => {
  const bundle = bundleWith({
    account: {
      snapshotAt: '2024-07-15T12:00:00.000Z',
      accountType: 'SPOT',
      balances: [
        { asset: 'EUR', free: '500', locked: '0' },
        { asset: 'BTC', free: '0.00999', locked: '0' },
        { asset: 'ETH', free: '0.9', locked: '0.095' },
        { asset: 'USDT', free: '999.5', locked: '0' },
        { asset: 'BNB', free: '0.004', locked: '0' },
        { asset: 'LDUSDT', free: '100', locked: '0' },
      ],
    },
    symbols: {
      mode: 'discovered',
      exchangeSymbolCount: 1,
      assets: ['BTC', 'EUR'],
      scanned: ['BTCEUR'],
      traded: [{ symbol: 'BTCEUR', baseAsset: 'BTC', quoteAsset: 'EUR' }],
    },
    trades: [
      trade('BTCEUR', 1, {
        qty: '0.01',
        quoteQty: '500',
        commission: '0.00001',
        commissionAsset: 'BTC',
      }),
    ],
    fiatDeposits: [
      { orderNo: 'f-1', fiatCurrency: 'EUR', amount: '1000', status: 'Successful', createTime: 1 },
      { orderNo: 'f-2', fiatCurrency: 'EUR', amount: '50', status: 'Failed', createTime: 2 },
    ],
    deposits: [
      { id: 'd-1', coin: 'ETH', amount: '2', status: 1, insertTime: 3 },
      { id: 'd-2', coin: 'DOGE', amount: '100', status: 0, insertTime: 4 },
    ],
    withdrawals: [
      {
        id: 'w-1',
        coin: 'ETH',
        amount: '0.5',
        transactionFee: '0.005',
        status: 6,
        applyTime: '2024-01-01 00:00:00',
      },
    ],
    convertTrades: [
      {
        quoteId: 'c-1',
        orderStatus: 'SUCCESS',
        fromAsset: 'ETH',
        fromAmount: '0.5',
        toAsset: 'USDT',
        toAmount: '1000',
        createTime: 5,
      },
    ],
    dustLog: [
      {
        transId: 9,
        operateTime: 6,
        userAssetDribbletDetails: [
          {
            fromAsset: 'USDT',
            amount: '0.5',
            transferedAmount: '0.001',
            serviceChargeAmount: '0.00002',
            targetAsset: 'BNB',
          },
        ],
      },
    ],
    assetDividends: [
      { id: 1, tranId: 2, asset: 'BNB', amount: '0.002', divTime: 7, enInfo: 'airdrop' },
    ],
  })

  it('recomputes balances from flows and lists only unexplained differences', () => {
    const report = reconcileBinanceHistory(bundle, { now: () => NOW })
    const byAsset = new Map(report.assets.map(row => [row.asset, row]))

    expect(byAsset.get('EUR')).toMatchObject({
      actual: '500',
      recomputed: '500',
      status: 'matched',
    })
    expect(byAsset.get('BTC')).toMatchObject({ recomputed: '0.00999', status: 'matched' })
    expect(byAsset.get('ETH')).toMatchObject({
      actual: '0.995',
      recomputed: '0.995',
      status: 'matched',
      components: {
        convertOut: '-0.5',
        deposits: '2',
        withdrawalFees: '-0.005',
        withdrawals: '-0.5',
      },
    })
    expect(byAsset.get('USDT')).toMatchObject({ recomputed: '999.5', status: 'matched' })
    expect(report.unexplained.map(row => [row.asset, row.difference])).toEqual([
      ['BNB', '0.001'],
      ['LDUSDT', '100'],
    ])
    expect(byAsset.get('LDUSDT')?.hints.join(' ')).toContain('Simple Earn')
    expect(report.unexplainedCount).toBe(2)
    expect(report.excluded).toEqual([
      { section: 'deposits', reason: 'status 0', count: 1 },
      { section: 'fiatDeposits', reason: 'status Failed', count: 1 },
    ])
    expect(report.warnings).toEqual([])
    expect(report.assumptions.length).toBeGreaterThan(0)
  })

  it('treats differences within the tolerance as matched and warns on an incomplete export', () => {
    const report = reconcileBinanceHistory(
      { ...bundle, complete: false },
      { tolerance: '0.01', now: () => NOW }
    )

    expect(report.unexplained.map(row => row.asset)).toEqual(['LDUSDT'])
    expect(report.warnings.join(' ')).toContain('incomplete')
  })
})
