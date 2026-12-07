/**
 * Delivers the notification outbox to Discord (docs/finance-os-intelligence/07 §8):
 * one webhook per channel, `#finance-flash`, `#finance-monthly` and
 * `#finance-system` (`DISCORD_WEBHOOK_{FLASH,MONTHLY,SYSTEM}_URL`).
 *
 * - Claims only channels with a configured webhook (SKIP LOCKED in the
 *   repository, so two relays never send one row at once). The outbox holds
 *   one row per idempotency key (`flash:<id>`, `monthly:<month>`, ...), and a
 *   row is marked sent only after Discord accepted it.
 * - At least once: a failed send is retried with backoff, a 429 waits for
 *   Discord's `retry_after`, a permanent 4xx becomes a dead letter at once.
 * - Rate limits: sends on one webhook are spaced (Discord allows 30 messages
 *   a minute per channel), an exhausted bucket (`x-ratelimit-remaining: 0`)
 *   is waited out, and after a 429 the rest of that channel (every channel
 *   for a global limit) is deferred instead of hitting Discord again.
 * - Privacy: Discord only carries P0/P1 text that passes `privacy-guard.ts`;
 *   anything else is never sent (dead letter `PRIVACY_GUARD`).
 * - Observability: one structured log per delivered, deferred or
 *   dead-lettered row, a per-channel summary per pass, and a counter hook.
 *   Webhook URLs are secrets: never logged, only the channel name is; the
 *   message text is never logged either.
 */
import type { DecisionRepository } from '@finance-os/db/decision'
import type { FetchImpl, IntervalScheduler } from '../scheduler-types'
import { findPrivacyViolation } from './privacy-guard'

export { violatesPrivacy } from './privacy-guard'

export type RelayChannel = 'discord_flash' | 'discord_monthly' | 'discord_system'

export type DeliveryOutcome = 'sent' | 'retried' | 'dead'

type RelayLogger = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

const DISCORD_CONTENT_LIMIT = 2000
const SEND_TIMEOUT_MS = 10_000
/** 30 messages a minute per Discord channel. */
const MIN_SEND_INTERVAL_MS = 2_000
/** Longer waits defer the row to a later pass instead of holding this one. */
const MAX_INLINE_WAIT_MS = 5_000

const rateLimitOf = async (response: Response) => {
  const header = Number(response.headers.get('retry-after'))
  const body = (await response.json().catch(() => null)) as {
    retry_after?: unknown
    global?: unknown
  } | null
  const fromBody = typeof body?.retry_after === 'number' ? body.retry_after : Number.NaN
  const seconds = Number.isFinite(fromBody) ? fromBody : header
  return {
    seconds: Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60,
    global: body?.global === true || response.headers.get('x-ratelimit-global') === 'true',
  }
}

