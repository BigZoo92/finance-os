import { createHash, randomUUID } from 'node:crypto'
import {
  ConsoApiClientLive,
  type ConsoApiConfig,
  type FetchLike,
  readTokenExpiry,
} from '@finance-os/home/provider'
import {
  requiresOwnerAction,
  type HomeProviderErrorCode,
  HOME_PROVIDER_ERROR_CODES,
} from '@finance-os/home/provider'
import {
  decideSyncDue,
  HomeEnergyStore,
  type HomeSyncSettings,
  runHomeEnergySync,
  slotMinuteFor,
  type SyncRunSummary,
} from '@finance-os/home/sync'
import { Clock, Effect, Layer } from 'effect'
import type { HomeConfigState, HomeEnergyRepository } from './repository'

/**
 * Maison electricity job. A light timer asks `tick()` every few minutes; the
 * tick decides from stored state whether a call is due (morning slot,
 * afternoon retry, backfill, owner request) and runs the Effect sync under a
 * Redis lock. Without credentials it only records `configured: false` and
 * never touches the provider.
 */

export const HOME_ENERGY_LOCK_KEY = 'home:energy:sync:lock'
export const HOME_ENERGY_LOCK_TTL_SECONDS = 15 * 60

export type HomeEnergyEnv = {
  HOME_ENERGY_SYNC_ENABLED: boolean
  HOME_CONSO_API_BASE_URL: string
  HOME_CONSO_API_TOKEN?: string | undefined
  HOME_CONSO_API_PRM?: string | undefined
  HOME_CONSO_API_USER_AGENT: string
  HOME_CONSO_API_TIMEOUT_MS: number
  HOME_LOAD_CURVE_ENABLED: boolean
  HOME_BACKFILL_DAYS: number
  HOME_RECONCILIATION_DAYS: number
  HOME_SYNC_TICK_MS: number
}

type Log = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

/** Runs `fn` under the distributed lock, or reports that another worker holds it. */
export type LockRunner = <T>(
  fn: (lease: { signal: AbortSignal }) => Promise<T>
) => Promise<{ status: 'completed'; value: T } | { status: 'skipped' }>

export type HomeTickOutcome =
  | { status: 'disabled' | 'not_configured' | 'idle' | 'locked' }
  | { status: 'ran'; summary: SyncRunSummary }
  | { status: 'error'; message: string }

/** Truncated SHA-256 of the PRM: stable meter identity without storing the PRM. */
export const meterKeyFor = (prm: string) =>
  createHash('sha256').update(`prm:${prm}`).digest('hex').slice(0, 24)

export const resolveHomeConfig = (
  env: HomeEnergyEnv
): HomeConfigState & { client: ConsoApiConfig | null } => {
  const token = env.HOME_CONSO_API_TOKEN
  const prm = env.HOME_CONSO_API_PRM
  const configured = Boolean(token && prm)
  return {
    enabled: env.HOME_ENERGY_SYNC_ENABLED,
    configured,
    loadCurveEnabled: env.HOME_LOAD_CURVE_ENABLED,
    meterKey: prm ? meterKeyFor(prm) : null,
    consentExpiresAt: token ? readTokenExpiry(token) : null,
    client:
      token && prm
        ? {
            baseUrl: env.HOME_CONSO_API_BASE_URL,
            token,
            prm,
            userAgent: env.HOME_CONSO_API_USER_AGENT,
            timeoutMs: env.HOME_CONSO_API_TIMEOUT_MS,
          }
        : null,
  }
}

const isErrorCode = (value: string | null): value is HomeProviderErrorCode =>
  value !== null && (HOME_PROVIDER_ERROR_CODES as readonly string[]).includes(value)

/** Runs an effect on a clock whose current time is `now`; sleeping still uses the real clock. */
const withInjectedClock =
  (now: () => number) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.clockWith(base => {
      const clock: Clock.Clock = {
        [Clock.ClockTypeId]: Clock.ClockTypeId,
        unsafeCurrentTimeMillis: () => now(),
        currentTimeMillis: Effect.sync(() => now()),
        unsafeCurrentTimeNanos: () => BigInt(now()) * 1_000_000n,
        currentTimeNanos: Effect.sync(() => BigInt(now()) * 1_000_000n),
        sleep: duration => base.sleep(duration),
      }
      return Effect.withClock(effect, clock)
    })

