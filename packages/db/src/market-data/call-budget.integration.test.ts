/**
 * Shared provider call budget and held ISINs against a real PostgreSQL. Runs
 * only when TEST_DATABASE_URL points at a disposable database.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { createLedgerRepository } from '../ledger/repository'
import { runMigrations } from '../migrate'
import { createProviderCallBudget } from './call-budget'
import { heldIsinsAsOf } from './held-isins'

const databaseUrl = process.env.TEST_DATABASE_URL
const run = `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
/** A syntactically valid ISIN unique to this run. */
const isinOf = (suffix: string) =>
  `ZZ${`${run}${suffix}`
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .padEnd(9, '0')
    .slice(-9)}0`

describe.skipIf(!databaseUrl)('provider call budget against PostgreSQL', () => {
  let client: ReturnType<typeof createDbClient>

  beforeAll(async () => {
    if (!databaseUrl) return
    await runMigrations({ databaseUrl })
    client = createDbClient(databaseUrl)
  })

  afterAll(async () => {
    await client?.close()
  })

  it('never books more than the daily limit, even under concurrent callers', async () => {
    const budget = createProviderCallBudget(client.db, {
      provider: `test:${run}`,
      dailyLimit: 20,
      now: () => new Date('2026-12-04T10:00:00.000Z'),
    })
    expect(await budget.reserve(3)).toBe(true)
    // 30 concurrent single-call reservations race for the 17 calls left.
    const results = await Promise.all(Array.from({ length: 30 }, () => budget.reserve(1)))
    expect(results.filter(Boolean)).toHaveLength(17)
    expect(await budget.used()).toBe(20)
    expect(await budget.reserve(1)).toBe(false)
    expect(await budget.used()).toBe(20)
    // A request larger than the whole limit is refused before any write.
    const fresh = createProviderCallBudget(client.db, {
      provider: `test:${run}:big`,
      dailyLimit: 2,
    })
    expect(await fresh.reserve(3)).toBe(false)
    expect(await fresh.used()).toBe(0)
  })

  it('starts a new count on the next UTC day', async () => {
    let now = new Date('2026-12-04T23:59:00.000Z')
    const budget = createProviderCallBudget(client.db, {
      provider: `test:${run}:days`,
      dailyLimit: 1,
      now: () => now,
    })
    expect(await budget.reserve(1)).toBe(true)
    expect(await budget.reserve(1)).toBe(false)
    now = new Date('2026-12-05T00:01:00.000Z')
    expect(await budget.reserve(1)).toBe(true)
  })

  it('lists the ISINs of the latest complete snapshots with a non-zero quantity', async () => {
    const ledger = createLedgerRepository(client.db)
    const accountId = `test:${run}:pea`
    await ledger.upsertAccount({
      id: accountId,
      wrapper: 'PEA',
      displayName: 'PEA test',
      currency: 'EUR',
      source: 'manual',
    })
    const held = isinOf('a')
    const sold = isinOf('b')
    const aliased = isinOf('c')
    const heldId = await ledger.ensureInstrument({
      kind: 'etf',
      name: 'Held ETF',
      source: 'manual',
      isin: held,
    })
    const soldId = await ledger.ensureInstrument({
      kind: 'etf',
      name: 'Sold ETF',
      source: 'manual',
      isin: sold,
    })
    const aliasId = await ledger.ensureInstrument({
      kind: 'etf',
      name: 'ETF known by an alias',
      source: 'manual',
      fallbackKey: `${run}:alias`,
      aliases: [{ scheme: 'ISIN', value: aliased }],
    })
    const at = (day: string) => new Date(`${day}T12:00:00.000Z`)
    await ledger.recordHoldingSnapshot({
      accountId,
      observedAt: at('2026-11-01'),
      availableAt: at('2026-11-01'),
      source: 'manual',
      isComplete: true,
      lines: [
        { instrumentId: heldId, quantity: '3' },
        { instrumentId: soldId, quantity: '5' },
      ],
    })
    await ledger.recordHoldingSnapshot({
      accountId,
      observedAt: at('2026-11-20'),
      availableAt: at('2026-11-20'),
      source: 'manual',
      isComplete: true,
      lines: [
        { instrumentId: heldId, quantity: '3' },
        { instrumentId: soldId, quantity: '0' },
        { instrumentId: aliasId, quantity: '1' },
      ],
    })
    const now = await heldIsinsAsOf(client.db, new Date())
    expect(now).toContain(held)
    expect(now).toContain(aliased)
    expect(now).not.toContain(sold)
  })
})