/** Time until the webhook's bucket refills, when Discord says it is empty. */
const bucketResetMs = (response: Response) => {
  if (response.headers.get('x-ratelimit-remaining') !== '0') return 0
  const resetAfter = Number(response.headers.get('x-ratelimit-reset-after'))
  return Number.isFinite(resetAfter) && resetAfter > 0 ? Math.ceil(resetAfter * 1000) : 0
}

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export const relayDueNotifications = async ({
  decision,
  webhooks,
  log,
  limit = 20,
  now = () => new Date(),
  fetchImpl = fetch,
  sleep = defaultSleep,
  minSendIntervalMs = MIN_SEND_INTERVAL_MS,
  countDelivery,
}: {
  decision: Pick<
    DecisionRepository,
    'claimDueNotifications' | 'markNotificationSent' | 'markNotificationFailed'
  >
  webhooks: Partial<Record<RelayChannel, string>>
  log: RelayLogger
  limit?: number
  now?: () => Date
  fetchImpl?: FetchImpl
  sleep?: (ms: number) => Promise<void>
  minSendIntervalMs?: number
  /** Delivery counter (daily Redis counters in production); its failure never blocks delivery. */
  countDelivery?: (event: {
    channel: string
    outcome: DeliveryOutcome
    errorCode: string | null
  }) => Promise<unknown>
}) => {
  const channels = (Object.keys(webhooks) as RelayChannel[]).filter(channel =>
    Boolean(webhooks[channel])
  )
  const result = { sent: 0, retried: 0, dead: 0 }
  if (channels.length === 0) return result

  const byChannel: Record<string, Record<DeliveryOutcome, number>> = {}
  const record = async (channel: string, outcome: DeliveryOutcome, errorCode: string | null) => {
    result[outcome] += 1
    const counts = (byChannel[channel] ??= { sent: 0, retried: 0, dead: 0 })
    counts[outcome] += 1
    try {
      await countDelivery?.({ channel, outcome, errorCode })
    } catch (error) {
      log({
        level: 'warn',
        msg: 'notification delivery counter failed',
        channel,
        errName: error instanceof Error ? error.name : typeof error,
      })
    }
  }
  // Earliest time (ms) the next request may leave, per channel and for all channels.
  const nextSendAt = new Map<string, number>()
  let globalNextSendAt = 0

  const rows = await decision.claimDueNotifications({ limit, now: now(), channels })
  for (const row of rows) {
    const webhook = webhooks[row.channel as RelayChannel]
    const text = typeof row.payload.text === 'string' ? row.payload.text.trim() : ''
    const fail = async (
      errorCode: string,
      options: { permanent?: boolean; retryAfter?: number; privacyRule?: string }
    ) => {
      const { dead } = await decision.markNotificationFailed({
        id: row.id,
        errorCode,
        now: now(),
        ...(options.permanent ? { maxAttempts: 1 } : {}),
        ...(options.retryAfter ? { retryAfterSeconds: options.retryAfter } : {}),
      })
      log({
        level: dead ? 'error' : 'warn',
        msg: dead ? 'notification dead-lettered' : 'notification delivery deferred',
        notificationId: row.id,
        idempotencyKey: row.idempotencyKey,
        channel: row.channel,
        attempt: row.attempts,
        errorCode,
        ...(options.retryAfter ? { retryAfterSeconds: options.retryAfter } : {}),
        ...(options.privacyRule ? { privacyRule: options.privacyRule } : {}),
      })
      await record(row.channel, dead ? 'dead' : 'retried', errorCode)
    }

    if (!webhook || text.length === 0) {
      await fail('INVALID_PAYLOAD', { permanent: true })
      continue
    }
    const privacyRule = findPrivacyViolation(row.privacyLevel, text)
    if (privacyRule) {
      await fail('PRIVACY_GUARD', { permanent: true, privacyRule })
      continue
    }
    const wait = Math.max(nextSendAt.get(row.channel) ?? 0, globalNextSendAt) - now().getTime()
    if (wait > MAX_INLINE_WAIT_MS) {
      await fail('RATE_LIMITED', { retryAfter: Math.ceil(wait / 1000) })
      continue
    }
    if (wait > 0) await sleep(wait)

    let response: Response
    try {
      response = await fetchImpl(`${webhook}${webhook.includes('?') ? '&' : '?'}wait=true`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          content: text.slice(0, DISCORD_CONTENT_LIMIT),
          allowed_mentions: { parse: [] },
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      })
    } catch (error) {
      nextSendAt.set(row.channel, now().getTime() + minSendIntervalMs)
      await fail(
        error instanceof Error && error.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK',
        {}
      )
      continue
    }
    nextSendAt.set(
      row.channel,
      now().getTime() + Math.max(minSendIntervalMs, bucketResetMs(response))
    )

    if (response.ok) {
      const body = (await response.json().catch(() => null)) as { id?: unknown } | null
      // Outside the send's try: a database failure here is not a failed send,
      // which would deliver the message a second time.
      await decision.markNotificationSent({
        id: row.id,
        providerMessageId: typeof body?.id === 'string' ? body.id : null,
        now: now(),
      })
      log({
        level: 'info',
        msg: 'notification delivered',
        notificationId: row.id,
        idempotencyKey: row.idempotencyKey,
        channel: row.channel,
        attempt: row.attempts,
      })
      await record(row.channel, 'sent', null)
      continue
    }
    if (response.status === 429) {
      const rateLimit = await rateLimitOf(response)
      const until = now().getTime() + rateLimit.seconds * 1000
      nextSendAt.set(row.channel, until)
      if (rateLimit.global) globalNextSendAt = until
      await fail('HTTP_429', { retryAfter: rateLimit.seconds })
    } else if (response.status >= 400 && response.status < 500) {
      await fail(`HTTP_${response.status}`, { permanent: true })
    } else {
      await fail(`HTTP_${response.status}`, {})
    }
  }
  if (rows.length > 0) {
    log({ level: 'info', msg: 'notification relay pass completed', ...result, channels: byChannel })
  }
  return result
}

/** Runs relay passes on an interval; a pass never overlaps the previous one. */
export const startNotificationRelay = ({
  enabled,
  intervalMs,
  relay,
  log,
  setIntervalFn = setInterval,
}: {
  enabled: boolean
  intervalMs: number
  relay: () => Promise<unknown>
  log: RelayLogger
  setIntervalFn?: IntervalScheduler
}) => {
  if (!enabled) {
    log({
      level: 'warn',
      msg: 'worker notification relay disabled',
      reason: 'NOTIFICATION_RELAY_ENABLED=false',
    })
    return null
  }
  let running = false
  const timer = setIntervalFn(() => {
    if (running) return
    running = true
    relay()
      .catch(error => {
        log({
          level: 'error',
          msg: 'worker notification relay pass failed',
          errName: error instanceof Error ? error.name : typeof error,
        })
      })
      .finally(() => {
        running = false
      })
  }, intervalMs)
  log({ level: 'info', msg: 'worker notification relay started', relayIntervalMs: intervalMs })
  return timer
}