export const createHomeEnergyJob = ({
  env,
  repository,
  withLock,
  log,
  fetchImpl,
  onRun,
  now = () => Date.now(),
  pauseBetweenCallsMs = 1_500,
}: {
  env: HomeEnergyEnv
  repository: HomeEnergyRepository
  withLock: LockRunner
  log: Log
  fetchImpl?: FetchLike
  /** Called once per finished provider run (reliability reporting); never awaited. */
  onRun?: (summary: SyncRunSummary) => void
  now?: () => number
  pauseBetweenCallsMs?: number
}) => {
  const config = resolveHomeConfig(env)
  const settings: HomeSyncSettings = {
    backfillDays: env.HOME_BACKFILL_DAYS,
    reconciliationDays: env.HOME_RECONCILIATION_DAYS,
    chunkDays: 180,
    loadCurveEnabled: env.HOME_LOAD_CURVE_ENABLED,
    loadCurveDays: 7,
    pauseBetweenCallsMs,
  }
  let configSaved = false

  const tick = async (): Promise<HomeTickOutcome> => {
    try {
      if (!configSaved) {
        await repository.saveConfigState(config, new Date(now()))
        configSaved = true
      }
      if (!config.enabled) return { status: 'disabled' }
      if (!config.client || !config.meterKey) return { status: 'not_configured' }
      const meterKey = config.meterKey
      const client = config.client

      const state = await repository.readProviderState()
      const lastErrorCode = state?.lastErrorCode ?? null
      const decision = decideSyncDue({
        nowMs: now(),
        slotMinute: slotMinuteFor(meterKey),
        state: {
          lastAttemptAt: state?.lastAttemptAt ?? null,
          latestDay: state?.latestDay ?? null,
          backfillCompleted: state?.backfillCompletedAt != null && state.meterKey === meterKey,
          manualRequestedAt: state?.manualRequestedAt ?? null,
          blockingErrorCode:
            isErrorCode(lastErrorCode) && requiresOwnerAction(lastErrorCode) ? lastErrorCode : null,
        },
      })
      if (!decision.due) return { status: 'idle' }

      const requestId = `wrk-home-${randomUUID()}`
      const outcome = await withLock(async ({ signal }) => {
        const program = runHomeEnergySync({ trigger: decision.trigger, settings, requestId }).pipe(
          Effect.provide(
            Layer.merge(
              ConsoApiClientLive(client, fetchImpl),
              Layer.succeed(HomeEnergyStore, repository.store(meterKey))
            )
          ),
          // One clock for the schedule and the sync: run timestamps must agree with `now`.
          withInjectedClock(now)
        )
        return Effect.runPromise(program, { signal })
      })
      if (outcome.status === 'skipped') return { status: 'locked' }

      const summary = outcome.value
      onRun?.(summary)
      log({
        level: summary.status === 'failed' ? 'warn' : 'info',
        msg: 'home energy sync finished',
        requestId,
        trigger: summary.trigger,
        syncStatus: summary.status,
        requestCount: summary.requestCount,
        daysInserted: summary.daysInserted,
        daysCorrected: summary.daysCorrected,
        curveIntervalsUpserted: summary.curveIntervalsUpserted,
        latestDay: summary.latestDay,
        missingRecentDays: summary.missingRecentDays.length,
        errorCode: summary.errorCode,
        // Which provider call failed, and where the available history starts (no secrets).
        failedOperation: summary.failedOperation,
        earliestDay: summary.earliestDay,
        loadCurveUnavailable: summary.loadCurveUnavailable,
      })
      return { status: 'ran', summary }
    } catch (error) {
      // Storage failures (database down) stay isolated: logged without payloads, retried next tick.
      const message = error instanceof Error ? error.name : 'unknown error'
      log({ level: 'error', msg: 'home energy tick failed', errName: message })
      return { status: 'error', message }
    }
  }

  return { config, tick }
}

export const startHomeEnergyScheduler = ({
  job,
  intervalMs,
  log,
  setIntervalImpl = setInterval,
}: {
  job: { tick: () => Promise<HomeTickOutcome>; config: HomeConfigState }
  intervalMs: number
  log: Log
  setIntervalImpl?: (handler: () => void, ms: number) => ReturnType<typeof setInterval>
}) => {
  let running = false
  const run = () => {
    if (running) return
    running = true
    void job.tick().finally(() => {
      running = false
    })
  }
  log({
    level: 'info',
    msg: 'worker home energy scheduler started',
    enabled: job.config.enabled,
    configured: job.config.configured,
    loadCurveEnabled: job.config.loadCurveEnabled,
    intervalMs,
  })
  run()
  const timer = setIntervalImpl(run, intervalMs)
  return { stop: () => clearInterval(timer) }
}
