import { Clock, Context, Data, Duration, Effect } from 'effect'
import { ConsoApiClient } from './provider/conso-api-client'
import type { HomeProviderError, HomeProviderErrorCode } from './provider/errors'
import type {
  DayRange,
  NormalizedDailyReading,
  NormalizedLoadCurveInterval,
} from './provider/normalize'
import { addDays, type IsoDay, parisMinuteOfDay, parisToday } from './time'

/**
 * Electricity sync: planning and reconciliation are pure functions; the run
 * itself is an Effect program over two services (the provider client and a
 * storage port implemented by the worker). Calls are sequential with a pause
 * between them: Conso API is a free service with a quota shared by all users.
 */

export type SyncTrigger = 'backfill' | 'daily' | 'retry' | 'manual'
export type SyncRunStatus = 'succeeded' | 'partial' | 'failed' | 'skipped'

export type HomeSyncSettings = {
  /** Days of daily history to fetch on the first run (Enedis keeps at most about 36 months). */
  readonly backfillDays: number
  /** Days re-read on every incremental run to catch late corrections. */
  readonly reconciliationDays: number
  /** Days per daily-consumption request. */
  readonly chunkDays: number
  readonly loadCurveEnabled: boolean
  /** Load curve window re-read each run (Enedis serves at most 7 days per call). */
  readonly loadCurveDays: number
  readonly pauseBetweenCallsMs: number
}

export const DEFAULT_HOME_SYNC_SETTINGS: HomeSyncSettings = {
  backfillDays: 730,
  reconciliationDays: 14,
  chunkDays: 180,
  loadCurveEnabled: false,
  loadCurveDays: 7,
  pauseBetweenCallsMs: 1_500,
}

export const MAX_BACKFILL_DAYS = 1_095
export const MAX_LOAD_CURVE_DAYS_PER_CALL = 7

export type StoredCoverage = {
  readonly latestDay: IsoDay | null
  readonly backfillCompleted: boolean
}

/** Splits `[start, end)` into chunks of at most `chunkDays`, newest first. */
export const chunkRangeNewestFirst = (range: DayRange, chunkDays: number): DayRange[] => {
  const chunks: DayRange[] = []
  const size = Math.max(1, Math.floor(chunkDays))
  let end = range.end
  while (end > range.start) {
    const candidate = addDays(end, -size)
    const start = candidate < range.start ? range.start : candidate
    chunks.push({ start, end })
    end = start
  }
  return chunks
}

/**
 * Daily ranges to request. First run: the backfill window. Later runs: from the
 * day after the latest stored day, never shorter than the reconciliation window.
 * The end is always today (exclusive): today is never published before D+1.
 */
export const planDailyRanges = ({
  today,
  coverage,
  settings,
}: {
  today: IsoDay
  coverage: StoredCoverage
  settings: HomeSyncSettings
}): { kind: 'backfill' | 'incremental'; ranges: DayRange[] } => {
  if (!coverage.backfillCompleted || coverage.latestDay === null) {
    const days = Math.min(Math.max(1, settings.backfillDays), MAX_BACKFILL_DAYS)
    return {
      kind: 'backfill',
      ranges: chunkRangeNewestFirst(
        { start: addDays(today, -days), end: today },
        settings.chunkDays
      ),
    }
  }
  const reconcileFrom = addDays(today, -Math.max(1, settings.reconciliationDays))
  const resumeFrom = addDays(coverage.latestDay, 1)
  const start = resumeFrom < reconcileFrom ? resumeFrom : reconcileFrom
  const floor = addDays(today, -MAX_BACKFILL_DAYS)
  return {
    kind: 'incremental',
    ranges: chunkRangeNewestFirst(
      { start: start < floor ? floor : start, end: today },
      settings.chunkDays
    ),
  }
}

export type ExistingDailyReading = {
  readonly day: IsoDay
  readonly energyWh: number
  readonly revision: number
}

export type DailyReadingDiff = {
  readonly inserts: NormalizedDailyReading[]
  /** Changed values: stored with `revision + 1`, the previous value kept in history. */
  readonly corrections: Array<
    NormalizedDailyReading & { previousWh: number; previousRevision: number }
  >
  readonly unchanged: number
}

