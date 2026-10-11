#!/usr/bin/env bun
/**
 * One-shot backfill of the legacy provider tables (financial_account,
 * transaction, external_investment_*) into the point-in-time ledger, with
 * source `backfill_legacy`. Idempotent: it only fills gaps, so a second run
 * inserts nothing. Rules (complete pictures, availability times):
 * apps/worker/src/ledger/backfill.ts.
 *
 * Usage, from a checkout with dependencies installed (the worker image does
 * not ship `scripts/`):
 *
 *   DATABASE_URL=postgres://... bun scripts/ledger-backfill.ts --dry-run
 *   DATABASE_URL=postgres://... bun scripts/ledger-backfill.ts
 *
 * Exit code: 0 succeeded, 1 partial or failed, 2 misconfigured.
 */
import { randomUUID } from 'node:crypto'
import { runLedgerBackfill } from '../apps/worker/src/ledger/backfill'
import { createDbClient } from '../packages/db/src/client'

const log = (event: Record<string, unknown> & { level: string; msg: string }) => {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    service: 'ledger-backfill',
    ...event,
  })
  if (event.level === 'error' || event.level === 'warn') {
    console.error(line)
  } else {
    console.log(line)
  }
}

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  log({ level: 'error', msg: 'ledger backfill aborted', reason: 'DATABASE_URL is missing' })
  process.exit(2)
}

const dryRun = process.argv.includes('--dry-run')
const requestId = `ledger-backfill-${randomUUID()}`
const client = createDbClient(databaseUrl)
let exitCode = 1
try {
  log({ level: 'info', msg: 'ledger backfill starting', dryRun, requestId })
  const outcome = await runLedgerBackfill({ db: client.db, log, dryRun, requestId })
  log({ level: 'info', msg: 'ledger backfill outcome', dryRun, requestId, ...outcome })
  exitCode = outcome.status === 'succeeded' ? 0 : 1
} catch (error) {
  log({
    level: 'error',
    msg: 'ledger backfill crashed',
    requestId,
    errName: error instanceof Error ? error.name : typeof error,
  })
} finally {
  await client.close()
}
process.exit(exitCode)
