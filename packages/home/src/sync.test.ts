import { describe, expect, it } from 'bun:test'
import { Duration, Effect, Fiber, Layer, TestClock, TestContext } from 'effect'
import { ConsoApiClient, type ConsoApiClientShape } from './provider/conso-api-client'
import {
  InvalidConfiguration,
  MissingHistory,
  type NotYetPublished,
  RateLimited,
} from './provider/errors'
import type { DayRange, NormalizedDailyReading } from './provider/normalize'
import {
  chunkRangeNewestFirst,
  DEFAULT_HOME_SYNC_SETTINGS,
  decideSyncDue,
  diffDailyReadings,
  evaluateManualRefresh,
  HomeEnergyStore,
  type HomeEnergyStoreShape,
  type HomeSyncSettings,
  planDailyRanges,
  runHomeEnergySync,
  type SyncRunSummary,
} from './sync'
import { addDays, enumerateDays } from './time'

const NOW = Date.parse('2026-12-07T08:30:00Z') // 09:30 in Paris

/* In-memory store mirroring the worker repository semantics (unique day, revision on change). */
const memoryStore = () => {
  const rows = new Map<string, { energyWh: number; revision: number }>()
  const history: Array<{ day: string; energyWh: number; revision: number }> = []
  const runs: SyncRunSummary[] = []
  let backfillCompleted = false
  const store: HomeEnergyStoreShape = {
    readCoverage: () =>
      Effect.sync(() => ({
        latestDay: [...rows.keys()].sort().at(-1) ?? null,
        backfillCompleted,
      })),
    upsertDailyReadings: ({ readings }) =>
      Effect.sync(() => {
        const existing = readings.flatMap(r => {
          const row = rows.get(r.day)
          return row ? [{ day: r.day, ...row }] : []
        })
        const diff = diffDailyReadings(existing, readings)
        for (const r of diff.inserts) rows.set(r.day, { energyWh: r.energyWh, revision: 1 })
        for (const c of diff.corrections) {
          history.push({ day: c.day, energyWh: c.previousWh, revision: c.previousRevision })
          rows.set(c.day, { energyWh: c.energyWh, revision: c.previousRevision + 1 })
        }
        return {
          inserted: diff.inserts.length,
          corrected: diff.corrections.length,
          unchanged: diff.unchanged,
        }
      }),
    upsertLoadCurve: ({ intervals }) =>
      Effect.succeed({ inserted: intervals.length, corrected: 0, unchanged: 0 }),
    recordRun: summary =>
      Effect.sync(() => {
        runs.push(summary)
        backfillCompleted = summary.backfillCompleted
      }),
  }
  return { store, rows, history, runs }
}

type DailyBehaviour = (
  range: DayRange
) => Effect.Effect<
  { readings: NormalizedDailyReading[]; absentDays: string[]; anomalies: string[] },
  MissingHistory | NotYetPublished | RateLimited | InvalidConfiguration
>

/** Upstream that has data up to `lastPublished` (inclusive) and since `firstDay`. */
const upstream = (
  values: (day: string) => number,
  lastPublished: string,
  firstDay = '2000-01-01'
) => {
  const calls: DayRange[] = []
  const daily: DailyBehaviour = range =>
    Effect.gen(function* () {
      calls.push(range)
      if (range.end <= firstDay)
        return yield* Effect.fail(new MissingHistory({ message: 'too old' }))
      const days = enumerateDays(range.start, range.end)
      return {
        readings: days
          .filter(d => d <= lastPublished && d >= firstDay)
          .map(day => ({ day, energyWh: values(day) })),
        absentDays: days.filter(d => d > lastPublished),
        anomalies: [],
      }
    })
  return { calls, daily }
}

const clientLayer = (
  daily: DailyBehaviour,
  curveCalls: DayRange[] = [],
  curve?: ConsoApiClientShape['loadCurve']
) =>
  Layer.succeed(ConsoApiClient, {
    dailyConsumption: daily,
    loadCurve:
      curve ??
      (range => {
        curveCalls.push(range)
        return Effect.succeed({ intervals: [], anomalies: [] })
      }),
  } satisfies ConsoApiClientShape)

const settings: HomeSyncSettings = { ...DEFAULT_HOME_SYNC_SETTINGS, pauseBetweenCallsMs: 0 }

