/**
 * Point-in-time ledger against a real PostgreSQL. Runs only when
 * TEST_DATABASE_URL points at a disposable database (CI service or a local
 * container); skipped otherwise. Fact tables are append-only, so every run
 * uses unique identifiers instead of cleaning up.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '../client'
import { runMigrations } from '../migrate'
import { createLedgerRepository, type LedgerRepository } from './repository'

const databaseUrl = process.env.TEST_DATABASE_URL
const run = `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe.skipIf(!databaseUrl)('ledger repository against PostgreSQL', () => {
  let client: ReturnType<typeof createDbClient>
  let ledger: LedgerRepository
  const accountId = `test:${run}:cto`

  beforeAll(async () => {
    if (!databaseUrl) return
    await runMigrations({ databaseUrl })
    client = createDbClient(databaseUrl)
    ledger = createLedgerRepository(client.db)
    await ledger.upsertAccount({
      id: accountId,
      wrapper: 'CTO',
      displayName: 'IBKR test',
      currency: 'eur',
      source: 'ibkr',
      sourceRef: `${run}:U123`,
      country: 'IE',
    })
  })

  afterAll(async () => {
    await client?.close()
  })

  const recordedAtOf = async (sourceKey: string, version: number) => {
    const rows = await client.sql<{ recorded_at: Date }[]>`
      select recorded_at from ledger_transaction where source_key = ${sourceKey} and version = ${version}
    `
    const recorded = rows[0]?.recorded_at
    if (!recorded) throw new Error('missing row')
    return new Date(recorded)
  }

  it('versions corrections and replays what was known at a past watermark', async () => {
    const instrumentId = await ledger.ensureInstrument({
      kind: 'etf',
      name: 'World ETF',
      isin: 'IE00B4L5Y983',
      currency: 'EUR',
      source: 'ibkr',
      aliases: [{ scheme: 'IBKR_CONID', value: `${run}-1` }],
    })
    expect(instrumentId).toBe('isin:IE00B4L5Y983')

    // Re-ensuring the same instrument (every sync does) adds no alias rows. The
    // shared ISIN may carry duplicates appended by older code in a reused
    // database, so its count is compared before and after; the per-run
    // contract id has exactly one row.
    const aliasCounts = async () => {
      const rows = await client.sql<{ scheme: string; n: number }[]>`
        select scheme, count(*)::int as n from ledger_instrument_alias
        where instrument_id = ${instrumentId}
          and (scheme, value) in (('ISIN', 'IE00B4L5Y983'), ('IBKR_CONID', ${`${run}-1`}))
        group by scheme
      `
      return Object.fromEntries(rows.map(row => [row.scheme, row.n]))
    }
    const before = await aliasCounts()
    await ledger.ensureInstrument({
      kind: 'etf',
      name: 'World ETF',
      isin: 'IE00B4L5Y983',
      currency: 'EUR',
      source: 'ibkr',
      aliases: [{ scheme: 'IBKR_CONID', value: `${run}-1` }],
    })
    const after = await aliasCounts()
    expect(after).toEqual(before)
    expect(after.IBKR_CONID).toBe(1)

    const sourceKey = `ibkr:${run}:trade-1`
    const base = {
      sourceKey,
      accountId,
      instrumentId,
      kind: 'BUY' as const,
      quantity: '10',
      unitPrice: '100.00',
      grossAmount: '-1000',
      fees: '1.25',
      currency: 'EUR',
      occurredAt: new Date('2026-03-02T10:00:00Z'),
      source: 'ibkr' as const,
      availableAt: new Date('2026-03-02T22:00:00Z'),
    }

    expect(await ledger.recordTransactions([base])).toEqual({
      inserted: 1,
      superseded: 0,
      unchanged: 0,
    })
    // Same content with a different decimal spelling is not a new version.
    expect(await ledger.recordTransactions([{ ...base, unitPrice: '100' }])).toEqual({
      inserted: 0,
      superseded: 0,
      unchanged: 1,
    })

    const firstRecordedAt = await recordedAtOf(sourceKey, 1)
    await pause(25)
    expect(await ledger.recordTransactions([{ ...base, fees: '2.50' }])).toEqual({
      inserted: 0,
      superseded: 1,
      unchanged: 0,
    })
    const secondRecordedAt = await recordedAtOf(sourceKey, 2)
    expect(secondRecordedAt.getTime()).toBeGreaterThan(firstRecordedAt.getTime())

    const between = new Date(firstRecordedAt.getTime() + 1)
    const asOfTrade = new Date('2026-12-31T00:00:00Z')
    const knownBefore = await ledger.transactionsAsOf({
      asOf: asOfTrade,
      knownAt: between,
      accountIds: [accountId],
    })
    expect(knownBefore.filter(row => row.sourceKey === sourceKey).map(row => row.fees)).toEqual([
      '1.2500000000',
    ])

    const knownNow = await ledger.transactionsAsOf({
      asOf: asOfTrade,
      knownAt: new Date(),
      accountIds: [accountId],
    })
    const current = knownNow.find(row => row.sourceKey === sourceKey)
    expect(current?.version).toBe(2)
    expect(current?.fees).toBe('2.5000000000')

    // World time filter: before the trade, nothing.
    const beforeTrade = await ledger.transactionsAsOf({
      asOf: new Date('2026-03-01T00:00:00Z'),
      knownAt: new Date(),
      accountIds: [accountId],
    })
    expect(beforeTrade.some(row => row.sourceKey === sourceKey)).toBe(false)

    const versions = await client.sql<{ version: number; supersedes_id: number | null }[]>`
      select version, supersedes_id from ledger_transaction where source_key = ${sourceKey} order by version
    `
    expect(versions.map(row => row.version)).toEqual([1, 2])
    expect(versions[1]?.supersedes_id).not.toBeNull()
  })

  it('rejects updates, deletes and truncation of facts unless maintenance is declared', async () => {
    const sourceKey = `ibkr:${run}:fee-1`
    await ledger.recordTransactions([
      {
        sourceKey,
        accountId,
        kind: 'FEE',
        grossAmount: '-3',
        currency: 'EUR',
        occurredAt: new Date('2026-04-01T00:00:00Z'),
        source: 'ibkr',
        availableAt: new Date('2026-04-01T00:00:00Z'),
      },
    ])

    const failures: string[] = []
    for (const statement of [
      client.sql`update ledger_transaction set fees = 0 where source_key = ${sourceKey}`,
      client.sql`delete from ledger_transaction where source_key = ${sourceKey}`,
      client.sql`truncate ledger_transaction`,
    ]) {
      try {
        await statement
        failures.push('succeeded')
      } catch (error) {
        failures.push((error as { code?: string }).code ?? 'unknown')
      }
    }
    expect(failures).toEqual(['23001', '23001', '23001'])

    // Audited maintenance inside one transaction, rolled back here.
    let updated = 0
    try {
      await client.sql.begin(async tx => {
        await tx.unsafe("set local finance_os.allow_ledger_mutation = 'on'")
        const result = await tx.unsafe(
          "update ledger_transaction set label = 'maintenance' where source_key = $1",
          [sourceKey]
        )
        updated = result.count
        throw new Error('rollback')
      })
    } catch (error) {
      expect((error as Error).message).toBe('rollback')
    }
    expect(updated).toBe(1)
    const after = await client.sql<{ label: string | null }[]>`
      select label from ledger_transaction where source_key = ${sourceKey}
    `
    expect(after[0]?.label).toBeNull()
  })

  it('answers holdings as of a date from complete snapshots without ghost positions', async () => {
    const world = await ledger.ensureInstrument({
      kind: 'etf',
      name: 'World',
      source: 'ibkr',
      fallbackKey: `${run}-world`,
    })
    const bonds = await ledger.ensureInstrument({
      kind: 'etf',
      name: 'Bonds',
      source: 'ibkr',
      fallbackKey: `${run}-bonds`,
    })
    const holdingAccount = `test:${run}:holdings`
    await ledger.upsertAccount({
      id: holdingAccount,
      wrapper: 'CTO',
      displayName: 'Holdings test',
      currency: 'EUR',
      source: 'ibkr',
    })

    const first = await ledger.recordHoldingSnapshot({
      accountId: holdingAccount,
      observedAt: new Date('2026-05-01T00:00:00Z'),
      availableAt: new Date('2026-05-01T06:00:00Z'),
      source: 'ibkr',
      isComplete: true,
      lines: [
        { instrumentId: world, quantity: '10' },
        { instrumentId: bonds, quantity: '5' },
      ],
    })
    expect(first.created).toBe(true)
    expect(
      (
        await ledger.recordHoldingSnapshot({
          accountId: holdingAccount,
          observedAt: new Date('2026-05-01T00:00:00Z'),
          availableAt: new Date('2026-05-01T06:00:00Z'),
          source: 'ibkr',
          isComplete: true,
          lines: [
            { instrumentId: bonds, quantity: '5.000' },
            { instrumentId: world, quantity: '10' },
          ],
        })
      ).created
    ).toBe(false)

    // The bond position is sold: it disappears from the next complete snapshot.
    await ledger.recordHoldingSnapshot({
      accountId: holdingAccount,
      observedAt: new Date('2026-06-01T00:00:00Z'),
      availableAt: new Date('2026-06-01T06:00:00Z'),
      source: 'ibkr',
      isComplete: true,
      lines: [{ instrumentId: world, quantity: '12' }],
    })
    // A partial snapshot never answers "what do I hold".
    await ledger.recordHoldingSnapshot({
      accountId: holdingAccount,
      observedAt: new Date('2026-07-01T00:00:00Z'),
      availableAt: new Date('2026-07-01T06:00:00Z'),
      source: 'ibkr',
      isComplete: false,
      lines: [{ instrumentId: world, quantity: '99' }],
    })

    const quantities = async (asOf: string) => {
      const [holding] = await ledger.holdingsAsOf({
        asOf: new Date(asOf),
        knownAt: new Date(),
        accountIds: [holdingAccount],
      })
      return Object.fromEntries(
        (holding?.lines ?? []).map(line => [line.instrumentId, Number(line.quantity)])
      )
    }

    expect(await quantities('2026-05-15T00:00:00Z')).toEqual({ [world]: 10, [bonds]: 5 })
    expect(await quantities('2026-07-15T00:00:00Z')).toEqual({ [world]: 12 })
    expect(await quantities('2026-04-01T00:00:00Z')).toEqual({})
  })

  it('keeps one instrument across provider keys, ISIN and later sources', async () => {
    // A per-run identifier with the ISIN shape keeps runs independent.
    const isin = `QA${run
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .padEnd(9, '0')
      .slice(0, 9)}7`
    const providerFirst = await ledger.ensureInstrument({
      kind: 'equity',
      name: 'Air Liquide',
      source: 'ibkr',
      fallbackKey: `${run}-ai`,
      aliases: [{ scheme: 'IBKR_CONID', value: `${run}-ai-conid` }],
    })
    const withIsin = await ledger.ensureInstrument({
      kind: 'equity',
      name: 'Air Liquide',
      source: 'ibkr',
      isin,
      aliases: [{ scheme: 'IBKR_CONID', value: `${run}-ai-conid` }],
    })
    expect(withIsin).toBe(providerFirst)
    const fromImport = await ledger.ensureInstrument({
      kind: 'equity',
      name: 'AIR LIQUIDE SA',
      source: 'trade_republic_import',
      isin,
    })
    expect(fromImport).toBe(providerFirst)

    // A provider key first attached to another instrument now disagrees with
    // the ISIN: the ISIN wins and the conflict is listed for review.
    const stray = await ledger.ensureInstrument({
      kind: 'equity',
      name: 'Stray',
      source: 'binance',
      fallbackKey: `${run}-stray`,
      aliases: [{ scheme: 'TICKER_MIC', value: `${run}-AI:XPAR` }],
    })
    const resolved = await ledger.ensureInstrument({
      kind: 'equity',
      name: 'Air Liquide',
      source: 'eodhd',
      isin,
      aliases: [{ scheme: 'TICKER_MIC', value: `${run}-AI:XPAR` }],
    })
    expect(resolved).toBe(providerFirst)
    expect(stray).not.toBe(providerFirst)
    const conflicts = await ledger.listIdentityConflicts()
    expect(
      conflicts.find(conflict => conflict.value === `${run}-AI:XPAR`)?.instrumentIds.sort()
    ).toEqual([providerFirst, stray].sort())
  })

  it('returns prices and FX rates as known at a watermark', async () => {
    const instrumentId = await ledger.ensureInstrument({
      kind: 'etf',
      name: 'Price test',
      source: 'eodhd',
      fallbackKey: `${run}-price`,
    })
    const priceAt = new Date('2026-08-03T15:30:00Z')
    await ledger.recordPrices([
      {
        instrumentId,
        priceType: 'CLOSE_RAW',
        priceAt,
        value: '50.10',
        currency: 'EUR',
        source: 'eodhd',
        availableAt: new Date('2026-08-03T18:00:00Z'),
      },
    ])
    const beforeRevision = new Date()
    await pause(25)
    expect(
      await ledger.recordPrices([
        {
          instrumentId,
          priceType: 'CLOSE_RAW',
          priceAt,
          value: '50.20',
          currency: 'EUR',
          source: 'eodhd',
          availableAt: new Date('2026-08-04T08:00:00Z'),
        },
      ])
    ).toEqual({ inserted: 0, superseded: 1, unchanged: 0 })

    const asOf = new Date('2026-08-10T00:00:00Z')
    expect(
      (
        await ledger.pricesAsOf({ asOf, knownAt: beforeRevision, instrumentIds: [instrumentId] })
      ).get(instrumentId)?.value
    ).toBe('50.1')
    expect(
      (await ledger.pricesAsOf({ asOf, knownAt: new Date(), instrumentIds: [instrumentId] })).get(
        instrumentId
      )?.value
    ).toBe('50.2')

    const quote = `X${run.slice(-2).toUpperCase()}`
    await ledger.recordFxRates([
      {
        baseCurrency: 'EUR',
        quoteCurrency: quote,
        rate: '1.0850',
        rateDate: '2026-08-03',
        source: 'ecb',
        availableAt: new Date('2026-08-03T16:00:00Z'),
      },
    ])
    expect(
      await ledger.fxRateAsOf({
        baseCurrency: 'EUR',
        quoteCurrency: quote,
        date: '2026-08-05',
        knownAt: new Date(),
      })
    ).toEqual({ rate: '1.085', rateDate: '2026-08-03', source: 'ecb' })
    expect(
      await ledger.fxRateAsOf({
        baseCurrency: 'EUR',
        quoteCurrency: quote,
        date: '2026-08-02',
        knownAt: new Date(),
      })
    ).toBeNull()
  })

  it('resolves instrument classification point in time, owner first, append-only', async () => {
    const instrumentId = await ledger.ensureInstrument({
      kind: 'etf',
      name: 'Classified ETF',
      currency: 'EUR',
      source: 'ibkr',
      fallbackKey: `${run}-classified`,
    })
    await ledger.recordClassification({
      instrumentId,
      assetClass: 'bond',
      source: 'provider',
      validFrom: '2026-01-01',
    })
    const beforeOwner = new Date()
    await pause(25)
    await ledger.recordClassification({
      instrumentId,
      assetClass: 'equity',
      isBroadIndex: true,
      peaEligible: false,
      source: 'owner',
      note: 'MSCI World',
      validFrom: '2026-01-01',
    })
    const at = async (knownAt: Date) =>
      (
        await ledger.classificationsAsOf({
          asOf: new Date('2026-10-01T00:00:00Z'),
          knownAt,
          instrumentIds: [instrumentId],
        })
      ).get(instrumentId)
    expect((await at(beforeOwner))?.assetClass).toBe('bond')
    expect(await at(new Date())).toEqual({
      assetClass: 'equity',
      isBroadIndex: true,
      peaEligible: false,
      source: 'owner',
    })
    expect(
      (
        await ledger.classificationsAsOf({
          asOf: new Date('2025-12-31T00:00:00Z'),
          knownAt: new Date(),
          instrumentIds: [instrumentId],
        })
      ).size
    ).toBe(0)
    let code = 'succeeded'
    try {
      await client.sql`update ledger_instrument_classification set asset_class = 'bond' where instrument_id = ${instrumentId}`
    } catch (error) {
      code = (error as { code?: string }).code ?? 'unknown'
    }
    expect(code).toBe('23001')
  })

  it('keeps an owner-declared wrapper and closing date across ingestion, and reopens', async () => {
    const id = `test:${run}:livret`
    const account = {
      id,
      wrapper: 'SAVINGS_OTHER' as const,
      displayName: 'Livret',
      currency: 'EUR',
      source: 'manual' as const,
    }
    const read = async () => (await ledger.listAccounts()).find(row => row.id === id)
    await ledger.upsertAccount(account)
    await ledger.declareAccount({ id, wrapper: 'LDDS', closedAt: '2026-11-30' })
    await ledger.upsertAccount(account)
    expect(await read()).toMatchObject({
      wrapper: 'LDDS',
      closedAt: '2026-11-30',
      ownerDeclared: true,
    })
    await ledger.declareAccount({ id, closedAt: null })
    expect(await read()).toMatchObject({ wrapper: 'LDDS', closedAt: null })
  })
})
