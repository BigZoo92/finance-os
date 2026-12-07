import { describe, expect, it } from 'bun:test'
import {
  assertBinanceReadonlyEndpoint,
  BINANCE_READONLY_ALLOWED_ENDPOINTS,
  createBinanceReadonlyClient,
} from './binance-readonly-client'
import type { ExternalInvestmentFetch } from './types'

/** Execution, conversion, transfer, withdrawal, lending and earn paths: never reachable. */
const MUTATION_PATHS = [
  '/api/v3/order',
  '/api/v3/order/test',
  '/api/v3/order/oco',
  '/api/v3/order/cancelReplace',
  '/api/v3/orderList/oco',
  '/api/v3/orderList/oto',
  '/api/v3/orderList/otoco',
  '/api/v3/openOrders',
  '/api/v3/openOrderList',
  '/api/v3/sor/order',
  '/api/v3/sor/order/test',
  '/api/v3/userDataStream',
  '/sapi/v1/capital/withdraw/apply',
  '/sapi/v1/capital/deposit/credit-apply',
  '/sapi/v1/asset/transfer',
  '/sapi/v1/asset/dust',
  '/sapi/v1/asset/dust-btc',
  '/sapi/v1/asset/convert-transfer',
  '/sapi/v1/convert/getQuote',
  '/sapi/v1/convert/acceptQuote',
  '/sapi/v1/convert/limit/placeOrder',
  '/sapi/v1/convert/limit/cancelOrder',
  '/sapi/v1/margin/order',
  '/sapi/v1/margin/loan',
  '/sapi/v1/margin/transfer',
  '/sapi/v1/futures/transfer',
  '/fapi/v1/order',
  '/dapi/v1/order',
  '/sapi/v1/staking/purchase',
  '/sapi/v1/eth-staking/eth/stake',
  '/sapi/v1/simple-earn/flexible/subscribe',
  '/sapi/v1/simple-earn/flexible/redeem',
  '/sapi/v1/lending/daily/purchase',
  '/sapi/v1/loan/borrow',
  '/sapi/v1/bswap/liquidityAdd',
  '/sapi/v1/sub-account/universalTransfer',
  '/sapi/v1/sub-account/transfer/subToMaster',
  '/sapi/v1/giftcard/createCode',
]

describe('Binance read-only allowlist', () => {
  it('accepts every allowlisted path for GET only', () => {
    for (const path of BINANCE_READONLY_ALLOWED_ENDPOINTS) {
      expect(() => assertBinanceReadonlyEndpoint({ method: 'GET', path })).not.toThrow()
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        expect(() => assertBinanceReadonlyEndpoint({ method, path })).toThrow(/non-read-only/)
      }
    }
  })

  it('rejects every mutation path whatever the method', () => {
    for (const path of MUTATION_PATHS) {
      expect(BINANCE_READONLY_ALLOWED_ENDPOINTS.has(path)).toBe(false)
      expect(() => assertBinanceReadonlyEndpoint({ method: 'GET', path })).toThrow(
        /non-allowlisted/
      )
      expect(() => assertBinanceReadonlyEndpoint({ method: 'POST', path })).toThrow(/non-read-only/)
    }
  })

  it('keeps the convert keyword guard for everything but the exact trade history path', () => {
    expect(() =>
      assertBinanceReadonlyEndpoint({ method: 'GET', path: '/sapi/v1/convert/tradeFlow' })
    ).not.toThrow()
    for (const path of [
      '/sapi/v1/convert/tradeFlow/',
      '/sapi/v1/convert/tradeflow',
      '/SAPI/V1/CONVERT/TRADEFLOW',
      '/sapi/v1/convert/tradeFlow/../acceptQuote',
    ]) {
      expect(() => assertBinanceReadonlyEndpoint({ method: 'GET', path })).toThrow(
        /non-allowlisted/
      )
    }
  })

  it('reaches the history endpoints with signed GET requests that never carry the secret', async () => {
    const requests: Array<{ method: string | undefined; url: URL; apiKey: string | null }> = []
    const fetchImpl: ExternalInvestmentFetch = async (input, init) => {
      requests.push({
        method: init?.method,
        url: new URL(String(input)),
        apiKey: new Headers(init?.headers).get('X-MBX-APIKEY'),
      })
      return Response.json({})
    }
    const client = createBinanceReadonlyClient({
      apiKey: 'history-key',
      apiSecret: 'history-secret',
      recvWindowMs: 5000,
      timeoutMs: 1000,
      now: () => 1_700_000_000_000,
      fetchImpl,
    })

    await client.getTrades({ symbol: 'BTCEUR', fromId: 42, limit: 1000 })
    await client.getDeposits({ startTime: 1, endTime: 2, offset: 1000, limit: 1000 })
    await client.getWithdrawals({ startTime: 1, endTime: 2, offset: 0, limit: 1000 })
    await client.getConvertTradeFlow({ startTime: 1, endTime: 2, limit: 1000 })
    await client.getDustLog({ startTime: 1, endTime: 2 })
    await client.getAssetDividends({ startTime: 1, endTime: 2, limit: 500 })
    await client.getFiatOrders({ transactionType: 0, beginTime: 1, endTime: 2, page: 1, rows: 500 })
    await client.getFiatPayments({
      transactionType: 1,
      beginTime: 1,
      endTime: 2,
      page: 2,
      rows: 500,
    })

    expect(requests.map(request => request.url.pathname)).toEqual([
      '/api/v3/myTrades',
      '/sapi/v1/capital/deposit/hisrec',
      '/sapi/v1/capital/withdraw/history',
      '/sapi/v1/convert/tradeFlow',
      '/sapi/v1/asset/dribblet',
      '/sapi/v1/asset/assetDividend',
      '/sapi/v1/fiat/orders',
      '/sapi/v1/fiat/payments',
    ])
    for (const request of requests) {
      expect(request.method).toBe('GET')
      expect(request.apiKey).toBe('history-key')
      expect(request.url.searchParams.get('signature')).toMatch(/^[0-9a-f]{64}$/)
      expect(request.url.toString()).not.toContain('history-secret')
    }
    expect(requests[0]?.url.searchParams.get('fromId')).toBe('42')
    expect(requests[1]?.url.searchParams.get('offset')).toBe('1000')
    expect(requests[7]?.url.searchParams.get('transactionType')).toBe('1')
  })

  it('reports HTTP 418 as a non-retryable rate limit and 429 as retryable', async () => {
    const statuses = [418, 429]
    const client = createBinanceReadonlyClient({
      apiKey: 'key',
      apiSecret: 'secret',
      recvWindowMs: 5000,
      timeoutMs: 1000,
      fetchImpl: async () => new Response('{}', { status: statuses.shift() ?? 500 }),
    })

    const banned = await client.getAccountInfo().catch((error: unknown) => error)
    const limited = await client.getAccountInfo().catch((error: unknown) => error)

    expect(banned).toMatchObject({
      code: 'PROVIDER_RATE_LIMITED',
      retryable: false,
      statusCode: 418,
    })
    expect(limited).toMatchObject({
      code: 'PROVIDER_RATE_LIMITED',
      retryable: true,
      statusCode: 429,
    })
  })
})
