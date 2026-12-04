/**
 * Stale-run recovery and attention generation against a real PostgreSQL
 * (TEST_DATABASE_URL), in a database created for this run. Skipped without
 * TEST_DATABASE_URL.
 *
 * Regression: the manual-operation sweeper compared `started_at` to a Date
 * inside a raw sql`` template. postgres-js received the Date unserialized and
 * threw ERR_INVALID_ARG_TYPE, so POST /ops/refresh/all (which sweeps before
 * running) answered 500 DATABASE_ERROR on every admin launch.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient, schema } from '@finance-os/db'
import { runMigrations } from '@finance-os/db/migrate'
import { eq } from 'drizzle-orm'
import { createDashboardAdvisorRepository } from '../dashboard/repositories/dashboard-advisor-repository'
import { runAttentionAutoGenerator } from '../dashboard/services/attention-auto-generator'

const baseUrl = process.env.TEST_DATABASE_URL
const run = `s${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_stale_${run}`
const HOUR = 3_600_000

describe.skipIf(!baseUrl)('stale-run recovery against PostgreSQL', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
  })

  afterAll(async () => {
    await client?.close()
    if (admin) {
      await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
      await admin.close()
    }
  })

  it('marks only operations older than the threshold as failed STALE_TIMED_OUT', async () => {
    await client.db.insert(schema.aiManualOperation).values([
      {
        id: 'op-stale',
        status: 'running',
        requestId: 'req-stale',
        startedAt: new Date(Date.now() - 2 * HOUR),
      },
      { id: 'op-fresh', status: 'running', requestId: 'req-fresh', startedAt: new Date() },
    ])

    const repository = createDashboardAdvisorRepository({ db: client.db })
    const result = await repository.recoverStaleManualOperations({ staleAfterMs: HOUR / 2 })

    expect(result.recovered.map(operation => operation.operationId)).toEqual(['op-stale'])
    const rows = await client.db
      .select({
        id: schema.aiManualOperation.id,
        status: schema.aiManualOperation.status,
        errorCode: schema.aiManualOperation.errorCode,
      })
      .from(schema.aiManualOperation)
      .orderBy(schema.aiManualOperation.id)
    expect(rows).toEqual([
      { id: 'op-fresh', status: 'running', errorCode: null },
      { id: 'op-stale', status: 'failed', errorCode: 'STALE_TIMED_OUT' },
    ])
  })

  it('raises an attention item for a news provider without a recent success', async () => {
    await client.db.insert(schema.newsProviderState).values([
      {
        provider: 'stale-provider',
        enabled: true,
        lastSuccessAt: new Date(Date.now() - 72 * HOUR),
      },
      { provider: 'healthy-provider', enabled: true, lastSuccessAt: new Date() },
    ])

    const result = await runAttentionAutoGenerator({ db: client.db })

    expect(result.fromProviders).toBe(1)
    const items = await client.db
      .select({ dedupeKey: schema.attentionItem.dedupeKey })
      .from(schema.attentionItem)
      .where(eq(schema.attentionItem.dedupeKey, 'provider:health:stale-provider'))
    expect(items).toHaveLength(1)
  })
})
