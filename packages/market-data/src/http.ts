import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import {
  assertSafeLabel,
  MarketDataError,
  type MarketDataErrorCode,
  type MarketDataSource,
} from './errors'

/**
 * Thin fetch layer shared by every adapter: per-source pacing, a timeout per
 * attempt, bounded retries with exponential backoff and jitter on 429/5xx and
 * transport failures (honouring `Retry-After`), and errors normalised to
 * {@link MarketDataError}. It returns the exact bytes with their SHA-256 so a
 * caller can keep provenance; parsing stays in the pure parsers.
 */

/** The subset of `fetch` the client uses; injectable in tests. */
export type FetchInit = {
  method: 'GET'
  headers: Record<string, string>
  signal: AbortSignal
}
export type FetchResponse = {
  status: number
  headers: { get: (name: string) => string | null }
  arrayBuffer: () => Promise<ArrayBuffer>
}
export type FetchLike = (url: string, init: FetchInit) => Promise<FetchResponse>

/** Waits `ms` milliseconds; rejects with an `AbortError` as soon as `signal` aborts. */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>

export const abortableSleep: Sleep = (ms, signal) => delay(ms, undefined, signal ? { signal } : {})

export type HttpRequest = {
  source: MarketDataSource
  /** Safe identifier used in errors and manifests (symbol, series key): never the URL. */
  label: string
  url: string
  headers?: Record<string, string>
}

/** Exact bytes of one successful response and their identity. */
export type RawPayload = {
  source: MarketDataSource
  label: string
  status: number
  contentType: string | null
  body: Uint8Array
  sha256: string
  receivedAt: string
}

export type HttpClientOptions = {
  fetch?: FetchLike
  sleep?: Sleep
  now?: () => number
  /** Uniform [0, 1) source for the backoff jitter. */
  random?: () => number
  timeoutMs?: number
  maxAttempts?: number
  baseDelayMs?: number
  maxDelayMs?: number
  /** Minimum spacing between request starts, per source (documented fair-use limits). */
  minIntervalMs?: Partial<Record<MarketDataSource, number>>
  signal?: AbortSignal
}

export type HttpClient = {
  get: (request: HttpRequest) => Promise<RawPayload>
}

/**
 * Default spacing per source: SEC asks for at most 10 requests per second,
 * Kraken's public tier refills about one call per second, Binance allows 6000
 * request weight per minute (a kline call weighs 2), EODHD caps calls per
 * minute (1000 on paid plans); the ECB publishes no limit, so a polite
 * interval is used. A manual import makes no request.
 */
export const DEFAULT_MIN_INTERVAL_MS: Record<MarketDataSource, number> = {
  ecb: 250,
  eodhd: 250,
  binance_public: 150,
  kraken_public: 1_100,
  sec_edgar: 150,
  manual_csv: 0,
}

const RETRYABLE_STATUS = (status: number) => status === 429 || status === 408 || status >= 500

/** `Retry-After` as milliseconds (delta-seconds or HTTP date); null when absent or invalid. */
export const parseRetryAfter = (value: string | null, nowMs: number): number | null => {
  if (value === null) return null
  const trimmed = value.trim()
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000
  const date = Date.parse(trimmed)
  return Number.isNaN(date) ? null : Math.max(0, date - nowMs)
}

const isAbortError = (error: unknown) =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')

export const sha256Hex = (body: Uint8Array) => createHash('sha256').update(body).digest('hex')

export const createHttpClient = ({
  fetch: fetchImpl = globalThis.fetch,
  sleep = abortableSleep,
  now = () => Date.now(),
  random = Math.random,
  timeoutMs = 30_000,
  maxAttempts = 4,
  baseDelayMs = 1_000,
  maxDelayMs = 60_000,
  minIntervalMs = {},
  signal,
}: HttpClientOptions = {}): HttpClient => {
  const nextStartAt = new Map<MarketDataSource, number>()

  // Slots are reserved before waiting, so concurrent callers stay spaced too.
  const pace = async (source: MarketDataSource) => {
    const interval = minIntervalMs[source] ?? DEFAULT_MIN_INTERVAL_MS[source]
    const current = now()
    const startAt = Math.max(current, nextStartAt.get(source) ?? current)
    nextStartAt.set(source, startAt + interval)
    if (startAt > current) await sleep(startAt - current, signal)
  }

  // Equal jitter: half deterministic, half random, so retries spread out.
  const backoff = (attempt: number) => {
    const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1))
    return Math.round(ceiling / 2 + random() * (ceiling / 2))
  }

  const fail = (
    request: HttpRequest,
    code: MarketDataErrorCode,
    detail: string,
    attempts: number,
    status: number | null = null,
    retryable = false
  ) =>
    new MarketDataError({
      source: request.source,
      code,
      label: request.label,
      detail,
      status,
      retryable,
      attempts,
    })

  const attemptOnce = async (request: HttpRequest) => {
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImpl(request.url, {
        method: 'GET',
        headers: { accept: '*/*', ...request.headers },
        signal: controller.signal,
      })
      // The body is read under the same deadline: a stalled stream is a timeout too.
      const body = new Uint8Array(await response.arrayBuffer())
      return { response, body }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  return {
    get: async request => {
      assertSafeLabel(request.label)
      let lastError: MarketDataError | null = null
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        if (signal?.aborted) {
          throw fail(request, 'ABORTED', 'interrupted before the request', attempt - 1)
        }
        await pace(request.source)
        let waitMs: number | null = null
        try {
          const { response, body } = await attemptOnce(request)
          const { status } = response
          if (status >= 200 && status < 300) {
            return {
              source: request.source,
              label: request.label,
              status,
              contentType: response.headers.get('content-type'),
              body,
              sha256: sha256Hex(body),
              receivedAt: new Date(now()).toISOString(),
            }
          }
          if (status === 404) {
            throw fail(request, 'NOT_FOUND', 'the provider has no such resource', attempt, status)
          }
          if (!RETRYABLE_STATUS(status)) {
            throw fail(request, 'HTTP_ERROR', 'request rejected by the provider', attempt, status)
          }
          lastError = fail(
            request,
            status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_UNAVAILABLE',
            status === 429
              ? 'rate limit still exceeded after retries'
              : 'provider error after retries',
            attempt,
            status,
            true
          )
          const retryAfter = parseRetryAfter(response.headers.get('retry-after'), now())
          waitMs = retryAfter === null ? null : Math.min(retryAfter, maxDelayMs)
        } catch (error) {
          if (error instanceof MarketDataError) throw error
          if (signal?.aborted) throw fail(request, 'ABORTED', 'interrupted', attempt)
          // Transport errors may embed the URL in their message: only the kind is kept.
          lastError = isAbortError(error)
            ? fail(request, 'TIMEOUT', `no answer within ${timeoutMs} ms`, attempt, null, true)
            : fail(request, 'NETWORK_ERROR', 'transport failure', attempt, null, true)
        }
        if (attempt < maxAttempts) {
          await sleep(waitMs ?? backoff(attempt), signal)
        }
      }
      throw lastError ?? fail(request, 'NETWORK_ERROR', 'no attempt made', 0)
    },
  }
}

/** UTF-8 text of a payload (all supported providers answer in UTF-8). */
export const payloadText = (payload: Pick<RawPayload, 'body'>) =>
  new TextDecoder('utf-8').decode(payload.body)
