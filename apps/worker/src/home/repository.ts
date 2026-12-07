import { type createDbClient, schema } from '@finance-os/db'
import type { NormalizedDailyReading, NormalizedLoadCurveInterval } from '@finance-os/home/provider'
import {
  diffDailyReadings,
  HomeStoreError,
  type HomeEnergyStoreShape,
  type StoredCoverage,
  type SyncRunSummary,
  type UpsertCounts,
} from '@finance-os/home/sync'
import { and, eq, gte, inArray, lte, max, sql } from 'drizzle-orm'
import { Effect } from 'effect'

type Db = ReturnType<typeof createDbClient>['db']

export const HOME_ENERGY_SOURCE = 'conso_api' as const

export type HomeProviderStateRow = typeof schema.homeEnergyProviderState.$inferSelect

export type HomeConfigState = {
  readonly enabled: boolean
  readonly configured: boolean
  readonly loadCurveEnabled: boolean
  readonly meterKey: string | null
  readonly consentExpiresAt: Date | null
}

/** Storage port for the sync program plus the provider-state reads the scheduler needs. */
export interface HomeEnergyRepository {
  readonly store: (meterKey: string) => HomeEnergyStoreShape
  readonly readProviderState: () => Promise<HomeProviderStateRow | null>
  readonly saveConfigState: (state: HomeConfigState, now: Date) => Promise<void>
}

const tryDb = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: cause => new HomeStoreError({ operation, message: `${operation} failed`, cause }),
  })

const CHUNK = 500

const chunks = <T>(items: readonly T[]) => {
  const result: T[][] = []
  for (let index = 0; index < items.length; index += CHUNK)
    result.push(items.slice(index, index + CHUNK))
  return result
}

