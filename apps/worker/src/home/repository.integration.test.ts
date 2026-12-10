/**
 * Maison electricity repository against a real PostgreSQL. Runs only when
 * TEST_DATABASE_URL points at a disposable database migrated with the home
 * tables (migration 0055); skipped otherwise. Rows use a unique meter key and
 * are deleted at the end.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient, schema } from '@finance-os/db'
import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { createHomeEnergyRepository } from './repository'

const databaseUrl = process.env.TEST_DATABASE_URL
const meterKey = `test-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`

describe.skipIf(!databaseUrl)('home energy repository against PostgreSQL', () => {
  let client: ReturnType<typeof createDbClient>

  beforeAll(() => {
    if (databaseUrl) client = createDbClient(databaseUrl)
  })

  afterAll(async () => {
    if (!client) return
    await client.db
      .delete(schema.homeEnergyDailyReading)
      .where(eq(schema.homeEnergyDailyReading.meterKey, meterKey))
    await client.db
      .delete(schema.homeEnergyDailyRevision)
      .where(eq(schema.homeEnergyDailyRevision.meterKey, meterKey))
    await client.db
      .delete(schema.homeEnergyLoadCurveInterval)
      .where(eq(schema.homeEnergyLoadCurveInterval.meterKey, meterKey))
    await client.close()
  })

  it('upserts idempotently and keeps correction history', async () => {
    const store = createHomeEnergyRepository(client.db).store(meterKey)
    const fetchedAt = new Date('2026-12-07T07:00:00Z')
    const readings = [
      { day: '2026-12-05', energyWh: 9_000 },
      { day: '2026-12-06', energyWh: 8_000 },
    ]
    const first = await Effect.runPromise(store.upsertDailyReadings({ readings, fetchedAt }))
    expect(first).toEqual({ inserted: 2, corrected: 0, unchanged: 0 })
    const again = await Effect.runPromise(store.upsertDailyReadings({ readings, fetchedAt }))
    expect(again).toEqual({ inserted: 0, corrected: 0, unchanged: 2 })

    const corrected = await Effect.runPromise(
      store.upsertDailyReadings({
        readings: [{ day: '2026-12-06', energyWh: 8_500 }],
        fetchedAt: new Date('2026-12-08T07:00:00Z'),
      })
    )
    expect(corrected.corrected).toBe(1)
    const [row] = await client.db
      .select()
      .from(schema.homeEnergyDailyReading)
      .where(
        and(
          eq(schema.homeEnergyDailyReading.meterKey, meterKey),
          eq(schema.homeEnergyDailyReading.day, '2026-12-06')
        )
      )
    expect(row).toMatchObject({ energyWh: 8_500, revision: 2 })
    const history = await client.db
      .select()
      .from(schema.homeEnergyDailyRevision)
      .where(eq(schema.homeEnergyDailyRevision.meterKey, meterKey))
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject({ day: '2026-12-06', energyWh: 8_000, revision: 1 })
  })

  it('upserts load-curve intervals by UTC start', async () => {
    const store = createHomeEnergyRepository(client.db).store(meterKey)
    const interval = {
      day: '2026-10-25',
      startUtc: '2026-10-25T00:30:00.000Z',
      endUtc: '2026-10-25T01:00:00.000Z',
      intervalMinutes: 30,
      averagePowerW: 500,
    }
    const fetchedAt = new Date('2026-10-26T07:00:00Z')
    expect(
      await Effect.runPromise(store.upsertLoadCurve({ intervals: [interval], fetchedAt }))
    ).toEqual({
      inserted: 1,
      corrected: 0,
      unchanged: 0,
    })
    expect(
      await Effect.runPromise(
        store.upsertLoadCurve({ intervals: [{ ...interval, averagePowerW: 600 }], fetchedAt })
      )
    ).toEqual({ inserted: 0, corrected: 1, unchanged: 0 })
  })
})
