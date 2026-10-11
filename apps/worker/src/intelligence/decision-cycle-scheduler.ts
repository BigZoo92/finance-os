/**
 * Worker scheduler for the decision cycle (docs/finance-os-intelligence/05 §11).
 *
 * - Every tick asks the API to run a `daily` check: the API only appends an
 *   episode when what the owner would be told changed, so frequent ticks make
 *   Flash timely without flooding the journal.
 * - The first tick after the monthly day and hour (Paris time) runs the
 *   `monthly` cycle once per month: a Redis marker set with NX guards it, and
 *   is removed again when the call fails so the next tick retries.
 * - A Redis lock keeps one cycle at a time; errors are logged, never thrown.
 * - The private token is sent only to the declared service route.
 */
import { randomUUID } from 'node:crypto'
import { REDIS_LOCK_RELEASE_SCRIPT, type RedisLockClient, withRedisLock } from '@finance-os/redis'
import type { FetchImpl, IntervalScheduler } from '../scheduler-types'

export const DECISION_CYCLE_LOCK_KEY = 'intelligence:decision-cycle:lock'
export const DECISION_CYCLE_LOCK_TTL_SECONDS = 10 * 60
export const DECISION_MONTHLY_MARKER_PREFIX = 'intelligence:decision-cycle:monthly:'
const MONTHLY_MARKER_TTL_SECONDS = 40 * 24 * 60 * 60

type SchedulerLogger = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

const parisParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
})

/** Paris calendar month, day and hour of `now`. */
export const toParisClock = (now: Date) => {
  const parts = Object.fromEntries(
    parisParts.formatToParts(now).map(part => [part.type, part.value])
  )
  return {
    month: `${parts.year}-${parts.month}`,
    day: Number(parts.day),
    hour: Number(parts.hour),
  }
}

export const isMonthlyWindowOpen = (input: {
  now: Date
  monthlyDay: number
  monthlyHour: number
}) => {
  const clock = toParisClock(input.now)
  return (
    clock.day > input.monthlyDay ||
    (clock.day === input.monthlyDay && clock.hour >= input.monthlyHour)
  )
}

const toSafeErrorMessage = (error: unknown) => {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.length > 500 ? raw.slice(0, 500) : raw
}

export const buildDecisionCycleRequest = (input: {
  apiInternalUrl: string
  requestId: string
  cadence: 'monthly' | 'daily'
  privateAccessToken?: string
}) => ({
  url: `${input.apiInternalUrl.replace(/\/+$/, '')}/dashboard/intelligence/cycle`,
  init: {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-request-id': input.requestId,
      ...(input.privateAccessToken ? { 'x-internal-token': input.privateAccessToken } : {}),
    },
    body: JSON.stringify({ cadence: input.cadence }),
  } satisfies RequestInit,
})

export const triggerDecisionCycle = async ({
  redisClient,
  apiInternalUrl,
  privateAccessToken,
  monthlyDay,
  monthlyHour,
  log,
  now = () => new Date(),
  fetchImpl = fetch,
  requestId = `wrk-decision-${randomUUID()}`,
}: {
  redisClient: RedisLockClient
  apiInternalUrl: string
  privateAccessToken?: string
  monthlyDay: number
  monthlyHour: number
  log: SchedulerLogger
  now?: () => Date
  fetchImpl?: FetchImpl
  requestId?: string
}) => {
  const outcome = await withRedisLock(
    {
      client: redisClient,
      key: DECISION_CYCLE_LOCK_KEY,
      ttlSeconds: DECISION_CYCLE_LOCK_TTL_SECONDS,
      log,
    },
    async ({ signal }) => {
      const at = now()
      const markerKey = `${DECISION_MONTHLY_MARKER_PREFIX}${toParisClock(at).month}`
      const monthly =
        isMonthlyWindowOpen({ now: at, monthlyDay, monthlyHour }) &&
        (await redisClient.set(markerKey, requestId, {
          NX: true,
          EX: MONTHLY_MARKER_TTL_SECONDS,
        })) === 'OK'
      const cadence = monthly ? 'monthly' : 'daily'
      try {
        const request = buildDecisionCycleRequest({
          apiInternalUrl,
          requestId,
          cadence,
          ...(privateAccessToken ? { privateAccessToken } : {}),
        })
        const response = await fetchImpl(request.url, { ...request.init, signal })
        if (!response.ok) {
          throw new Error(`DECISION_CYCLE_HTTP_${response.status}`)
        }
        const body = (await response.json().catch(() => null)) as {
          status?: string
          episodeId?: string
        } | null
        log({
          level: 'info',
          msg: 'worker decision cycle completed',
          requestId,
          cadence,
          outcome: body?.status ?? 'unknown',
        })
        return { status: 'completed' as const, cadence, outcome: body?.status ?? null, requestId }
      } catch (error) {
        if (monthly) {
          // Let the next tick retry the monthly cycle (only this run's marker is removed).
          await redisClient
            .eval(REDIS_LOCK_RELEASE_SCRIPT, { keys: [markerKey], arguments: [requestId] })
            .catch(() => undefined)
        }
        log({
          level: 'error',
          msg: 'worker decision cycle failed',
          requestId,
          cadence,
          errMessage: toSafeErrorMessage(error),
        })
        return {
          status: 'failed' as const,
          cadence,
          requestId,
          errorMessage: toSafeErrorMessage(error),
        }
      }
    }
  )
  if (outcome.status === 'skipped') {
    log({
      level: 'warn',
      msg: 'worker decision cycle skipped because another run is active',
      requestId,
    })
    return { status: 'skipped' as const, requestId }
  }
  return outcome.value
}

export const startDecisionCycleScheduler = ({
  enabled,
  intervalMs,
  trigger,
  log,
  setIntervalFn = setInterval,
}: {
  enabled: boolean
  intervalMs: number
  trigger: () => Promise<unknown>
  log: SchedulerLogger
  setIntervalFn?: IntervalScheduler
}) => {
  if (!enabled) {
    log({
      level: 'warn',
      msg: 'worker decision cycle scheduler disabled',
      reason: 'DECISION_CYCLE_ENABLED=false',
    })
    return null
  }
  const timer = setIntervalFn(() => {
    void trigger()
  }, intervalMs)
  log({
    level: 'info',
    msg: 'worker decision cycle scheduler started',
    schedulerIntervalMs: intervalMs,
  })
  return timer
}