const run = (
  daily: DailyBehaviour,
  store: HomeEnergyStoreShape,
  overrides: Partial<HomeSyncSettings> = {},
  curveCalls: DayRange[] = [],
  curve?: ConsoApiClientShape['loadCurve']
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW)
      return yield* runHomeEnergySync({ trigger: 'daily', settings: { ...settings, ...overrides } })
    }).pipe(
      Effect.provide(
        Layer.merge(clientLayer(daily, curveCalls, curve), Layer.succeed(HomeEnergyStore, store))
      ),
      Effect.provide(TestContext.TestContext)
    )
  )

describe('planning', () => {
  it('chunks the backfill newest first with an exclusive end of today', () => {
    const plan = planDailyRanges({
      today: '2026-12-07',
      coverage: { latestDay: null, backfillCompleted: false },
      settings: DEFAULT_HOME_SYNC_SETTINGS,
    })
    expect(plan.kind).toBe('backfill')
    expect(plan.ranges).toHaveLength(5)
    expect(plan.ranges[0]).toEqual({ start: '2026-06-10', end: '2026-12-07' })
    expect(plan.ranges.at(-1)?.start).toBe(addDays('2026-12-07', -730))
  })

  it('re-reads the reconciliation window on incremental runs and resumes after a gap', () => {
    const recent = planDailyRanges({
      today: '2026-12-07',
      coverage: { latestDay: '2026-12-05', backfillCompleted: true },
      settings: DEFAULT_HOME_SYNC_SETTINGS,
    })
    expect(recent).toEqual({
      kind: 'incremental',
      ranges: [{ start: '2026-11-23', end: '2026-12-07' }],
    })
    const gap = planDailyRanges({
      today: '2026-12-07',
      coverage: { latestDay: '2026-09-01', backfillCompleted: true },
      settings: DEFAULT_HOME_SYNC_SETTINGS,
    })
    expect(gap.ranges.at(-1)?.start).toBe('2026-09-02')
  })

  it('chunks exactly', () => {
    expect(chunkRangeNewestFirst({ start: '2026-01-01', end: '2026-01-11' }, 4)).toEqual([
      { start: '2026-01-07', end: '2026-01-11' },
      { start: '2026-01-03', end: '2026-01-07' },
      { start: '2026-01-01', end: '2026-01-03' },
    ])
  })

  it('diffs readings into inserts, corrections and unchanged days', () => {
    const diff = diffDailyReadings(
      [
        { day: '2026-12-01', energyWh: 100, revision: 1 },
        { day: '2026-12-02', energyWh: 200, revision: 2 },
      ],
      [
        { day: '2026-12-01', energyWh: 100 },
        { day: '2026-12-02', energyWh: 210 },
        { day: '2026-12-03', energyWh: 300 },
      ]
    )
    expect(diff.unchanged).toBe(1)
    expect(diff.inserts).toEqual([{ day: '2026-12-03', energyWh: 300 }])
    expect(diff.corrections).toEqual([
      { day: '2026-12-02', energyWh: 210, previousWh: 200, previousRevision: 2 },
    ])
  })
})

