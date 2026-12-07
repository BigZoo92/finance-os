import { createHmac } from 'node:crypto'
import {
  ProviderOperationError,
  type ProviderRetryPolicy,
  runProviderOperationOrThrow,
} from '@finance-os/provider-runtime/policy'
import { ExternalInvestmentProviderError } from './errors'
import type { ExternalInvestmentFetch } from './types'

export const BINANCE_READONLY_ALLOWED_ENDPOINTS = new Set([
  '/api/v3/account',
  '/api/v3/myTrades',
  '/api/v3/exchangeInfo',
  '/api/v3/time',
  // Public unauthenticated price endpoints used by the crypto price resolver.
  // No order/trade side effect — strictly market data.
  '/api/v3/ticker/price',
  '/api/v3/ticker/24hr',
  '/sapi/v1/capital/deposit/hisrec',
  '/sapi/v1/capital/withdraw/history',
  '/sapi/v1/capital/config/getall',
  // Read-only history used by the full-history export (binance-history-export.ts).
  // Each is a signed USER_DATA GET that only lists past records; none of them
  // can quote, convert, transfer, withdraw or place anything.
  // Convert trade history. Quotes and conversions are separate POST paths
  // (/sapi/v1/convert/getQuote, /acceptQuote, /limit/*) that stay rejected.
  '/sapi/v1/convert/tradeFlow',
  // Dust-to-BNB conversion log; the conversion itself is POST /sapi/v1/asset/dust.
  '/sapi/v1/asset/dribblet',
  // Distribution history (airdrops, rewards, dividends credited to the account).
  '/sapi/v1/asset/assetDividend',
  // Fiat deposit/withdrawal history (bank transfers, cards).
  '/sapi/v1/fiat/orders',
  // Fiat buy/sell history (crypto bought or sold with a card or bank account).
  '/sapi/v1/fiat/payments',
])

// Defense in depth behind the allowlist: any path segment naming an execution
// or fund-moving capability is rejected even if it were allowlisted by mistake.
const BINANCE_FORBIDDEN_PATTERN =
  /\/(order|orderList|openOrders|openOrderList|sor|withdraw\/apply|transfer|convert|dust|margin|fapi|dapi|futures|staking|eth-staking|simple-earn|lending|loan|bswap|sub-account|asset\/transfer|credit-apply|giftcard)\b/i

/**
 * Exact read-only history paths that contain a forbidden keyword. Only these
 * literal strings bypass the keyword guard; every other path under the same
 * keyword (for example /sapi/v1/convert/getQuote) stays rejected.
 */
const BINANCE_READONLY_HISTORY_KEYWORD_EXCEPTIONS = new Set(['/sapi/v1/convert/tradeFlow'])

export type BinanceRequestParams = Record<string, string | number | boolean | undefined>

const toQueryString = (params: BinanceRequestParams) => {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) {
      continue
    }
    search.append(key, String(value))
  }
  return search.toString()
}

export const assertBinanceReadonlyEndpoint = ({
  method,
  path,
}: {
  method: string
  path: string
}) => {
  const normalizedMethod = method.toUpperCase()
  if (normalizedMethod !== 'GET') {
    throw new ExternalInvestmentProviderError({
      provider: 'binance',
      code: 'PROVIDER_PERMISSION_UNSAFE',
      message: `Rejected non-read-only Binance method ${normalizedMethod}.`,
    })
  }

  const forbiddenKeyword =
    BINANCE_FORBIDDEN_PATTERN.test(path) && !BINANCE_READONLY_HISTORY_KEYWORD_EXCEPTIONS.has(path)
  if (forbiddenKeyword || !BINANCE_READONLY_ALLOWED_ENDPOINTS.has(path)) {
    throw new ExternalInvestmentProviderError({
      provider: 'binance',
      code: 'PROVIDER_PERMISSION_UNSAFE',
      message: `Rejected non-allowlisted Binance endpoint ${path}.`,
    })
  }
}

export const signBinanceUserDataParams = ({
  secret,
  params,
}: {
  secret: string
  params: BinanceRequestParams
}) => {
  const queryString = toQueryString(params)
  const signature = createHmac('sha256', secret).update(queryString).digest('hex')
  return {
    queryString,
    signature,
    signedQueryString: `${queryString}&signature=${signature}`,
  }
}

export type BinanceReadonlyClientConfig = {
  apiKey: string
  apiSecret: string
  baseUrl?: string
  recvWindowMs: number
  timeoutMs: number
  now?: () => number
  fetchImpl?: ExternalInvestmentFetch
  /** Transport retry policy; Binance read-only calls do not retry unless configured. */
  retry?: ProviderRetryPolicy
  /** Caller cancellation, e.g. the sync lease; aborts the in-flight request and stops retries. */
  signal?: AbortSignal
}

