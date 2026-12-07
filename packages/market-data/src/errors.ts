/**
 * Normalised provider errors. A message is always safe to log or show: it
 * names the provider and a request label chosen by the adapter (a symbol or a
 * series key), never a URL, a query string, a header or a response body, so a
 * credential carried in a URL (EODHD's `api_token`) cannot leak through an
 * error.
 */

export type MarketDataSource =
  | 'ecb'
  | 'eodhd'
  | 'binance_public'
  | 'kraken_public'
  | 'sec_edgar'
  | 'manual_csv'

export type MarketDataErrorCode =
  /** The request did not answer within the timeout (every attempt). */
  | 'TIMEOUT'
  /** HTTP 429 after every retry. */
  | 'RATE_LIMITED'
  /** HTTP 5xx after every retry. */
  | 'UPSTREAM_UNAVAILABLE'
  /** Other HTTP status (4xx): retrying would not help. */
  | 'HTTP_ERROR'
  /** Resource absent (HTTP 404, unknown symbol or series). */
  | 'NOT_FOUND'
  /** DNS, TLS, connection reset, proxy refusal. */
  | 'NETWORK_ERROR'
  /** The payload does not have the documented shape (HTML maintenance page, missing columns…). */
  | 'INVALID_PAYLOAD'
  /** A required setting is absent; nothing was sent. */
  | 'CONFIGURATION_MISSING'
  /** The adapter refused to build the request (invalid symbol, forbidden endpoint). */
  | 'REFUSED'
  | 'ABORTED'

export class MarketDataError extends Error {
  readonly source: MarketDataSource
  readonly code: MarketDataErrorCode
  readonly retryable: boolean
  readonly status: number | null
  readonly label: string
  readonly attempts: number

  constructor({
    source,
    code,
    label,
    detail,
    status = null,
    retryable = false,
    attempts = 0,
  }: {
    source: MarketDataSource
    code: MarketDataErrorCode
    label: string
    detail: string
    status?: number | null
    retryable?: boolean
    attempts?: number
  }) {
    super(`${source} ${label}: ${code}${status === null ? '' : ` (HTTP ${status})`}: ${detail}`)
    this.name = 'MarketDataError'
    this.source = source
    this.code = code
    this.retryable = retryable
    this.status = status
    this.label = label
    this.attempts = attempts
  }
}

const LABEL_PATTERN = /^[A-Za-z0-9^=.:_+/ -]{1,120}$/

/** Request labels end up in messages: they must be short and URL-free. */
export const assertSafeLabel = (label: string) => {
  if (!LABEL_PATTERN.test(label) || /https?:|[?&]/.test(label)) {
    throw new TypeError('A market-data request label must be a short identifier, never a URL.')
  }
  return label
}

/** One line for logs and CLI output; unknown errors are reduced to their type. */
export const describeMarketDataError = (error: unknown) =>
  error instanceof MarketDataError
    ? error.message
    : `unexpected ${error instanceof Error ? error.name : typeof error}`
