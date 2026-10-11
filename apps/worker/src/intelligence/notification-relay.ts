/**
 * Delivers the notification outbox to Discord (docs/finance-os-intelligence/07 §8).
 *
 * - Claims only channels with a configured webhook (SKIP LOCKED in the
 *   repository, so two relays never send one row at once).
 * - At least once: a failed send is retried with backoff, a 429 waits for
 *   Discord's `retry_after`, a permanent 4xx becomes a dead letter at once.
 * - Defense in depth for privacy: a P0/P1 message containing an amount is
 *   never sent (dead letter `PRIVACY_GUARD`); the API already writes P1 text
 *   without amounts or instrument names.
 * - Webhook URLs are secrets: never logged, only the channel name is.
 */
import type { DecisionRepository } from '@finance-os/db/decision'
import type { FetchImpl, IntervalScheduler } from '../scheduler-types'

export type RelayChannel = 'discord_flash' | 'discord_monthly' | 'discord_system'

type RelayLogger = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

const AMOUNT_PATTERN = /\d[\d\s  .,]*\s?(?:€|eur\b)/i
const DISCORD_CONTENT_LIMIT = 2000
const SEND_TIMEOUT_MS = 10_000

export const violatesPrivacy = (privacyLevel: string, text: string) =>
  privacyLevel !== 'P2' && AMOUNT_PATTERN.test(text)

const retryAfterSeconds = async (response: Response) => {
  const header = Number(response.headers.get('retry-after'))
  const body = (await response.json().catch(() => null)) as { retry_after?: unknown } | null
  const fromBody = typeof body?.retry_after === 'number' ? body.retry_after : Number.NaN
  const seconds = Number.isFinite(fromBody) ? fromBody : header
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60
}

export const relayDueNotifications = async ({
  decision,
  webhooks,
  log,
  limit = 20,
  now = () => new Date(),
  fetchImpl = fetch,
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
}) => {
  const channels = (Object.keys(webhooks) as RelayChannel[]).filter(channel =>
    Boolean(webhooks[channel])
  )
  const result = { sent: 0, retried: 0, dead: 0 }
  if (channels.length === 0) return result

  const rows = await decision.claimDueNotifications({ limit, now: now(), channels })
  for (const row of rows) {
    const webhook = webhooks[row.channel as RelayChannel]
    const text = typeof row.payload.text === 'string' ? row.payload.text.trim() : ''
    const fail = async (
      errorCode: string,
      options: { permanent?: boolean; retryAfter?: number }
    ) => {
      const { dead } = await decision.markNotificationFailed({
        id: row.id,
        errorCode,
        now: now(),
        ...(options.permanent ? { maxAttempts: 1 } : {}),
        ...(options.retryAfter ? { retryAfterSeconds: options.retryAfter } : {}),
      })
      if (dead) result.dead += 1
      else result.retried += 1
      log({
        level: dead ? 'error' : 'warn',
        msg: dead ? 'notification dead-lettered' : 'notification delivery deferred',
        notificationId: row.id,
        channel: row.channel,
        errorCode,
      })
    }

    if (!webhook || text.length === 0) {
      await fail('INVALID_PAYLOAD', { permanent: true })
      continue
    }
    if (violatesPrivacy(row.privacyLevel, text)) {
      await fail('PRIVACY_GUARD', { permanent: true })
      continue
    }
    try {
      const response = await fetchImpl(`${webhook}${webhook.includes('?') ? '&' : '?'}wait=true`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          content: text.slice(0, DISCORD_CONTENT_LIMIT),
          allowed_mentions: { parse: [] },
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      })
      if (response.ok) {
        const body = (await response.json().catch(() => null)) as { id?: unknown } | null
        await decision.markNotificationSent({
          id: row.id,
          providerMessageId: typeof body?.id === 'string' ? body.id : null,
          now: now(),
        })
        result.sent += 1
        continue
      }
      if (response.status === 429) {
        await fail('HTTP_429', { retryAfter: await retryAfterSeconds(response) })
      } else if (response.status >= 400 && response.status < 500) {
        await fail(`HTTP_${response.status}`, { permanent: true })
      } else {
        await fail(`HTTP_${response.status}`, {})
      }
    } catch (error) {
      await fail(
        error instanceof Error && error.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK',
        {}
      )
    }
  }
  if (rows.length > 0) {
    log({ level: 'info', msg: 'notification relay pass completed', ...result })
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
