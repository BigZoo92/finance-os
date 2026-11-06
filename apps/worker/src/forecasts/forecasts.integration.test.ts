/**
 * Household-flow forecasts against a real PostgreSQL (TEST_DATABASE_URL), in a
 * database created for this run. Skipped without TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '@finance-os/db'
import { createLedgerRepository } from '@finance-os/db/ledger'
import { runMigrations } from '@finance-os/db/migrate'
import { createResearchRepository } from '@finance-os/db/research'
import { runForecastsOnce } from './job'

const baseUrl = process.env.TEST_DATABASE_URL
const run = `f${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_forecast_${run}`

describe.skipIf(!baseUrl)('household-flow forecasts against PostgreSQL', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  // Rows are recorded at the wall clock (recorded_at defaults to now()), so the test's own clock
  // runs in the following months: the issue month, then the month its outcome resolves in.
  const recordedAt = new Date()
  const at = (monthOffset: number, day: number, hour = 8) =>
    new Date(
      Date.UTC(recordedAt.getUTCFullYear(), recordedAt.getUTCMonth() + 1 + monthOffset, day, hour)
    )
  const monthOf = (date: Date) => date.toISOString().slice(0, 7)
  const issueMonth = monthOf(at(0, 1))
  const logs: unknown[] = []

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
    const ledger = createLedgerRepository(client.db)
    await ledger.upsertAccount({
      id: 'current',
      wrapper: 'CURRENT',
      displayName: 'Compte courant',
      currency: 'EUR',
      source: 'powens',
    })
    // Debits from 22 months before the issue month (the partial first month) to the issue month,
    // and one early in the month after it.
    const debits = []
    for (let index = 0; index < 23; index += 1) {
      const date = at(index - 22, 15, 0)
      const month = date.toISOString().slice(0, 7)
      debits.push({
        sourceKey: `powens:test:${month}`,
        accountId: 'current',
        kind: 'BANK_EXPENSE' as const,
        grossAmount: String(-(2_000 + (index % 3) * 150)),
        currency: 'EUR',
        occurredAt: date,
        source: 'powens' as const,
        availableAt: recordedAt,
      })
    }
    debits.push({
      sourceKey: `powens:test:${monthOf(at(1, 2))}`,
      accountId: 'current',
      kind: 'BANK_EXPENSE' as const,
      grossAmount: '-20',
      currency: 'EUR',
      occurredAt: at(1, 2, 0),
      source: 'powens' as const,
      availableAt: recordedAt,
    })
    await ledger.recordTransactions(debits)
  })

  afterAll(async () => {
    await client?.close()
    if (admin) {
      await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
      await admin.close()
    }
  })

  it('issues both forecasts once at the month start, from complete past months only', async () => {
    const now = at(0, 2)
    const first = await runForecastsOnce({ db: client.db, now, log: event => logs.push(event) })
    expect(first.issued).toMatchObject({
      status: 'issued',
      month: issueMonth,
      created: 2,
      reference: 'issued',
      challenger: 'issued',
    })
    const again = await runForecastsOnce({ db: client.db, now, log: () => undefined })
    expect(again.issued).toMatchObject({ created: 0 })
    const rows = await client.sql<{ id: string; target: { historyMonths: number } }[]>`
      select id, target from forecast order by id
    `
    expect(rows.map(row => row.id)).toEqual([
      `hf:household_flows.ewma_residuals:${issueMonth}`,
      `hf:household_flows.trailing_quantiles:${issueMonth}`,
    ])
    // 21 complete months known before the issue month (the partial first month is left out).
    expect(rows[0]?.target.historyMonths).toBe(21)
  })

  it('refuses to issue late in the month', async () => {
    const late = await runForecastsOnce({
      db: client.db,
      now: at(0, 20),
      log: () => undefined,
    })
    expect(late.issued.status).toBe('too_late')
  })

  it('resolves once after the month closed and the data covers it, with scores', async () => {
    const early = await runForecastsOnce({
      db: client.db,
      now: at(1, 5),
      log: () => undefined,
    })
    expect(early.resolved.due).toBe(0)

    const resolution = await runForecastsOnce({
      db: client.db,
      now: at(1, 9),
      log: () => undefined,
    })
    expect(resolution.resolved).toMatchObject({ due: 2, resolved: 2, missing: 0 })
    const research = createResearchRepository(client.db)
    const resolved = await research.resolvedForecasts({ family: 'household_flows' })
    expect(resolved).toHaveLength(2)
    for (const row of resolved) {
      expect(row.outcome).toEqual({ value: 2_150 })
      expect(row.scores.crps).toBeGreaterThanOrEqual(0)
      expect([0, 1]).toContain(row.scores.covered90 ?? -1)
    }
    const replay = await runForecastsOnce({
      db: client.db,
      now: at(1, 10),
      log: () => undefined,
    })
    expect(replay.resolved.resolved).toBe(0)
  })
})