describe('runHomeEnergySync', () => {
  it('backfills, then a second run is idempotent', async () => {
    const memory = memoryStore()
    const source = upstream(() => 10_000, '2026-12-06')
    const first = await run(source.daily, memory.store)
    expect(first.trigger).toBe('backfill')
    expect(first.status).toBe('succeeded')
    expect(first.daysInserted).toBe(730)
    expect(first.requestCount).toBe(5)
    expect(first.backfillCompleted).toBe(true)

    const second = await run(source.daily, memory.store)
    expect(second.trigger).toBe('daily')
    expect(second.requestCount).toBe(1)
    expect(second.daysInserted).toBe(0)
    expect(second.daysCorrected).toBe(0)
    expect(memory.rows.size).toBe(730)
  })

  it('records a late correction as a new revision and keeps the previous value', async () => {
    const memory = memoryStore()
    let corrected = false
    const source = upstream(
      day => (corrected && day === '2026-12-01' ? 12_345 : 10_000),
      '2026-12-06'
    )
    await run(source.daily, memory.store)
    corrected = true
    const summary = await run(source.daily, memory.store)
    expect(summary.daysCorrected).toBe(1)
    expect(memory.rows.get('2026-12-01')).toEqual({ energyWh: 12_345, revision: 2 })
    expect(memory.history).toEqual([{ day: '2026-12-01', energyWh: 10_000, revision: 1 }])
  })

  it('stops the backfill at the beginning of the meter history', async () => {
    const memory = memoryStore()
    const source = upstream(() => 5_000, '2026-12-06', '2026-01-01')
    const summary = await run(source.daily, memory.store)
    expect(summary.backfillCompleted).toBe(true)
    expect(summary.errorCode).toBeNull()
    expect(source.calls.length).toBeLessThan(5)
    expect([...memory.rows.keys()].sort()[0]).toBe('2026-01-01')
  })

  describe('Enedis 400 (bad request)', () => {
    const badRequest = () =>
      new InvalidConfiguration({ message: 'request rejected (400)', status: 400 })

    it('a 400 on a backfill chunk older than a successful one is the start of the history', async () => {
      const memory = memoryStore()
      const source = upstream(() => 5_000, '2026-12-06', '2026-11-01')
      const daily: DailyBehaviour = range =>
        range.end <= '2026-11-01' ? Effect.fail(badRequest()) : source.daily(range)
      const summary = await run(daily, memory.store)
      expect(summary.status).toBe('succeeded')
      expect(summary.errorCode).toBeNull()
      expect(summary.backfillCompleted).toBe(true)
      expect(summary.earliestDay).toBe('2026-11-01')
      expect(summary.daysInserted).toBeGreaterThan(0)
      expect(summary.failedOperation).toBeNull()
    })

    it('daily syncs are scheduled after a backfill that stopped at the history start', async () => {
      const memory = memoryStore()
      const source = upstream(() => 5_000, '2026-12-06', '2026-11-01')
      const summary = await run(
        range => (range.end <= '2026-11-01' ? Effect.fail(badRequest()) : source.daily(range)),
        memory.store
      )
      expect(
        decideSyncDue({
          nowMs: Date.parse('2026-12-08T08:30:00Z'),
          state: {
            lastAttemptAt: new Date(NOW),
            latestDay: summary.latestDay,
            backfillCompleted: summary.backfillCompleted,
            manualRequestedAt: null,
            blockingErrorCode: summary.errorCode,
          },
          slotMinute: 0,
        })
      ).toEqual({ due: true, trigger: 'daily' })
    })

    it('a 400 on the very first daily request is still an invalid configuration', async () => {
      const memory = memoryStore()
      const summary = await run(() => Effect.fail(badRequest()), memory.store)
      expect(summary.status).toBe('failed')
      expect(summary.errorCode).toBe('InvalidConfiguration')
      expect(summary.failedOperation).toBe('daily')
      expect(summary.backfillCompleted).toBe(false)
    })

    it('a 400 on the load curve keeps the daily data and marks the curve unavailable', async () => {
      const memory = memoryStore()
      const source = upstream(() => 8_000, '2026-12-06')
      const summary = await run(source.daily, memory.store, { loadCurveEnabled: true }, [], () =>
        Effect.fail(badRequest())
      )
      expect(summary.status).toBe('succeeded')
      expect(summary.errorCode).toBeNull()
      expect(summary.daysInserted).toBe(730)
      expect(summary.loadCurveUnavailable).toBe(true)
      expect(summary.failedOperation).toBeNull()
    })

    it('other load curve errors still fail the run and name the curve operation', async () => {
      const memory = memoryStore()
      const source = upstream(() => 8_000, '2026-12-06')
      const summary = await run(source.daily, memory.store, { loadCurveEnabled: true }, [], () =>
        Effect.fail(new RateLimited({ message: 'quota', reason: 'quota' }))
      )
      expect(summary.errorCode).toBe('RateLimited')
      expect(summary.failedOperation).toBe('curve')
    })
  })

  it('marks the run partial while yesterday is not published yet', async () => {
    const memory = memoryStore()
    const source = upstream(() => 8_000, '2026-12-05')
    const summary = await run(source.daily, memory.store)
    expect(summary.status).toBe('partial')
    expect(summary.missingRecentDays).toEqual(['2026-12-06'])
    expect(summary.latestDay).toBe('2026-12-05')
  })

  it('stops on rate limiting without further calls', async () => {
    const memory = memoryStore()
    const calls: DayRange[] = []
    const summary = await run(range => {
      calls.push(range)
      return Effect.fail(new RateLimited({ message: 'quota', reason: 'quota' }))
    }, memory.store)
    expect(summary.status).toBe('failed')
    expect(summary.errorCode).toBe('RateLimited')
    expect(calls).toHaveLength(1)
    expect(memory.runs).toHaveLength(1)
  })

  it('fetches the load curve only when enabled and within 7 days', async () => {
    const memory = memoryStore()
    const curveCalls: DayRange[] = []
    const source = upstream(() => 8_000, '2026-12-06')
    await run(source.daily, memory.store, { loadCurveEnabled: false }, curveCalls)
    expect(curveCalls).toHaveLength(0)
    await run(source.daily, memory.store, { loadCurveEnabled: true, loadCurveDays: 30 }, curveCalls)
    expect(curveCalls).toEqual([{ start: '2026-11-30', end: '2026-12-07' }])
  })

  it('pauses between provider calls on the Effect clock', async () => {
    const memory = memoryStore()
    const source = upstream(() => 1_000, '2026-12-06')
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW)
        const fiber = yield* Effect.fork(
          runHomeEnergySync({
            trigger: 'daily',
            settings: { ...settings, pauseBetweenCallsMs: 1_500 },
          })
        )
        yield* TestClock.adjust(Duration.millis(1_499))
        const callsBefore = source.calls.length
        yield* TestClock.adjust(Duration.millis(10_000))
        const summary = yield* Fiber.join(fiber)
        return { callsBefore, summary }
      }).pipe(
        Effect.provide(
          Layer.merge(clientLayer(source.daily), Layer.succeed(HomeEnergyStore, memory.store))
        ),
        Effect.provide(TestContext.TestContext)
      )
    )
    expect(outcome.callsBefore).toBe(1)
    expect(outcome.summary.requestCount).toBe(5)
  })
})