export const createHomeEnergyRepository = (db: Db): HomeEnergyRepository => {
  const daily = schema.homeEnergyDailyReading
  const revision = schema.homeEnergyDailyRevision
  const curve = schema.homeEnergyLoadCurveInterval
  const state = schema.homeEnergyProviderState

  const readProviderState = async () => {
    const [row] = await db
      .select()
      .from(state)
      .where(eq(state.provider, HOME_ENERGY_SOURCE))
      .limit(1)
    return row ?? null
  }

  const store = (meterKey: string): HomeEnergyStoreShape => {
    const readCoverage = () =>
      tryDb('home.readCoverage', async (): Promise<StoredCoverage> => {
        const [latest] = await db
          .select({ latestDay: max(daily.day) })
          .from(daily)
          .where(and(eq(daily.meterKey, meterKey), eq(daily.source, HOME_ENERGY_SOURCE)))
        const current = await readProviderState()
        return {
          latestDay: latest?.latestDay ?? null,
          // A new PRM (moved house) restarts the backfill.
          backfillCompleted: current?.backfillCompletedAt != null && current.meterKey === meterKey,
        }
      })

    const upsertDailyBatch = async (
      readings: readonly NormalizedDailyReading[],
      fetchedAt: Date
    ) => {
      const existing = await db
        .select({ day: daily.day, energyWh: daily.energyWh, revision: daily.revision })
        .from(daily)
        .where(
          and(
            eq(daily.meterKey, meterKey),
            eq(daily.source, HOME_ENERGY_SOURCE),
            inArray(
              daily.day,
              readings.map(reading => reading.day)
            )
          )
        )
      const diff = diffDailyReadings(existing, readings)
      let inserted = 0
      let corrected = 0
      await db.transaction(async tx => {
        if (diff.inserts.length > 0) {
          const rows = await tx
            .insert(daily)
            .values(
              diff.inserts.map(reading => ({
                meterKey,
                source: HOME_ENERGY_SOURCE,
                day: reading.day,
                energyWh: reading.energyWh,
                revision: 1,
                fetchedAt,
                firstFetchedAt: fetchedAt,
              }))
            )
            // A concurrent run inserted the same day: idempotent, the next run reconciles.
            .onConflictDoNothing({ target: [daily.meterKey, daily.source, daily.day] })
            .returning({ id: daily.id })
          inserted += rows.length
        }
        for (const correction of diff.corrections) {
          const [previous] = await tx
            .select({ fetchedAt: daily.fetchedAt })
            .from(daily)
            .where(
              and(
                eq(daily.meterKey, meterKey),
                eq(daily.source, HOME_ENERGY_SOURCE),
                eq(daily.day, correction.day),
                eq(daily.revision, correction.previousRevision)
              )
            )
          if (!previous) continue
          await tx
            .insert(revision)
            .values({
              meterKey,
              source: HOME_ENERGY_SOURCE,
              day: correction.day,
              revision: correction.previousRevision,
              energyWh: correction.previousWh,
              fetchedAt: previous.fetchedAt,
              supersededAt: fetchedAt,
            })
            .onConflictDoNothing()
          const updated = await tx
            .update(daily)
            .set({
              energyWh: correction.energyWh,
              revision: correction.previousRevision + 1,
              fetchedAt,
              updatedAt: fetchedAt,
            })
            .where(
              and(
                eq(daily.meterKey, meterKey),
                eq(daily.source, HOME_ENERGY_SOURCE),
                eq(daily.day, correction.day),
                // Optimistic guard: only the revision we compared against is replaced.
                eq(daily.revision, correction.previousRevision)
              )
            )
            .returning({ id: daily.id })
          corrected += updated.length
        }
      })
      return { inserted, corrected, unchanged: diff.unchanged }
    }

    const upsertDailyReadings: HomeEnergyStoreShape['upsertDailyReadings'] = ({
      readings,
      fetchedAt,
    }) =>
      tryDb('home.upsertDailyReadings', async (): Promise<UpsertCounts> => {
        const totals = { inserted: 0, corrected: 0, unchanged: 0 }
        for (const batch of chunks(readings)) {
          const counts = await upsertDailyBatch(batch, fetchedAt)
          totals.inserted += counts.inserted
          totals.corrected += counts.corrected
          totals.unchanged += counts.unchanged
        }
        return totals
      })

    const upsertLoadCurve: HomeEnergyStoreShape['upsertLoadCurve'] = ({ intervals, fetchedAt }) =>
      tryDb('home.upsertLoadCurve', async (): Promise<UpsertCounts> => {
        const totals = { inserted: 0, corrected: 0, unchanged: 0 }
        for (const batch of chunks<NormalizedLoadCurveInterval>(intervals)) {
          const first = batch[0]
          const last = batch.at(-1)
          if (!first || !last) continue
          const existing = await db
            .select({ start: curve.intervalStart, power: curve.averagePowerW })
            .from(curve)
            .where(
              and(
                eq(curve.meterKey, meterKey),
                eq(curve.source, HOME_ENERGY_SOURCE),
                gte(curve.intervalStart, new Date(first.startUtc)),
                lte(curve.intervalStart, new Date(last.startUtc))
              )
            )
          const known = new Map(existing.map(row => [row.start.toISOString(), row.power]))
          const changed = batch.filter(
            interval => known.get(interval.startUtc) !== interval.averagePowerW
          )
          totals.unchanged += batch.length - changed.length
          if (changed.length === 0) continue
          await db
            .insert(curve)
            .values(
              changed.map(interval => ({
                meterKey,
                source: HOME_ENERGY_SOURCE,
                intervalStart: new Date(interval.startUtc),
                intervalEnd: new Date(interval.endUtc),
                intervalMinutes: interval.intervalMinutes,
                localDay: interval.day,
                averagePowerW: interval.averagePowerW,
                fetchedAt,
              }))
            )
            .onConflictDoUpdate({
              target: [curve.meterKey, curve.source, curve.intervalStart],
              set: {
                averagePowerW: sql`excluded.average_power_w`,
                revision: sql`${curve.revision} + 1`,
                fetchedAt,
                updatedAt: fetchedAt,
              },
              setWhere: sql`${curve.averagePowerW} <> excluded.average_power_w`,
            })
          for (const interval of changed) {
            if (known.has(interval.startUtc)) totals.corrected += 1
            else totals.inserted += 1
          }
        }
        return totals
      })

    const recordRun = (summary: SyncRunSummary) =>
      tryDb('home.recordRun', async () => {
        const finishedAt = new Date(summary.finishedAt)
        const succeeded = summary.errorCode === null
        await db.transaction(async tx => {
          await tx.insert(schema.homeEnergySyncRun).values({
            provider: HOME_ENERGY_SOURCE,
            trigger: summary.trigger,
            status: summary.status,
            requestId: summary.requestId,
            startedAt: new Date(summary.startedAt),
            finishedAt,
            rangeStart: summary.rangeStart,
            rangeEnd: summary.rangeEnd,
            requestCount: summary.requestCount,
            daysInserted: summary.daysInserted,
            daysCorrected: summary.daysCorrected,
            curveIntervalsUpserted: summary.curveIntervalsUpserted,
            latestDay: summary.latestDay,
            missingRecentDays: summary.missingRecentDays,
            errorCode: summary.errorCode,
          })
          await tx
            .insert(state)
            .values({
              provider: HOME_ENERGY_SOURCE,
              meterKey,
              lastAttemptAt: finishedAt,
              ...(succeeded ? { lastSuccessAt: finishedAt } : { lastErrorAt: finishedAt }),
              lastErrorCode: summary.errorCode,
              latestDay: summary.latestDay,
              ...(summary.backfillCompleted ? { backfillCompletedAt: finishedAt } : {}),
              updatedAt: finishedAt,
            })
            .onConflictDoUpdate({
              target: state.provider,
              set: {
                meterKey,
                lastAttemptAt: finishedAt,
                ...(succeeded ? { lastSuccessAt: finishedAt } : { lastErrorAt: finishedAt }),
                lastErrorCode: summary.errorCode,
                latestDay: summary.latestDay,
                ...(summary.backfillCompleted
                  ? {
                      backfillCompletedAt: sql`coalesce(${state.backfillCompletedAt}, ${finishedAt.toISOString()}::timestamptz)`,
                    }
                  : {}),
                updatedAt: finishedAt,
              },
            })
        })
      })

    return { readCoverage, upsertDailyReadings, upsertLoadCurve, recordRun }
  }

  const saveConfigState = async (config: HomeConfigState, now: Date) => {
    const values = {
      enabled: config.enabled,
      configured: config.configured,
      loadCurveEnabled: config.loadCurveEnabled,
      consentExpiresAt: config.consentExpiresAt,
      updatedAt: now,
    }
    await db
      .insert(state)
      .values({
        provider: HOME_ENERGY_SOURCE,
        ...values,
        ...(config.meterKey ? { meterKey: config.meterKey } : {}),
      })
      .onConflictDoUpdate({ target: state.provider, set: values })
  }

  return { store, readProviderState, saveConfigState }
}