export type BinanceAccountInfo = {
  accountType?: string
  balances?: Array<{ asset: string; free: string; locked: string }>
}

export type BinanceTrade = {
  id: number | string
  orderId?: number | string
  symbol: string
  price: string
  qty: string
  quoteQty: string
  commission: string
  commissionAsset: string
  time: number
  isBuyer?: boolean
  isMaker?: boolean
}

export type BinanceCashFlow = {
  id?: string
  txId?: string
  amount: string
  coin: string
  network?: string
  status?: number
  insertTime?: number
  applyTime?: string
  completeTime?: string
  transferType?: number
  transactionFee?: string
}

export type BinanceCoinInfo = {
  coin: string
  name?: string
  networkList?: Array<{ network?: string; depositEnable?: boolean; withdrawEnable?: boolean }>
}

export type BinanceConvertTrade = {
  quoteId: string
  /** int64: values above 2^53 lose precision once parsed; `quoteId` is the stable key. */
  orderId?: number | string
  orderStatus: string
  fromAsset: string
  fromAmount: string
  toAsset: string
  toAmount: string
  ratio?: string
  inverseRatio?: string
  createTime: number
}

export type BinanceConvertTradeFlow = {
  list?: BinanceConvertTrade[]
  startTime?: number
  endTime?: number
  limit?: number
  moreData?: boolean
}

export type BinanceDustLogDetail = {
  transId?: number
  fromAsset: string
  amount: string
  transferedAmount: string
  serviceChargeAmount?: string
  operateTime?: number
  targetAsset?: string
}

export type BinanceDustLogEntry = {
  transId: number
  operateTime: number
  totalTransferedAmount?: string
  totalServiceChargeAmount?: string
  userAssetDribbletDetails?: BinanceDustLogDetail[]
}

export type BinanceDustLog = {
  total?: number
  userAssetDribblets?: BinanceDustLogEntry[]
}

export type BinanceAssetDividend = {
  id: number
  tranId: number
  asset: string
  amount: string
  divTime: number
  enInfo?: string
  direction?: number
}

export type BinanceAssetDividendPage = {
  rows?: BinanceAssetDividend[]
  total?: number
}

export type BinanceFiatOrder = {
  orderNo: string
  fiatCurrency: string
  indicatedAmount?: string
  amount: string
  totalFee?: string
  method?: string
  status: string
  createTime: number
  updateTime?: number
}

export type BinanceFiatPayment = {
  orderNo: string
  sourceAmount: string
  fiatCurrency: string
  obtainAmount: string
  cryptoCurrency: string
  totalFee?: string
  price?: string
  status: string
  paymentMethod?: string
  createTime: number
  updateTime?: number
}

export type BinanceFiatHistoryPage<TRecord> = {
  code?: string
  message?: string
  data?: TRecord[]
  total?: number
  success?: boolean
}

/** `0` lists deposits (orders) or buys (payments); `1` withdrawals or sells. */
export type BinanceFiatTransactionType = 0 | 1

