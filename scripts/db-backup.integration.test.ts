/**
 * The automated restore drill against a real PostgreSQL container: runs when
 * TEST_DATABASE_URL (any database of the server) and TEST_PG_CONTAINER (the
 * container to `docker exec` pg_dump/pg_restore/psql in; CI passes its
 * service container id) are set; skipped otherwise. Everything it creates is
 * disposable and dropped.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDbClient } from '../packages/db/src/client'
import { createLedgerRepository } from '../packages/db/src/ledger/repository'
import { runMigrations } from '../packages/db/src/migrate'
import { drill, verifyLedgerHashes, type BackupStatus } from './db-backup'

const databaseUrl = process.env.TEST_DATABASE_URL
const container = process.env.TEST_PG_CONTAINER
const user = databaseUrl ? decodeURIComponent(new URL(databaseUrl).username) : ''
const run = `l${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`

describe.skipIf(!databaseUrl || !container)('restore drill against PostgreSQL', () => {
  let admin: ReturnType<typeof createDbClient> | null = null

  afterAll(async () => {
    if (admin) {
      await admin.sql.unsafe(`drop database if exists "finance_os_ledger_hash_${run}" with (force)`)
      await admin.close()
    }
  })

  it('backs up a disposable database, restores and verifies it, and rejects a corrupted dump', async () => {
    const out = await mkdtemp(join(tmpdir(), 'finance-os-drill-'))
    const result = await drill({
      container: container ?? '',
      user,
      databaseUrl: databaseUrl ?? '',
      out,
    })
    const failed = result.report.checks.filter(check => !check.passed)
    expect(failed).toEqual([])
    const byName = Object.fromEntries(result.report.checks.map(check => [check.check, check]))
    expect(byName.decision_chain?.detail).toBe('3 episodes recomputed, 0 problems')
    expect(byName.ledger_hashes?.detail).toBe('12 transactions recomputed, 0 mismatches')
    expect(byName.append_only_triggers?.passed).toBe(true)
    expect(result.tamperedRejected).toBe(true)
    expect(result.passed).toBe(true)
    const status = JSON.parse(
      await readFile(join(out, 'backup-status.json'), 'utf8')
    ) as BackupStatus
    expect(status.latestBackup?.dumpFile).toBe(result.manifest.dumpFile)
    // The last verification of the run is the corrupted copy: recorded as failed.
    expect(status.latestVerify?.passed).toBe(false)
  }, 180_000)

  it('detects a ledger transaction altered behind the append-only guard', async () => {
    admin = createDbClient(databaseUrl ?? '')
    const database = `finance_os_ledger_hash_${run}`
    await admin.sql.unsafe(`create database "${database}"`)
    const url = new URL(databaseUrl ?? '')
    url.pathname = `/${database}`
    await runMigrations({ databaseUrl: url.toString() })
    const client = createDbClient(url.toString())
    try {
      const ledger = createLedgerRepository(client.db)
      await ledger.upsertAccount({
        id: 'hash-check',
        wrapper: 'CURRENT',
        displayName: 'Hash check',
        currency: 'EUR',
        source: 'manual',
      })
      await ledger.recordTransactions([
        {
          sourceKey: 'hash-check:1',
          accountId: 'hash-check',
          kind: 'BANK_EXPENSE',
          grossAmount: '-42.10',
          currency: 'EUR',
          occurredAt: new Date('2026-10-01T10:00:00.000Z'),
          source: 'manual',
          availableAt: new Date('2026-10-01T10:00:00.000Z'),
        },
      ])
      expect(await verifyLedgerHashes(container ?? '', user, database)).toEqual({
        checked: 1,
        mismatches: 0,
      })
      // Simulate silent corruption: the table owner disables the guard and edits the amount.
      await client.sql.unsafe(`
        alter table ledger_transaction disable trigger user;
        update ledger_transaction set gross_amount = -4210 where source_key = 'hash-check:1';
        alter table ledger_transaction enable trigger user;
      `)
      expect(await verifyLedgerHashes(container ?? '', user, database)).toEqual({
        checked: 1,
        mismatches: 1,
      })
    } finally {
      await client.close()
    }
  }, 60_000)
})
