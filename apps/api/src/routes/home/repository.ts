import { type createDbClient, schema } from '@finance-os/db'
import type { HomeProviderStateRecord, StoredDailyReading } from '@finance-os/home'
import { withEffectiveTo } from '@finance-os/home'
import type { TariffInput, TariffVersion } from '@finance-os/home/contracts'
import type { NormalizedLoadCurveInterval } from '@finance-os/home/provider'
import { and, asc, eq, gte, isNull, max, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDbClient>['db']
type Reader = Pick<Db, 'select'>

/**
 * PostgreSQL statement timeout of an owner read: slightly above the router's 1.5 s deadline, so
 * a read the router abandoned stops on the server instead of running to completion. Scoped to
 * the read's own transaction (`SET LOCAL`): the shared pool settings that Finance uses stay as is.
 */
export const OWNER_READ_STATEMENT_TIMEOUT_MS = 1_750

const PROVIDER = 'conso_api'

export type HomeProviderStateView = HomeProviderStateRecord & {
  readonly loadCurveEnabled: boolean
  readonly manualRequestedAt: Date | null
}

/** Owner-only reads and writes of the Maison API. The demo path never builds or calls it. */
export interface HomeApiRepository {
  readonly readProviderState: () => Promise<HomeProviderStateView | null>
  readonly readDailyReadings: (sinceDay: string) => Promise<StoredDailyReading[]>
  readonly readLoadCurve: (sinceDay: string) => Promise<NormalizedLoadCurveInterval[]>
  readonly listTariffs: () => Promise<TariffVersion[]>
  readonly createTariffVersion: (input: TariffInput, now: Date) => Promise<void>
  readonly retireTariffVersion: (id: number, now: Date) => Promise<boolean>
  /** Records an owner refresh request; the worker serves it on its next tick. */
  readonly requestManualRefresh: (now: Date) => Promise<void>
}

const toTariffVersion = (
  row: typeof schema.homeTariffVersion.$inferSelect
): Omit<TariffVersion, 'effectiveTo'> => ({
  id: String(row.id),
  version: row.version,
  label: row.label,
  effectiveFrom: row.effectiveFrom,
  option: row.option === 'hphc' ? 'hphc' : 'base',
  subscribedPowerKva: row.subscribedPowerKva,
  subscriptionMicroEurPerMonth: row.subscriptionMicroEurPerMonth,
  basePriceMicroEurPerKwh: row.basePriceMicroEurPerKwh,
  peakPriceMicroEurPerKwh: row.peakPriceMicroEurPerKwh,
  offPeakPriceMicroEurPerKwh: row.offPeakPriceMicroEurPerKwh,
  offPeakWindows: row.offPeakWindows,
  fallbackOffPeakShareBp: row.fallbackOffPeakShareBp,
  taxes: row.taxes,
  createdAt: row.createdAt.toISOString(),
  fictional: false,
})

export const createHomeApiRepository = (
  db: Db,
  options: { readonly statementTimeoutMs?: number } = {}
): HomeApiRepository => {
  const statementTimeoutMs = Math.trunc(
    options.statementTimeoutMs ?? OWNER_READ_STATEMENT_TIMEOUT_MS
  )
  /** Runs an owner read in a transaction whose statements stop after `statementTimeoutMs`. */
  const bounded = <T>(read: (reader: Reader) => Promise<T>): Promise<T> =>
    db.transaction(async tx => {
      await tx.execute(sql.raw(`set local statement_timeout = ${statementTimeoutMs}`))
      return read(tx)
    })

  const state = schema.homeEnergyProviderState
  const daily = schema.homeEnergyDailyReading
  const curve = schema.homeEnergyLoadCurveInterval
  const tariff = schema.homeTariffVersion

  const readProviderState = (): Promise<HomeProviderStateView | null> =>
    bounded(async reader => {
      const [row] = await reader.select().from(state).where(eq(state.provider, PROVIDER)).limit(1)
      if (!row) return null
      return {
        enabled: row.enabled,
        configured: row.configured,
        lastAttemptAt: row.lastAttemptAt,
        lastSuccessAt: row.lastSuccessAt,
        lastErrorCode: row.lastErrorCode,
        latestDay: row.latestDay,
        consentExpiresAt: row.consentExpiresAt,
        loadCurveEnabled: row.loadCurveEnabled,
        manualRequestedAt: row.manualRequestedAt,
      }
    })

  /** Readings of the current meter only (a new PRM starts a new history). */
  const currentMeterKey = async (reader: Reader) => {
    const [row] = await reader
      .select({ meterKey: state.meterKey })
      .from(state)
      .where(eq(state.provider, PROVIDER))
      .limit(1)
    return row?.meterKey ?? null
  }

  return {
    readProviderState,
    readDailyReadings: sinceDay =>
      bounded(async reader => {
        const meterKey = await currentMeterKey(reader)
        if (!meterKey) return []
        return reader
          .select({ day: daily.day, energyWh: daily.energyWh, revision: daily.revision })
          .from(daily)
          .where(
            and(eq(daily.meterKey, meterKey), eq(daily.source, PROVIDER), gte(daily.day, sinceDay))
          )
          .orderBy(asc(daily.day))
      }),
    readLoadCurve: sinceDay =>
      bounded(async reader => {
        const meterKey = await currentMeterKey(reader)
        if (!meterKey) return []
        const rows = await reader
          .select()
          .from(curve)
          .where(
            and(
              eq(curve.meterKey, meterKey),
              eq(curve.source, PROVIDER),
              gte(curve.localDay, sinceDay)
            )
          )
          .orderBy(asc(curve.intervalStart))
        return rows.map(row => ({
          day: row.localDay,
          startUtc: row.intervalStart.toISOString(),
          endUtc: row.intervalEnd.toISOString(),
          intervalMinutes: row.intervalMinutes,
          averagePowerW: row.averagePowerW,
        }))
      }),
    listTariffs: () =>
      bounded(async reader => {
        const rows = await reader
          .select()
          .from(tariff)
          .where(isNull(tariff.supersededAt))
          .orderBy(asc(tariff.effectiveFrom))
        return withEffectiveTo(rows.map(toTariffVersion))
      }),
    createTariffVersion: async (input, now) => {
      await db.transaction(async tx => {
        const [latest] = await tx
          .select({ version: max(tariff.version) })
          .from(tariff)
          .where(eq(tariff.effectiveFrom, input.effectiveFrom))
        await tx
          .update(tariff)
          .set({ supersededAt: now })
          .where(and(eq(tariff.effectiveFrom, input.effectiveFrom), isNull(tariff.supersededAt)))
        await tx.insert(tariff).values({
          effectiveFrom: input.effectiveFrom,
          version: (latest?.version ?? 0) + 1,
          label: input.label,
          option: input.option,
          subscribedPowerKva: input.subscribedPowerKva,
          subscriptionMicroEurPerMonth: input.subscriptionMicroEurPerMonth,
          basePriceMicroEurPerKwh: input.basePriceMicroEurPerKwh,
          peakPriceMicroEurPerKwh: input.peakPriceMicroEurPerKwh,
          offPeakPriceMicroEurPerKwh: input.offPeakPriceMicroEurPerKwh,
          offPeakWindows: input.offPeakWindows,
          fallbackOffPeakShareBp: input.fallbackOffPeakShareBp,
          taxes: input.taxes,
          createdAt: now,
        })
      })
    },
    retireTariffVersion: async (id, now) => {
      const rows = await db
        .update(tariff)
        .set({ supersededAt: now })
        .where(and(eq(tariff.id, id), isNull(tariff.supersededAt)))
        .returning({ id: tariff.id })
      return rows.length > 0
    },
    requestManualRefresh: async now => {
      await db
        .insert(state)
        .values({ provider: PROVIDER, manualRequestedAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: state.provider,
          set: { manualRequestedAt: now, updatedAt: now },
        })
    },
  }
}