export const diffDailyReadings = (
  existing: readonly ExistingDailyReading[],
  incoming: readonly NormalizedDailyReading[]
): DailyReadingDiff => {
  const byDay = new Map(existing.map(row => [row.day, row]))
  const inserts: NormalizedDailyReading[] = []
  const corrections: DailyReadingDiff['corrections'] = []
  let unchanged = 0
  for (const reading of incoming) {
    const current = byDay.get(reading.day)
    if (!current) inserts.push(reading)
    else if (current.energyWh === reading.energyWh) unchanged += 1
    else
      corrections.push({
        ...reading,
        previousWh: current.energyWh,
        previousRevision: current.revision,
      })
  }
  return { inserts, corrections, unchanged }
}

export type UpsertCounts = {
  readonly inserted: number
  readonly corrected: number
  readonly unchanged: number
}

export class HomeStoreError extends Data.TaggedError('HomeStoreError')<{
  readonly operation: string
  readonly message: string
  readonly cause?: unknown
}> {}

export type SyncRunSummary = {
  readonly trigger: SyncTrigger
  /** x-request-id style correlation id of the run. */
  readonly requestId: string | null
  readonly status: SyncRunStatus
  readonly startedAt: string
  readonly finishedAt: string
  readonly rangeStart: IsoDay | null
  readonly rangeEnd: IsoDay | null
  readonly requestCount: number
  readonly daysInserted: number
  readonly daysCorrected: number
  readonly curveIntervalsUpserted: number
  readonly latestDay: IsoDay | null
  /** Expected days still missing at the end of the run (yesterday not yet published, gaps). */
  readonly missingRecentDays: IsoDay[]
  readonly errorCode: HomeProviderErrorCode | null
  readonly backfillCompleted: boolean
  /** Provider call behind `errorCode` (logged only: the run table has no column for it). */
  readonly failedOperation?: 'daily' | 'curve' | null
  /** Oldest daily reading stored by this run; the history start when the backfill met it. */
  readonly earliestDay?: IsoDay | null
  /** Enedis refused the load curve (400): hourly collection is probably not enabled there. */
  readonly loadCurveUnavailable?: boolean
}

export interface HomeEnergyStoreShape {
  readonly readCoverage: () => Effect.Effect<StoredCoverage, HomeStoreError>
  readonly upsertDailyReadings: (input: {
    readonly readings: readonly NormalizedDailyReading[]
    readonly fetchedAt: Date
  }) => Effect.Effect<UpsertCounts, HomeStoreError>
  readonly upsertLoadCurve: (input: {
    readonly intervals: readonly NormalizedLoadCurveInterval[]
    readonly fetchedAt: Date
  }) => Effect.Effect<UpsertCounts, HomeStoreError>
  readonly recordRun: (summary: SyncRunSummary) => Effect.Effect<void, HomeStoreError>
}

export class HomeEnergyStore extends Context.Tag('@finance-os/home/HomeEnergyStore')<
  HomeEnergyStore,
  HomeEnergyStoreShape
>() {}

const STOP_RUN: ReadonlySet<HomeProviderErrorCode> = new Set([
  'RateLimited',
  'UpstreamUnavailable',
  'ConsentExpired',
  'ConsentRevoked',
  'InvalidCredentials',
  'InvalidConfiguration',
  'SchemaChanged',
])

