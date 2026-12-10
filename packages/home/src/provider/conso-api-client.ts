import {
  type ProviderOperationError,
  type ProviderOperationPolicy,
  runProviderOperation,
} from '@finance-os/provider-runtime/policy'
import { Clock, Context, Effect, Either, Layer } from 'effect'
import type { z } from 'zod'
import { addDays, type IsoDay, isIsoDay, parisToday } from '../time'
import {
  type ConsoErrorBody,
  consoDailyResponseSchema,
  consoErrorBodySchema,
  consoLoadCurveResponseSchema,
  issuePaths,
} from './conso-api-schema'
import {
  ConsentExpired,
  ConsentRevoked,
  type HomeProviderError,
  InvalidConfiguration,
  InvalidCredentials,
  MissingHistory,
  NotYetPublished,
  RateLimited,
  SchemaChanged,
  UpstreamUnavailable,
} from './errors'
import {
  type DailyNormalization,
  type DayRange,
  type LoadCurveNormalization,
  normalizeDailyConsumption,
  normalizeLoadCurve,
} from './normalize'

/**
 * Conso API adapter (read-only). Endpoints, auth and limits are documented in
 * packages/home/PROVIDERS.md. Every call goes through the shared provider
 * policy: per-attempt timeout that aborts the request, transient-only retry,
 * cancellation from the caller's fiber.
 */

export const CONSO_API_PROVIDER = 'conso_api' as const
export const CONSO_API_DEFAULT_BASE_URL = 'https://conso.boris.sh/api'

export type ConsoApiType = 'consommation_quotidienne' | 'courbe_de_charge_consommation'

export type ConsoApiConfig = {
  readonly baseUrl: string
  readonly token: string
  readonly prm: string
  readonly userAgent: string
  readonly timeoutMs: number
  /** Total attempts for transient failures (default 2: the free service asks for few calls). */
  readonly maxAttempts?: number
  readonly retryBaseDelayMs?: number
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export interface ConsoApiClientShape {
  readonly dailyConsumption: (
    range: DayRange
  ) => Effect.Effect<DailyNormalization, HomeProviderError>
  readonly loadCurve: (range: DayRange) => Effect.Effect<LoadCurveNormalization, HomeProviderError>
}

export class ConsoApiClient extends Context.Tag('@finance-os/home/ConsoApiClient')<
  ConsoApiClient,
  ConsoApiClientShape
>() {}

const PRM = /^\d{14}$/

/** `exp` of the Conso API token (a JWT), read without verifying it: only used to explain a 401. */
export const readTokenExpiry = (token: string): Date | null => {
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/')
    const json = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='))) as {
      exp?: unknown
    }
    return typeof json.exp === 'number' && Number.isFinite(json.exp)
      ? new Date(json.exp * 1000)
      : null
  } catch {
    return null
  }
}

export const validateConsoApiConfig = (
  config: ConsoApiConfig
): Either.Either<ConsoApiConfig, InvalidConfiguration> => {
  if (!PRM.test(config.prm)) {
    return Either.left(new InvalidConfiguration({ message: 'PRM must be 14 digits' }))
  }
  if (config.token.trim().length === 0) {
    return Either.left(new InvalidConfiguration({ message: 'token is empty' }))
  }
  try {
    const url = new URL(config.baseUrl)
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      return Either.left(new InvalidConfiguration({ message: 'base URL must use https' }))
    }
  } catch {
    return Either.left(new InvalidConfiguration({ message: 'base URL is invalid' }))
  }
  return Either.right(config)
}

class TransientHttpStatus extends Error {
  readonly retryable = true
  constructor(readonly status: number) {
    super(`upstream status ${status}`)
    this.name = 'TransientHttpStatus'
  }
}

type RawResponse = { readonly status: number; readonly text: string }

