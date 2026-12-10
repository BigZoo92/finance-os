import { Data } from 'effect'

/**
 * Error taxonomy of the electricity provider boundary. Every failure the sync
 * can meet is one of these tags; none carries a token, a PRM or a payload.
 * `retryable` means "worth trying again later in the schedule", not "retry
 * now": only `UpstreamUnavailable` is retried inside a call by the policy.
 */

/** The requested day is not published yet (Enedis publishes D on D+1 around 08:00). */
export class NotYetPublished extends Data.TaggedError('NotYetPublished')<{
  readonly message: string
  readonly firstMissingDay: string
}> {
  readonly retryable = true
}

/** 5xx, network failure or timeout upstream. */
export class UpstreamUnavailable extends Data.TaggedError('UpstreamUnavailable')<{
  readonly message: string
  readonly status?: number
}> {
  readonly retryable = true
}

/** 429 from the shared quota, or the Conso API IP block (403 HTML). Never retried in the same run. */
export class RateLimited extends Data.TaggedError('RateLimited')<{
  readonly message: string
  readonly reason: 'quota' | 'ip_blocked'
}> {
  readonly retryable = true
}

/** The range starts before the meter's history (activation date or 36 month limit). */
export class MissingHistory extends Data.TaggedError('MissingHistory')<{
  readonly message: string
}> {
  readonly retryable = false
}

/** Consent reached its end date (token past its `exp`). The owner must consent again. */
export class ConsentExpired extends Data.TaggedError('ConsentExpired')<{
  readonly message: string
  readonly expiredAt?: string
}> {
  readonly retryable = false
}

/** Enedis refuses access to the meter: the consent was revoked or never covered this API. */
export class ConsentRevoked extends Data.TaggedError('ConsentRevoked')<{
  readonly message: string
}> {
  readonly retryable = false
}

/** Conso API rejects the token, or the token does not cover the PRM. */
export class InvalidCredentials extends Data.TaggedError('InvalidCredentials')<{
  readonly message: string
}> {
  readonly retryable = false
}

/** Our own configuration is wrong: PRM format, base URL, rejected parameters. */
export class InvalidConfiguration extends Data.TaggedError('InvalidConfiguration')<{
  readonly message: string
  /** HTTP status when the provider rejected the request (400 or 405); absent for local checks. */
  readonly status?: number
}> {
  readonly retryable = false
}

/** The response no longer matches the documented contract (or the endpoint was retired). */
export class SchemaChanged extends Data.TaggedError('SchemaChanged')<{
  readonly message: string
  readonly issues?: readonly string[]
}> {
  readonly retryable = false
}

export type HomeProviderError =
  | NotYetPublished
  | UpstreamUnavailable
  | RateLimited
  | MissingHistory
  | ConsentExpired
  | ConsentRevoked
  | InvalidCredentials
  | InvalidConfiguration
  | SchemaChanged

export type HomeProviderErrorCode = HomeProviderError['_tag']

export const HOME_PROVIDER_ERROR_CODES = [
  'NotYetPublished',
  'UpstreamUnavailable',
  'RateLimited',
  'MissingHistory',
  'ConsentExpired',
  'ConsentRevoked',
  'InvalidCredentials',
  'InvalidConfiguration',
  'SchemaChanged',
] as const satisfies readonly HomeProviderErrorCode[]

/** Errors that need an owner action before any further call makes sense. */
export const requiresOwnerAction = (code: HomeProviderErrorCode) =>
  code === 'ConsentExpired' ||
  code === 'ConsentRevoked' ||
  code === 'InvalidCredentials' ||
  code === 'InvalidConfiguration'