export const runHomeEnergySync = ({
  trigger,
  settings,
  requestId,
}: {
  trigger: SyncTrigger
  settings: HomeSyncSettings
  requestId?: string
}): Effect.Effect<SyncRunSummary, HomeStoreError, ConsoApiClient | HomeEnergyStore> =>
  Effect.gen(function* () {
    const client = yield* ConsoApiClient
    const store = yield* HomeEnergyStore
    const startedMs = yield* Clock.currentTimeMillis
    const today = parisToday(startedMs)
    const coverage = yield* store.readCoverage()
    const plan = planDailyRanges({ today, coverage, settings })

    let requestCount = 0
    let daysInserted = 0
    let daysCorrected = 0
    let curveIntervalsUpserted = 0
    let errorCode: HomeProviderErrorCode | null = null
    let backfillCompleted = coverage.backfillCompleted
    let latestDay = coverage.latestDay
    let failedOperation: SyncRunSummary['failedOperation'] = null
    let earliestDay: IsoDay | null = null
    let loadCurveUnavailable = false
    let succeededChunks = 0
    const absent = new Set<IsoDay>()

    const pause = Effect.sleep(Duration.millis(settings.pauseBetweenCallsMs))

    for (const [index, range] of plan.ranges.entries()) {
      if (index > 0) yield* pause
      requestCount += 1
      const result = yield* Effect.either(client.dailyConsumption(range))
      if (result._tag === 'Left') {
        const error: HomeProviderError = result.left
        // Enedis answers 400 (not a "no data" 404) for a chunk older than the history it keeps.
        // After a chunk that succeeded, that is the start of the history, not a bad configuration.
        if (
          plan.kind === 'backfill' &&
          succeededChunks > 0 &&
          error._tag === 'InvalidConfiguration' &&
          error.status === 400
        ) {
          backfillCompleted = true
          break
        }
        if (error._tag === 'MissingHistory') {
          // Older than the meter history: the backfill reached the beginning.
          if (plan.kind === 'backfill') backfillCompleted = true
          break
        }
        if (error._tag === 'NotYetPublished') {
          for (let day = range.start; day < range.end; day = addDays(day, 1)) absent.add(day)
          continue
        }
        errorCode = error._tag
        failedOperation = 'daily'
        if (STOP_RUN.has(error._tag)) break
        continue
      }
      const fetchedAt = new Date(yield* Clock.currentTimeMillis)
      const counts = yield* store.upsertDailyReadings({
        readings: result.right.readings,
        fetchedAt,
      })
      succeededChunks += 1
      daysInserted += counts.inserted
      daysCorrected += counts.corrected
      for (const day of result.right.absentDays) absent.add(day)
      const oldest = result.right.readings[0]?.day
      if (oldest && (earliestDay === null || oldest < earliestDay)) earliestDay = oldest
      const newest = result.right.readings.at(-1)?.day
      if (newest && (latestDay === null || newest > latestDay)) latestDay = newest
    }

    if (plan.kind === 'backfill' && errorCode === null) backfillCompleted = true

    if (settings.loadCurveEnabled && errorCode === null) {
      const days = Math.min(Math.max(1, settings.loadCurveDays), MAX_LOAD_CURVE_DAYS_PER_CALL)
      if (requestCount > 0) yield* pause
      requestCount += 1
      const curve = yield* Effect.either(
        client.loadCurve({ start: addDays(today, -days), end: today })
      )
      if (curve._tag === 'Right') {
        const fetchedAt = new Date(yield* Clock.currentTimeMillis)
        const counts = yield* store.upsertLoadCurve({ intervals: curve.right.intervals, fetchedAt })
        curveIntervalsUpserted = counts.inserted + counts.corrected
      } else if (curve.left._tag === 'InvalidConfiguration' && curve.left.status === 400) {
        // Not a configuration fault: the load curve is not served for this meter (hourly
        // collection not enabled). Daily data stays authoritative and the run is not an error.
        loadCurveUnavailable = true
      } else if (curve.left._tag !== 'NotYetPublished' && curve.left._tag !== 'MissingHistory') {
        errorCode = curve.left._tag
        failedOperation = 'curve'
      }
    }

    const recentFloor = addDays(today, -settings.reconciliationDays)
    const missingRecentDays = [...absent].filter(day => day >= recentFloor).sort()

    const status: SyncRunStatus =
      errorCode !== null
        ? daysInserted + daysCorrected > 0
          ? 'partial'
          : 'failed'
        : missingRecentDays.length > 0
          ? 'partial'
          : 'succeeded'

    const finishedMs = yield* Clock.currentTimeMillis
    const firstRange = plan.ranges.at(-1)
    const lastRange = plan.ranges[0]
    const summary: SyncRunSummary = {
      trigger: plan.kind === 'backfill' && trigger !== 'manual' ? 'backfill' : trigger,
      requestId: requestId ?? null,
      status,
      startedAt: new Date(startedMs).toISOString(),
      finishedAt: new Date(finishedMs).toISOString(),
      rangeStart: firstRange?.start ?? null,
      rangeEnd: lastRange?.end ?? null,
      requestCount,
      daysInserted,
      daysCorrected,
      curveIntervalsUpserted,
      latestDay,
      missingRecentDays,
      errorCode,
      backfillCompleted,
      failedOperation,
      earliestDay,
      loadCurveUnavailable,
    }
    yield* store.recordRun(summary)
    return summary
  })