const parseErrorBody = (text: string): ConsoErrorBody | null => {
  try {
    const parsed = consoErrorBodySchema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const enedisDetail = (body: ConsoErrorBody | null) => {
  const inner = body?.error
  if (inner && typeof inner === 'object') {
    const record = inner as Record<string, unknown>
    return [record.error, record.error_description, record.code, record.message, record.description]
      .filter(value => typeof value === 'string' || typeof value === 'number')
      .map(String)
      .join(' ')
  }
  return typeof inner === 'string' ? inner : ''
}

const MISSING_HISTORY_MARKERS = [
  'ADAM-ERR0123',
  'antérieure à la date',
  'anterior to the meter',
  'history deadline',
]

/** Maps a non-2xx response to the error taxonomy. Messages are fixed strings plus known codes. */
export const classifyConsoResponse = ({
  status,
  text,
  range,
  today,
  tokenExpiry,
  nowMs,
}: {
  status: number
  text: string
  range: DayRange
  today: IsoDay
  tokenExpiry: Date | null
  nowMs: number
}): HomeProviderError => {
  const body = parseErrorBody(text)
  const detail = enedisDetail(body)
  const message = body?.message ?? ''

  if (MISSING_HISTORY_MARKERS.some(marker => detail.includes(marker))) {
    return new MissingHistory({ message: 'requested range is older than the meter history' })
  }
  switch (status) {
    case 400:
    case 405:
      return new InvalidConfiguration({ message: `request rejected (${status})`, status })
    case 401:
      if (tokenExpiry && tokenExpiry.getTime() <= nowMs) {
        return new ConsentExpired({
          message: 'consent token expired',
          expiredAt: tokenExpiry.toISOString(),
        })
      }
      return new InvalidCredentials({ message: 'token rejected or not valid for this PRM' })
    case 403:
      if (body === null) {
        return new RateLimited({
          message: 'client blocked by the shared service',
          reason: 'ip_blocked',
        })
      }
      return new ConsentRevoked({ message: 'Enedis refused access to the meter' })
    case 404: {
      if (message.includes('coupée') || message.includes('migration')) {
        return new SchemaChanged({ message: 'endpoint retired upstream' })
      }
      if (detail.includes('no_data_found') || detail.includes('no measure')) {
        return range.end >= addDays(today, -2)
          ? new NotYetPublished({
              message: 'no data published yet for the range',
              firstMissingDay: range.start,
            })
          : new MissingHistory({ message: 'no data for the range' })
      }
      return new SchemaChanged({ message: 'unexpected 404' })
    }
    case 429:
      return new RateLimited({ message: 'shared quota exceeded', reason: 'quota' })
    default:
      return status >= 500
        ? new UpstreamUnavailable({ message: `upstream status ${status}`, status })
        : new SchemaChanged({ message: `unexpected status ${status}` })
  }
}

const fromOperationError = (error: ProviderOperationError): HomeProviderError =>
  new UpstreamUnavailable({
    message:
      error.kind === 'timeout'
        ? 'request timed out'
        : error.kind === 'cancelled'
          ? 'request cancelled'
          : 'upstream unreachable',
    ...(error.status !== undefined ? { status: error.status } : {}),
  })

const isRetryableStatus = (status: number, text: string) =>
  status === 502 ||
  status === 503 ||
  status === 504 ||
  // Conso API answers 500 when its own token refresh fails: transient by its own message.
  (status === 500 && text.includes('Réessayez'))

export const makeConsoApiClient = (
  config: ConsoApiConfig,
  fetchImpl: FetchLike = (input, init) => fetch(input, init)
): ConsoApiClientShape => {
  const policy: ProviderOperationPolicy = {
    timeoutMs: config.timeoutMs,
    retry: {
      maxAttempts: config.maxAttempts ?? 2,
      baseDelayMs: config.retryBaseDelayMs ?? 2_000,
      maxDelayMs: 10_000,
    },
  }
  const tokenExpiry = readTokenExpiry(config.token)
  const base = config.baseUrl.replace(/\/+$/, '')

  const call = <S extends z.ZodType>(type: ConsoApiType, range: DayRange, schema: S) =>
    Effect.gen(function* () {
      if (!isIsoDay(range.start) || !isIsoDay(range.end) || range.start >= range.end) {
        return yield* Effect.fail(new InvalidConfiguration({ message: 'invalid date range' }))
      }
      const valid = validateConsoApiConfig(config)
      if (Either.isLeft(valid)) return yield* Effect.fail(valid.left)

      const query = new URLSearchParams({
        pointId: config.prm,
        dateDebut: range.start,
        dateFin: range.end,
      })
      const url = `${base}/${type}?${query.toString()}`

      const outcome = yield* Effect.tryPromise({
        try: signal =>
          runProviderOperation<RawResponse>({
            provider: CONSO_API_PROVIDER,
            operation: type,
            policy,
            signal,
            run: async attemptSignal => {
              const response = await fetchImpl(url, {
                method: 'GET',
                headers: {
                  accept: 'application/json',
                  authorization: `Bearer ${config.token}`,
                  'user-agent': config.userAgent,
                },
                signal: attemptSignal,
              })
              const text = await response.text()
              if (isRetryableStatus(response.status, text)) {
                throw new TransientHttpStatus(response.status)
              }
              return { status: response.status, text }
            },
          }),
        catch: () => new UpstreamUnavailable({ message: 'provider policy failed' }),
      })

      if (!outcome.ok) {
        const cause = outcome.error.cause
        if (cause instanceof TransientHttpStatus) {
          return yield* Effect.fail(
            new UpstreamUnavailable({
              message: `upstream status ${cause.status}`,
              status: cause.status,
            })
          )
        }
        return yield* Effect.fail(fromOperationError(outcome.error))
      }

      const { status, text } = outcome.value
      const nowMs = yield* Clock.currentTimeMillis
      if (status < 200 || status >= 300) {
        return yield* Effect.fail(
          classifyConsoResponse({
            status,
            text,
            range,
            today: parisToday(nowMs),
            tokenExpiry,
            nowMs,
          })
        )
      }

      let json: unknown
      try {
        json = JSON.parse(text)
      } catch {
        return yield* Effect.fail(new SchemaChanged({ message: 'response is not JSON' }))
      }
      const parsed = schema.safeParse(json)
      if (!parsed.success) {
        return yield* Effect.fail(
          new SchemaChanged({
            message: `${type} response does not match the contract`,
            issues: issuePaths(parsed.error),
          })
        )
      }
      return parsed.data
    })

  return {
    dailyConsumption: range =>
      call('consommation_quotidienne', range, consoDailyResponseSchema).pipe(
        Effect.flatMap(body => normalizeDailyConsumption(body, range))
      ),
    loadCurve: range =>
      call('courbe_de_charge_consommation', range, consoLoadCurveResponseSchema).pipe(
        Effect.flatMap(body => normalizeLoadCurve(body, range))
      ),
  }
}

export const ConsoApiClientLive = (config: ConsoApiConfig, fetchImpl?: FetchLike) =>
  Layer.succeed(ConsoApiClient, makeConsoApiClient(config, fetchImpl))
