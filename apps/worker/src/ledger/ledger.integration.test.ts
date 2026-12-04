/**
 * Ledger double write and backfill against a real PostgreSQL. Runs only when
 * TEST_DATABASE_URL points at a disposable, migrated database (as CI prepares
 * for the db integration tests); skipped otherwise. Ledger tables are
 * append-only, so every run uses unique identifiers; the legacy rows it seeds
 * are deleted at the end.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient, schema } from '@finance-os/db'
import { createLedgerRepository, type LedgerRepository } from '@finance-os/db/ledger'
import { normalizeIbkrFlexStatement } from '@finance-os/external-investments/normalizer'
import { eq, inArray } from 'drizzle-orm'
import { runLedgerBackfill } from './backfill'
import { mapIbkrStatement, readIbkrStatementFacts } from './ibkr'
import {
  mapPowensSync,
  type PowensLedgerAccountRow,
  type PowensLedgerTransactionRow,
} from './powens'
import { createLedgerWriter, type LedgerWriter } from './writer'

const databaseUrl = process.env.TEST_DATABASE_URL
const run = `w${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const quiet = () => undefined

describe.skipIf(!databaseUrl)('ledger ingestion against PostgreSQL', () => {
  let client: ReturnType<typeof createDbClient>
  let ledger: LedgerRepository
  let writer: LedgerWriter

  beforeAll(() => {
    if (!databaseUrl) return
    client = createDbClient(databaseUrl)
    ledger = createLedgerRepository(client.db)
    writer = createLedgerWriter({ ledger, log: quiet })
  })

  afterAll(async () => {
    if (!client) return
    // Legacy tables are mutable: remove the seeded rows (cascades to accounts,
    // instruments, positions, trades and cash flows). Ledger facts stay.
    await client.db
      .delete(schema.externalInvestmentConnection)
      .where(eq(schema.externalInvestmentConnection.providerConnectionId, `ibkr:${run}`))
    await client.db
      .delete(schema.transaction)
      .where(eq(schema.transaction.powensConnectionId, `${run}-bf`))
    await client.db
      .delete(schema.financialAccount)
      .where(eq(schema.financialAccount.powensConnectionId, `${run}-bf`))
    await client.db
      .delete(schema.powensConnection)
      .where(eq(schema.powensConnection.powensConnectionId, `${run}-bf`))
    await client.close()
  })

  const versionsOf = async (sourceKey: string) => [
    ...(await client.sql<{ version: number; label: string | null; source: string }[]>`
      select version, label, source from ledger_transaction where source_key = ${sourceKey} order by version
    `),
  ]
  const countFacts = async (accountIds: string[]) => {
    const [row] = await client.sql<{ transactions: number; snapshots: number }[]>`
      select
        (select count(*)::int from ledger_transaction where account_id in ${client.sql(accountIds)}) as transactions,
        (select count(*)::int from ledger_holding_snapshot where account_id in ${client.sql(accountIds)}) as snapshots
    `
    return row
  }

  describe('Powens double write', () => {
    const syncedAt = new Date('2026-02-21T07:00:00.000Z')
    const accounts: PowensLedgerAccountRow[] = [
      {
        powensAccountId: `${run}-a1`,
        powensConnectionId: `${run}-conn`,
        name: 'Compte courant',
        currency: 'EUR',
        type: 'checking',
        enabled: true,
        balance: '1250.40',
        metadata: null,
        updatedAt: syncedAt,
      },
      {
        powensAccountId: `${run}-a2`,
        powensConnectionId: `${run}-conn`,
        name: 'Livret',
        currency: 'EUR',
        type: 'savings',
        enabled: true,
        balance: '9800.00',
        metadata: { originalName: 'LIVRET A' },
        updatedAt: syncedAt,
      },
    ]
    const subscription: PowensLedgerTransactionRow = {
      powensTransactionId: `${run}-907`,
      powensConnectionId: `${run}-conn`,
      powensAccountId: `${run}-a1`,
      bookingDate: '2026-02-20',
      amount: '-20.50',
      currency: 'EUR',
      label: 'Openai *chatgpt Subscr',
      labelHash: 'hash-907',
      category: 'Unknown',
      availableAt: new Date('2026-02-21T07:00:05.000Z'),
    }
    const bakery: PowensLedgerTransactionRow = {
      ...subscription,
      powensTransactionId: null,
      bookingDate: '2026-02-19',
      amount: '-4.20',
      label: 'CB BOULANGERIE',
      labelHash: 'hash-bakery',
    }
    const sync = (transactions: PowensLedgerTransactionRow[]) =>
      writer.ingest(
        { source: 'powens', kind: 'powens.connection_sync', requestId: `${run}-req` },
        () => [mapPowensSync({ institution: 'Banque Test', accounts, transactions })]
      )

    it('is idempotent on a re-delivery and versions a changed transaction', async () => {
      const first = await sync([subscription, bakery])
      expect(first.status).toBe('succeeded')
      expect(first.stats).toMatchObject({
        accountsUpserted: 2,
        snapshotsCreated: 2,
        transactionsInserted: 2,
      })

      const again = await sync([subscription, bakery])
      expect(again.status).toBe('succeeded')
      expect(again.stats).toMatchObject({ snapshotsUnchanged: 2, transactionsUnchanged: 2 })
      expect(again.stats.transactionsInserted).toBeUndefined()
      expect(again.stats.snapshotsCreated).toBeUndefined()

      const corrected = await sync([{ ...subscription, label: 'OPENAI CHATGPT' }, bakery])
      expect(corrected.stats).toMatchObject({ transactionsSuperseded: 1, transactionsUnchanged: 1 })
      expect(await versionsOf(`powens:${run}-conn:${run}-907`)).toEqual([
        { version: 1, label: 'Openai *chatgpt Subscr', source: 'powens' },
        { version: 2, label: 'OPENAI CHATGPT', source: 'powens' },
      ])

      const known = await ledger.transactionsAsOf({
        asOf: new Date('2026-03-01T00:00:00.000Z'),
        knownAt: new Date(),
        accountIds: [`powens:${run}-a1`],
      })
      expect(known.map(row => [row.kind, row.grossAmount, row.label, row.category])).toEqual([
        ['BANK_EXPENSE', '-4.2000000000', 'CB BOULANGERIE', null],
        ['BANK_EXPENSE', '-20.5000000000', 'OPENAI CHATGPT', null],
      ])

      const holdings = await ledger.holdingsAsOf({
        asOf: new Date(),
        knownAt: new Date(),
        accountIds: [`powens:${run}-a1`, `powens:${run}-a2`],
      })
      expect(
        holdings
          .map(holding => [
            holding.accountId,
            holding.lines.map(line => [line.instrumentId, line.quantity]),
          ])
          .sort(([left], [right]) => String(left).localeCompare(String(right)))
      ).toEqual([
        [`powens:${run}-a1`, [['cash:EUR', '1250.400000000000']]],
        [`powens:${run}-a2`, [['cash:EUR', '9800.000000000000']]],
      ])
      const [livret] = (await ledger.listAccounts()).filter(
        account => account.id === `powens:${run}-a2`
      )
      expect(livret?.wrapper).toBe('LIVRET_A')

      const runs = await client.sql<
        { status: string; source: string; stats: Record<string, number> }[]
      >`
        select status, source, stats from ingest_run where request_id = ${`${run}-req`} order by id
      `
      expect(runs.map(row => [row.source, row.status])).toEqual([
        ['powens', 'succeeded'],
        ['powens', 'succeeded'],
        ['powens', 'succeeded'],
      ])
      expect(runs[0]?.stats.transactionsInserted).toBe(2)
    })

    it('holds PEA and life insurance lines, not cash, and an opaque line without a read', async () => {
      const fetchedAt = new Date('2026-02-21T07:00:09.000Z')
      const investmentAccounts: PowensLedgerAccountRow[] = [
        {
          ...accounts[0]!,
          powensAccountId: `${run}-pea`,
          name: 'PEA',
          type: 'pea',
          balance: '5230.50',
        },
        {
          ...accounts[0]!,
          powensAccountId: `${run}-av`,
          name: 'Assurance vie',
          type: 'lifeinsurance',
          balance: '18200.00',
        },
        {
          ...accounts[0]!,
          powensAccountId: `${run}-cto`,
          name: 'CTO',
          type: 'market',
          balance: '310',
        },
      ]
      const outcome = await writer.ingest(
        { source: 'powens', kind: 'powens.connection_sync', requestId: `${run}-inv` },
        () => [
          mapPowensSync({
            institution: 'Banque Test',
            accounts: investmentAccounts,
            transactions: [],
            investments: new Map([
              [
                `${run}-pea`,
                {
                  ok: true,
                  fetchedAt,
                  investments: [
                    {
                      id: 301,
                      label: 'AMUNDI MSCI WORLD',
                      code: 'LU1681043599',
                      code_type: 'ISIN',
                      quantity: 9,
                      unitvalue: 552.3,
                      valuation: 4970.7,
                      vdate: '2026-02-20',
                    },
                  ],
                },
              ],
              [
                `${run}-av`,
                {
                  ok: true,
                  fetchedAt,
                  investments: [
                    { id: 401, label: 'Fonds en euros', quantity: 12000, valuation: 12000 },
                    { id: 402, label: 'Actions Monde', quantity: 48.5, valuation: 6200.24 },
                  ],
                },
              ],
              [`${run}-cto`, { ok: false, fetchedAt, reason: 'http_error' }],
            ]),
          }),
        ]
      )
      expect(outcome.status).toBe('succeeded')
      expect(outcome.stats).toMatchObject({
        snapshotsCreated: 3,
        'skipped.powensInvestmentsUnavailable': 1,
      })

      const holdings = await ledger.holdingsAsOf({
        asOf: new Date(),
        knownAt: new Date(),
        accountIds: [`powens:${run}-pea`, `powens:${run}-av`, `powens:${run}-cto`],
      })
      const linesOf = (accountId: string) =>
        holdings
          .find(holding => holding.accountId === `powens:${accountId}`)
          ?.lines.map(line => [line.instrumentId, line.marketValue])
          .sort(([left], [right]) => String(left).localeCompare(String(right)))
      // The PEA is no longer cash-only: the ETF line plus the uninvested remainder.
      expect(linesOf(`${run}-pea`)).toEqual([
        ['cash:EUR', '259.8000000000'],
        ['isin:LU1681043599', '4970.7000000000'],
      ])
      expect(linesOf(`${run}-av`)).toEqual([
        [`prov:powens:investment:${run}-av:401`, '12000.0000000000'],
        [`prov:powens:investment:${run}-av:402`, '6200.2400000000'],
      ])
      expect(linesOf(`${run}-cto`)).toEqual([[`prov:powens:opaque:${run}-cto`, '310.0000000000']])
      const instruments = await ledger.getInstruments([
        'isin:LU1681043599',
        `prov:powens:investment:${run}-av:401`,
        `prov:powens:investment:${run}-av:402`,
        `prov:powens:opaque:${run}-cto`,
      ])
      expect(instruments.map(instrument => [instrument.id, instrument.kind]).sort()).toEqual(
        [
          ['isin:LU1681043599', 'etf'],
          [`prov:powens:investment:${run}-av:401`, 'euro_fund'],
          [`prov:powens:investment:${run}-av:402`, 'other'],
          [`prov:powens:opaque:${run}-cto`, 'other'],
        ].sort()
      )

      const [price] = await client.sql<{ count: number }[]>`
        select count(*)::int as count from ledger_price
        where instrument_id = 'isin:LU1681043599' and source = 'powens'
          and price_type = 'STATEMENT' and available_at = ${fetchedAt.toISOString()}
      `
      expect(price?.count).toBe(1)
    })
  })

  describe('IBKR double write', () => {
    const account = `U${run}`
    const position = (overrides: Record<string, string>) => ({
      accountId: account,
      currency: 'EUR',
      reportDate: '20260429',
      ...overrides,
    })
    const cw8 = {
      conid: '756733',
      isin: 'LU1681043599',
      symbol: 'CW8',
      description: 'Amundi MSCI World',
      assetCategory: 'ETF',
      position: '3',
      positionValue: '1200',
      costBasisMoney: '1000',
    }
    const airLiquide = {
      conid: '1234',
      isin: 'FR0000120073',
      symbol: 'AI',
      description: 'Air Liquide',
      assetCategory: 'STK',
      position: '10',
      positionValue: '1800',
    }
    const statement = (toDate: string, sections: Record<string, unknown>) => ({
      FlexStatement: {
        accountId: account,
        toDate,
        AccountInformation: { accountId: account, currency: 'EUR', ibEntity: 'IBIE' },
        CashReport: {
          CashReportCurrency: { accountId: account, currency: 'EUR', endingCash: '100' },
        },
        ...sections,
      },
    })
    const ingestStatement = (flex: Record<string, unknown>, fetchedAt: Date) =>
      writer.ingest({ source: 'ibkr', kind: 'ibkr.flex_sync' }, () => [
        mapIbkrStatement({
          snapshot: normalizeIbkrFlexStatement({
            connectionId: '1',
            generatedAt: fetchedAt.toISOString(),
            accountAlias: null,
            queryId: 'q',
            statement: flex,
          }),
          facts: readIbkrStatementFacts(flex),
          fetchedAt,
        }),
      ])

    it('drops a sold position from the holdings of the next statement', async () => {
      const day1 = statement('20260429', {
        OpenPositions: { OpenPosition: [position(cw8), position(airLiquide)] },
      })
      const day2 = statement('20260430', {
        OpenPositions: { OpenPosition: [position({ ...cw8, reportDate: '20260430' })] },
        Trades: {
          Trade: {
            accountId: account,
            tradeID: `${run}-T1`,
            symbol: 'AI',
            conid: '1234',
            buySell: 'SELL',
            quantity: '-10',
            tradePrice: '180',
            tradeMoney: '-1800',
            currency: 'EUR',
            ibCommission: '-2',
            dateTime: '2026-04-30T13:00:00Z',
          },
        },
      })

      expect((await ingestStatement(day1, new Date('2026-04-30T06:00:00.000Z'))).status).toBe(
        'succeeded'
      )
      const second = await ingestStatement(day2, new Date('2026-05-01T06:00:00.000Z'))
      expect(second.stats).toMatchObject({ snapshotsCreated: 1, transactionsInserted: 1 })
      const replay = await ingestStatement(day2, new Date('2026-05-01T07:00:00.000Z'))
      expect(replay.stats).toMatchObject({ snapshotsUnchanged: 1, transactionsUnchanged: 1 })

      const quantities = async (asOf: string) => {
        const [holding] = await ledger.holdingsAsOf({
          asOf: new Date(asOf),
          knownAt: new Date(),
          accountIds: [`ibkr:${account}`],
        })
        return Object.fromEntries(
          (holding?.lines ?? []).map(line => [line.instrumentId, Number(line.quantity)])
        )
      }
      expect(await quantities('2026-04-30T12:00:00.000Z')).toEqual({
        'isin:LU1681043599': 3,
        'isin:FR0000120073': 10,
        'cash:EUR': 100,
      })
      expect(await quantities('2026-05-02T00:00:00.000Z')).toEqual({
        'isin:LU1681043599': 3,
        'cash:EUR': 100,
      })

      // The sale of a security no longer in the statement still resolves to its
      // ISIN instrument through the contract id seen the day before.
      const [sale] = await ledger.transactionsAsOf({
        asOf: new Date('2026-05-02T00:00:00.000Z'),
        knownAt: new Date(),
        accountIds: [`ibkr:${account}`],
      })
      expect(sale).toMatchObject({
        kind: 'SELL',
        instrumentId: 'isin:FR0000120073',
        quantity: '10.000000000000',
        grossAmount: '1800.0000000000',
        fees: '2.0000000000',
      })
      const aliasRows = await client.sql<{ n: number }[]>`
        select count(*)::int as n from ledger_instrument_alias
        where scheme = 'IBKR_CONID' and value = '1234' and instrument_id = 'isin:FR0000120073'
      `
      expect(aliasRows[0]?.n).toBe(1)
    })
  })

  describe('legacy backfill', () => {
    const connectionRef = `ibkr:${run}`
    const ibkrAccount = `UB${run}`
    const runStart = new Date('2026-04-30T22:00:00.000Z')
    const seenAt = new Date('2026-04-30T22:00:05.000Z')
    const runEnd = new Date('2026-04-30T22:00:10.000Z')
    const firstSeen = new Date('2026-04-15T09:00:00.000Z')

    beforeAll(async () => {
      if (!databaseUrl) return
      await client.db.insert(schema.powensConnection).values({
        powensConnectionId: `${run}-bf`,
        providerConnectionId: `${run}-bf`,
        providerInstitutionName: 'Banque Test',
        accessTokenEncrypted: 'test-placeholder',
      })
      await client.db.insert(schema.financialAccount).values([
        {
          providerConnectionId: `${run}-bf`,
          providerAccountId: `${run}-bf-a1`,
          powensAccountId: `${run}-bf-a1`,
          powensConnectionId: `${run}-bf`,
          name: 'Compte courant',
          currency: 'EUR',
          type: 'checking',
          balance: '500.00',
          updatedAt: new Date('2026-04-20T07:00:00.000Z'),
        },
        {
          providerConnectionId: `${run}-bf`,
          providerAccountId: `${run}-bf-a2`,
          powensAccountId: `${run}-bf-a2`,
          powensConnectionId: `${run}-bf`,
          name: 'Ancien compte',
          currency: 'EUR',
          type: 'checking',
          enabled: false,
          balance: '12.00',
        },
      ])
      await client.db.insert(schema.transaction).values([
        {
          powensTransactionId: `${run}-bf-t1`,
          powensConnectionId: `${run}-bf`,
          powensAccountId: `${run}-bf-a1`,
          bookingDate: '2026-04-10',
          amount: '-30.00',
          currency: 'EUR',
          label: 'PRLV EDF',
          labelHash: 'hash-edf',
          category: 'Unknown',
          createdAt: new Date('2026-04-11T07:00:00.000Z'),
        },
        {
          powensConnectionId: `${run}-bf`,
          powensAccountId: `${run}-bf-a1`,
          bookingDate: '2026-04-12',
          amount: '1500.00',
          currency: 'EUR',
          label: 'VIR SALAIRE',
          labelHash: 'hash-salary',
          createdAt: new Date('2026-04-13T07:00:00.000Z'),
        },
      ])

      const [connection] = await client.db
        .insert(schema.externalInvestmentConnection)
        .values({ provider: 'ibkr', providerConnectionId: connectionRef })
        .returning({ id: schema.externalInvestmentConnection.id })
      if (!connection) throw new Error('connection insert returned no row')
      const base = {
        provider: 'ibkr',
        connectionId: connection.id,
        providerConnectionId: connectionRef,
      }
      await client.db.insert(schema.externalInvestmentSyncRun).values({
        id: `${run}-sync`,
        provider: 'ibkr',
        connectionId: connection.id,
        providerConnectionId: connectionRef,
        status: 'success',
        startedAt: runStart,
        finishedAt: runEnd,
      })
      await client.db.insert(schema.externalInvestmentAccount).values({
        ...base,
        accountExternalId: ibkrAccount,
        accountType: 'Individual',
        baseCurrency: 'EUR',
        metadata: {
          cashBalances: [
            { currency: 'EUR', endingCash: '42', endingSettledCash: null, netCashBalance: null },
          ],
          cashReportPresent: true,
        },
        firstSeenAt: firstSeen,
        lastSeenAt: seenAt,
      })
      await client.db.insert(schema.externalInvestmentInstrument).values({
        ...base,
        instrumentKey: 'ibkr:756733',
        symbol: 'CW8',
        name: 'Amundi MSCI World',
        currency: 'EUR',
        assetClass: 'etf',
        isin: 'LU1681043599',
        conid: '756733',
      })
      const positionBase = {
        ...base,
        accountExternalId: ibkrAccount,
        currency: 'EUR',
        valueSource: 'provider_reported',
        valueCurrency: 'EUR',
        valueAsOf: runStart,
      }
      await client.db.insert(schema.externalInvestmentPosition).values([
        {
          ...positionBase,
          instrumentKey: 'ibkr:756733',
          positionKey: `${run}-pos-cw8`,
          providerPositionId: 'ibkr:756733',
          name: 'Amundi MSCI World',
          symbol: 'CW8',
          assetClass: 'etf',
          quantity: '3.000000000000',
          providerValue: '1200.000000',
          normalizedValue: '1200.000000',
          costBasis: '1000.000000',
          costBasisCurrency: 'EUR',
          metadata: { reportDate: '20260430', assetCategory: 'ETF' },
          lastSeenAt: seenAt,
        },
        {
          // Sold before the last run: never seen by it, so not in the picture.
          ...positionBase,
          instrumentKey: 'ibkr:4321',
          positionKey: `${run}-pos-old`,
          providerPositionId: 'ibkr:4321',
          name: 'Old holding',
          symbol: 'OLD',
          assetClass: 'equity',
          quantity: '7.000000000000',
          metadata: { reportDate: '20260401' },
          lastSeenAt: new Date('2026-04-01T22:00:05.000Z'),
        },
        {
          // Synthetic CashReport position: cash comes from the account's cash balances.
          ...positionBase,
          instrumentKey: 'ibkr:cash:EUR',
          positionKey: `${run}-pos-cash`,
          providerPositionId: `${ibkrAccount}:cash:EUR`,
          name: 'EUR cash',
          symbol: 'EUR',
          assetClass: 'cash',
          quantity: '42.000000000000',
          metadata: { synthetic: true, source: 'CashReport' },
          lastSeenAt: seenAt,
        },
      ])
      await client.db.insert(schema.externalInvestmentTrade).values({
        ...base,
        accountExternalId: ibkrAccount,
        instrumentKey: 'ibkr:756733',
        tradeKey: `${run}-trade-1`,
        providerTradeId: `${run}-T1`,
        symbol: 'CW8',
        side: 'buy',
        quantity: '1.000000000000',
        price: '400.00000000',
        grossAmount: '400.000000',
        currency: 'EUR',
        feeAmount: '-1.00000000',
        feeAsset: 'EUR',
        tradedAt: new Date('2026-04-14T13:00:00.000Z'),
        firstSeenAt: firstSeen,
      })
      await client.db.insert(schema.externalInvestmentCashFlow).values({
        ...base,
        accountExternalId: ibkrAccount,
        cashFlowKey: `${run}-cash-1`,
        providerCashFlowId: `${run}-C1`,
        type: 'dividend',
        amount: '5.000000000000',
        currency: 'EUR',
        occurredAt: new Date('2026-04-14T00:00:00.000Z'),
        metadata: { description: 'CW8 Cash Dividend', rawType: 'Dividend' },
        firstSeenAt: firstSeen,
      })
    })

    it('fills the gaps once and inserts nothing on a second run', async () => {
      // The live double write already recorded the first account's balance and
      // one of its transactions (same sync as the legacy rows).
      const live = await writer.ingest({ source: 'powens', kind: 'powens.connection_sync' }, () => [
        mapPowensSync({
          institution: 'Banque Test',
          accounts: [
            {
              powensAccountId: `${run}-bf-a1`,
              powensConnectionId: `${run}-bf`,
              name: 'Compte courant',
              currency: 'EUR',
              type: 'checking',
              enabled: true,
              balance: '500.00',
              metadata: null,
              updatedAt: new Date('2026-04-20T07:00:00.000Z'),
            },
          ],
          transactions: [
            {
              powensTransactionId: `${run}-bf-t1`,
              powensConnectionId: `${run}-bf`,
              powensAccountId: `${run}-bf-a1`,
              bookingDate: '2026-04-10',
              amount: '-30.00',
              currency: 'EUR',
              label: 'PRLV EDF',
              labelHash: 'hash-edf',
              category: 'Unknown',
              availableAt: new Date('2026-04-11T07:00:00.000Z'),
            },
          ],
        }),
      ])
      expect(live.status).toBe('succeeded')

      const accountIds = [`powens:${run}-bf-a1`, `powens:${run}-bf-a2`, `ibkr:${ibkrAccount}`]
      const beforeBackfill = await countFacts(accountIds)
      expect(beforeBackfill).toEqual({ transactions: 1, snapshots: 1 })

      const dryRun = await runLedgerBackfill({ db: client.db, log: quiet, dryRun: true })
      expect(dryRun.ingestRunId).toBeNull()
      expect(dryRun.stats.transactionsToWrite).toBeGreaterThanOrEqual(3)
      expect(await countFacts(accountIds)).toEqual(beforeBackfill)

      const first = await runLedgerBackfill({ db: client.db, log: quiet, requestId: `${run}-bf-1` })
      expect(first.status).toBe('succeeded')
      expect(first.stats['skipped.backfillTransactionAlreadyRecorded']).toBeGreaterThanOrEqual(1)
      expect(first.stats['skipped.backfillSnapshotAlreadyCovered']).toBeGreaterThanOrEqual(1)
      const afterFirst = await countFacts(accountIds)
      // + the salary, the IBKR trade and the dividend; + the IBKR picture.
      expect(afterFirst).toEqual({ transactions: 4, snapshots: 2 })

      const second = await runLedgerBackfill({
        db: client.db,
        log: quiet,
        requestId: `${run}-bf-2`,
      })
      expect(second.status).toBe('succeeded')
      expect(second.stats.transactionsInserted ?? 0).toBe(0)
      expect(second.stats.transactionsSuperseded ?? 0).toBe(0)
      expect(second.stats.snapshotsCreated ?? 0).toBe(0)
      expect(await countFacts(accountIds)).toEqual(afterFirst)

      const holdings = await ledger.holdingsAsOf({
        asOf: new Date(),
        knownAt: new Date(),
        accountIds: [`ibkr:${ibkrAccount}`, `powens:${run}-bf-a1`, `powens:${run}-bf-a2`],
      })
      const byAccount = Object.fromEntries(
        holdings.map(holding => [
          holding.accountId,
          Object.fromEntries(holding.lines.map(line => [line.instrumentId, Number(line.quantity)])),
        ])
      )
      expect(byAccount).toEqual({
        [`ibkr:${ibkrAccount}`]: { 'isin:LU1681043599': 3, 'cash:EUR': 42 },
        [`powens:${run}-bf-a1`]: { 'cash:EUR': 500 },
      })

      const facts = await client.sql<
        {
          source_key: string
          source: string
          available_at: Date
          kind: string
          gross_amount: string
        }[]
      >`
        select source_key, source, available_at, kind, gross_amount from ledger_transaction
        where account_id in ${client.sql(accountIds)}
      `
      expect(
        Object.fromEntries(
          facts.map(row => [
            row.source_key,
            [row.source, row.kind, row.gross_amount, new Date(row.available_at).toISOString()],
          ])
        )
      ).toEqual({
        [`powens:${run}-bf:${run}-bf-t1`]: [
          'powens',
          'BANK_EXPENSE',
          '-30.0000000000',
          '2026-04-11T07:00:00.000Z',
        ],
        // No Powens id: the legacy fallback identity; available from the row's creation.
        [`powens:${run}-bf:fallback:${run}-bf-a1:2026-04-12:1500:hash-salary`]: [
          'backfill_legacy',
          'BANK_INCOME',
          '1500.0000000000',
          '2026-04-13T07:00:00.000Z',
        ],
        [`ibkr:${ibkrAccount}:trade:${run}-T1`]: [
          'backfill_legacy',
          'BUY',
          '-400.0000000000',
          firstSeen.toISOString(),
        ],
        [`ibkr:${ibkrAccount}:cash:${run}-C1`]: [
          'backfill_legacy',
          'DIVIDEND',
          '5.0000000000',
          firstSeen.toISOString(),
        ],
      })

      const runs = await client.db
        .select({
          status: schema.ingestRun.status,
          kind: schema.ingestRun.kind,
          source: schema.ingestRun.source,
        })
        .from(schema.ingestRun)
        .where(inArray(schema.ingestRun.requestId, [`${run}-bf-1`, `${run}-bf-2`]))
      expect(runs).toEqual([
        { status: 'succeeded', kind: 'legacy_backfill', source: 'backfill_legacy' },
        { status: 'succeeded', kind: 'legacy_backfill', source: 'backfill_legacy' },
      ])
    })
  })
})