describe('schedule', () => {
  const at = (iso: string) => Date.parse(iso)
  const base = {
    lastAttemptAt: null,
    latestDay: '2026-12-05',
    backfillCompleted: true,
    manualRequestedAt: null,
    blockingErrorCode: null,
  }

  it('runs once in the morning slot, retries once in the afternoon when yesterday is missing', () => {
    const slotMinute = 45 // 06:45 Paris
    expect(decideSyncDue({ nowMs: at('2026-12-07T05:30:00Z'), state: base, slotMinute }).due).toBe(
      false
    )
    expect(decideSyncDue({ nowMs: at('2026-12-07T05:50:00Z'), state: base, slotMinute })).toEqual({
      due: true,
      trigger: 'daily',
    })
    const afterMorning = { ...base, lastAttemptAt: new Date(at('2026-12-07T05:50:00Z')) }
    expect(
      decideSyncDue({ nowMs: at('2026-12-07T09:00:00Z'), state: afterMorning, slotMinute }).due
    ).toBe(false)
    expect(
      decideSyncDue({ nowMs: at('2026-12-07T13:50:00Z'), state: afterMorning, slotMinute })
    ).toEqual({
      due: true,
      trigger: 'retry',
    })
    const published = { ...afterMorning, latestDay: '2026-12-06' }
    expect(
      decideSyncDue({ nowMs: at('2026-12-07T13:50:00Z'), state: published, slotMinute }).due
    ).toBe(false)
  })

  it('serves a pending manual request first and waits for the owner on blocking errors', () => {
    const blocked = { ...base, blockingErrorCode: 'ConsentExpired' as const }
    expect(
      decideSyncDue({ nowMs: at('2026-12-07T08:00:00Z'), state: blocked, slotMinute: 0 }).due
    ).toBe(false)
    const manual = { ...blocked, manualRequestedAt: new Date(at('2026-12-07T07:00:00Z')) }
    expect(
      decideSyncDue({ nowMs: at('2026-12-07T08:00:00Z'), state: manual, slotMinute: 0 })
    ).toEqual({
      due: true,
      trigger: 'manual',
    })
  })

  it('throttles manual refresh with a pending state and a cooldown', () => {
    const now = at('2026-12-07T10:00:00Z')
    expect(
      evaluateManualRefresh({
        nowMs: now,
        lastManualRequestAt: null,
        lastAttemptAt: null,
        cooldownMs: 3_600_000,
      })
    ).toEqual({ allowed: true })
    expect(
      evaluateManualRefresh({
        nowMs: now,
        lastManualRequestAt: new Date(at('2026-12-07T09:59:00Z')),
        lastAttemptAt: new Date(at('2026-12-07T06:00:00Z')),
        cooldownMs: 3_600_000,
      })
    ).toEqual({ allowed: false, reason: 'pending', nextAllowedAt: null })
    expect(
      evaluateManualRefresh({
        nowMs: now,
        lastManualRequestAt: new Date(at('2026-12-07T09:30:00Z')),
        lastAttemptAt: new Date(at('2026-12-07T09:31:00Z')),
        cooldownMs: 3_600_000,
      })
    ).toEqual({ allowed: false, reason: 'cooldown', nextAllowedAt: '2026-12-07T10:30:00.000Z' })
  })
})