/* ---------------------------------------------------------------- schedule */

export type ScheduleState = {
  /** Last run attempt (any trigger). */
  readonly lastAttemptAt: Date | null
  readonly latestDay: IsoDay | null
  readonly backfillCompleted: boolean
  /** Owner refresh request not yet served. */
  readonly manualRequestedAt: Date | null
  /** Error code of the last run when it requires an owner action. */
  readonly blockingErrorCode: HomeProviderErrorCode | null
}

/**
 * Stable minute in [0, 240) derived from a key: the morning call lands at an
 * irregular minute between 06:00 and 10:00, as the Conso API asks.
 */
export const slotMinuteFor = (key: string) => {
  let hash = 2_166_136_261
  for (const char of key) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 16_777_619) >>> 0
  }
  return hash % 240
}

export type DueDecision = { due: false } | { due: true; trigger: SyncTrigger }

const MORNING_START_MINUTE = 6 * 60
const AFTERNOON_START_MINUTE = 14 * 60

export const decideSyncDue = ({
  nowMs,
  state,
  slotMinute,
}: {
  nowMs: number
  state: ScheduleState
  slotMinute: number
}): DueDecision => {
  const lastAttempt = state.lastAttemptAt?.getTime() ?? null
  if (
    state.manualRequestedAt &&
    (lastAttempt === null || state.manualRequestedAt.getTime() > lastAttempt)
  ) {
    return { due: true, trigger: 'manual' }
  }
  // Credentials, consent or configuration need the owner: never hammer the shared service.
  if (state.blockingErrorCode !== null) return { due: false }

  const today = parisToday(nowMs)
  const minute = parisMinuteOfDay(nowMs)
  const attemptedToday = lastAttempt !== null && parisToday(lastAttempt) === today
  const attemptMinute = lastAttempt !== null && attemptedToday ? parisMinuteOfDay(lastAttempt) : -1

  if (!state.backfillCompleted) {
    return attemptedToday ? { due: false } : { due: true, trigger: 'backfill' }
  }

  const morning = MORNING_START_MINUTE + slotMinute
  if (minute >= morning && attemptMinute < morning) {
    return { due: true, trigger: 'daily' }
  }

  const yesterday = addDays(today, -1)
  const afternoon = AFTERNOON_START_MINUTE + (slotMinute % 60)
  const stillMissing = state.latestDay === null || state.latestDay < yesterday
  if (stillMissing && minute >= afternoon && attemptMinute < afternoon) {
    return { due: true, trigger: 'retry' }
  }
  return { due: false }
}

/* ---------------------------------------------------------- manual refresh */

export type ManualRefreshDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false
      readonly reason: 'cooldown' | 'pending'
      readonly nextAllowedAt: string | null
    }

/** Owner refresh throttle: one pending request at a time, then a cooldown. */
export const evaluateManualRefresh = ({
  nowMs,
  lastManualRequestAt,
  lastAttemptAt,
  cooldownMs,
}: {
  nowMs: number
  lastManualRequestAt: Date | null
  lastAttemptAt: Date | null
  cooldownMs: number
}): ManualRefreshDecision => {
  if (lastManualRequestAt === null) return { allowed: true }
  const requested = lastManualRequestAt.getTime()
  if (lastAttemptAt === null || lastAttemptAt.getTime() < requested) {
    return { allowed: false, reason: 'pending', nextAllowedAt: null }
  }
  const next = requested + cooldownMs
  return nowMs >= next
    ? { allowed: true }
    : { allowed: false, reason: 'cooldown', nextAllowedAt: new Date(next).toISOString() }
}