export const createBinanceReadonlyClient = ({
  apiKey,
  apiSecret,
  baseUrl = 'https://api.binance.com',
  recvWindowMs,
  timeoutMs,
  now = () => Date.now(),
  fetchImpl = fetch,
  retry,
  signal,
}: BinanceReadonlyClientConfig) => {
  const classifyBinanceError = (error: unknown) => ({
    retryable: error instanceof ExternalInvestmentProviderError ? error.retryable : true,
  })

  const toBinanceProviderError = (error: unknown) => {
    if (error instanceof ExternalInvestmentProviderError) {
      return error
    }
    if (error instanceof ProviderOperationError) {
      return new ExternalInvestmentProviderError({
        provider: 'binance',
        code: 'PROVIDER_TIMEOUT',
        message:
          error.kind === 'cancelled'
            ? 'Binance request was cancelled before completion.'
            : 'Binance request timed out.',
        retryable: error.kind !== 'cancelled',
      })
    }
    return new ExternalInvestmentProviderError({
      provider: 'binance',
      code: 'PROVIDER_SCHEMA_CHANGED',
      message: error instanceof Error ? error.message : String(error),
      retryable: true,
    })
  }

  const readJson = async <TResponse>(response: Response) => {
    if (!response.ok) {
      // 429 is transient. 418 means the IP is already banned for ignoring 429s:
      // retrying only extends the ban, so it is reported but never retried.
      const retryable = response.status === 429 || response.status >= 500
      throw new ExternalInvestmentProviderError({
        provider: 'binance',
        code:
          response.status === 401 || response.status === 403
            ? 'PROVIDER_CREDENTIALS_INVALID'
            : response.status === 418 || response.status === 429
              ? 'PROVIDER_RATE_LIMITED'
              : 'PROVIDER_SCHEMA_CHANGED',
        message: `Binance read-only endpoint failed with HTTP ${response.status}.`,
        retryable,
        statusCode: response.status,
      })
    }
    return (await response.json()) as TResponse
  }

  const request = <TResponse>(operation: string, url: string, headers: Record<string, string>) =>
    runProviderOperationOrThrow({
      provider: 'binance',
      operation,
      policy: { timeoutMs, ...(retry ? { retry } : {}) },
      ...(signal ? { signal } : {}),
      classify: classifyBinanceError,
      run: async attemptSignal =>
        readJson<TResponse>(
          await fetchImpl(url, { method: 'GET', headers, signal: attemptSignal })
        ),
    }).catch((error: unknown) => {
      throw toBinanceProviderError(error)
    })

  const publicGet = <TResponse>(path: string, params: BinanceRequestParams = {}) => {
    assertBinanceReadonlyEndpoint({ method: 'GET', path })
    const queryString = toQueryString(params)
    const url = `${baseUrl.replace(/\/+$/, '')}${path}${queryString ? `?${queryString}` : ''}`
    return request<TResponse>(`public${path}`, url, { Accept: 'application/json' })
  }

  const signedGet = <TResponse>(path: string, params: BinanceRequestParams = {}) => {
    assertBinanceReadonlyEndpoint({ method: 'GET', path })
    // The timestamp and signature are computed per attempt so a retried request
    // never replays a stale recvWindow.
    return runProviderOperationOrThrow({
      provider: 'binance',
      operation: `signed${path}`,
      policy: { timeoutMs, ...(retry ? { retry } : {}) },
      ...(signal ? { signal } : {}),
      classify: classifyBinanceError,
      run: async attemptSignal => {
        const { signedQueryString } = signBinanceUserDataParams({
          secret: apiSecret,
          params: { ...params, recvWindow: recvWindowMs, timestamp: now() },
        })
        const response = await fetchImpl(
          `${baseUrl.replace(/\/+$/, '')}${path}?${signedQueryString}`,
          {
            method: 'GET',
            headers: { 'X-MBX-APIKEY': apiKey, Accept: 'application/json' },
            signal: attemptSignal,
          }
        )
        return readJson<TResponse>(response)
      },
    }).catch((error: unknown) => {
      throw toBinanceProviderError(error)
    })
  }

  return {
    getAccountInfo: () => signedGet<BinanceAccountInfo>('/api/v3/account'),
    /** `fromId` returns trades with id >= fromId (oldest first); without it, the most recent. */
    getTrades: (params: {
      symbol: string
      fromId?: number
      startTime?: number
      endTime?: number
      limit?: number
    }) => signedGet<BinanceTrade[]>('/api/v3/myTrades', params),
    getDeposits: (
      params: { startTime?: number; endTime?: number; offset?: number; limit?: number } = {}
    ) => signedGet<BinanceCashFlow[]>('/sapi/v1/capital/deposit/hisrec', params),
    getWithdrawals: (
      params: { startTime?: number; endTime?: number; offset?: number; limit?: number } = {}
    ) => signedGet<BinanceCashFlow[]>('/sapi/v1/capital/withdraw/history', params),
    getConvertTradeFlow: (params: { startTime: number; endTime: number; limit?: number }) =>
      signedGet<BinanceConvertTradeFlow>('/sapi/v1/convert/tradeFlow', params),
    getDustLog: (params: { startTime?: number; endTime?: number } = {}) =>
      signedGet<BinanceDustLog>('/sapi/v1/asset/dribblet', params),
    getAssetDividends: (
      params: { asset?: string; startTime?: number; endTime?: number; limit?: number } = {}
    ) => signedGet<BinanceAssetDividendPage>('/sapi/v1/asset/assetDividend', params),
    getFiatOrders: (params: {
      transactionType: BinanceFiatTransactionType
      beginTime?: number
      endTime?: number
      page?: number
      rows?: number
    }) => signedGet<BinanceFiatHistoryPage<BinanceFiatOrder>>('/sapi/v1/fiat/orders', params),
    getFiatPayments: (params: {
      transactionType: BinanceFiatTransactionType
      beginTime?: number
      endTime?: number
      page?: number
      rows?: number
    }) => signedGet<BinanceFiatHistoryPage<BinanceFiatPayment>>('/sapi/v1/fiat/payments', params),
    getAllCoinsInfo: () => signedGet<BinanceCoinInfo[]>('/sapi/v1/capital/config/getall'),
    getExchangeInfo: (params: { symbol?: string; symbols?: string } = {}) =>
      publicGet<Record<string, unknown>>('/api/v3/exchangeInfo', params),
    getServerTime: () => publicGet<{ serverTime: number }>('/api/v3/time'),
    getTickerPrice: (params: { symbol: string }) =>
      publicGet<{ symbol: string; price: string }>('/api/v3/ticker/price', params),
  }
}
