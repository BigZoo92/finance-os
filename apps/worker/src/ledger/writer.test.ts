import { describe, expect, it } from 'bun:test'
import {
  deriveInstrumentId,
  type EnsureInstrumentInput,
  type LedgerHoldingSnapshotInput,
  type LedgerPriceInput,
  type LedgerTransactionInput,
} from '@finance-os/db/ledger'
import { emptyLedgerBatch, type LedgerBatch, type LedgerTransactionDraft } from './batch'
import { createLedgerWriter, type LedgerWriterRepository, safeLedgerErrorFields } from './writer'

const AT = new Date('2026-05-01T08:00:00.000Z')
const WORLD_ETF: EnsureInstrumentInput = {
  kind: 'etf',
  name: 'World',
  source: 'ibkr',
  isin: 'IE00B4L5Y983',
  aliases: [{ scheme: 'IBKR_CONID', value: '1' }],
}
const WORLD_ETF_OTHER_LISTING: EnsureInstrumentInput = {
  ...WORLD_ETF,
  currency: 'USD',
  aliases: [{ scheme: 'IBKR_CONID', value: '2' }],
}

/** A PostgreSQL error wrapped the way drizzle reports it: the message embeds the parameters. */
const databaseError = () => {
  const cause = Object.assign(new Error('insert or update violates foreign key constraint'), {
    name: 'PostgresError',
    code: '23503',
    table_name: 'ledger_transaction',
    constraint_name: 'ledger_transaction_account_id_ledger_account_id_fk',
  })
  return Object.assign(
    new Error('Failed query: insert into "ledger_transaction" params: SECRET LABEL,-20.5'),
    { query: 'insert into "ledger_transaction"', params: ['SECRET LABEL', '-20.5'], cause }
  )
}

const createFakeLedger = (
  options: { failAccounts?: string[]; failTransactions?: boolean; failStart?: boolean } = {}
) => {
  const calls = {
    accounts: [] as string[],
    instruments: [] as EnsureInstrumentInput[],
    snapshots: [] as LedgerHoldingSnapshotInput[],
    transactionChunks: [] as LedgerTransactionInput[][],
    prices: [] as LedgerPriceInput[],
    finished: [] as Array<{ id: number; status: string; errorCode: string | null | undefined }>,
  }
  const ledger: LedgerWriterRepository = {
    startIngestRun: async () => {
      if (options.failStart) throw databaseError()
      return 7
    },
    finishIngestRun: async (id, input) => {
      calls.finished.push({ id, status: input.status, errorCode: input.errorCode })
    },
    upsertAccount: async account => {
      if (options.failAccounts?.includes(account.id)) throw databaseError()
      calls.accounts.push(account.id)
    },
    ensureInstrument: async input => {
      calls.instruments.push(input)
      return deriveInstrumentId(input)
    },
    recordHoldingSnapshot: async input => {
      calls.snapshots.push(input)
      return { snapshotId: calls.snapshots.length, created: true }
    },
    recordTransactions: async inputs => {
      if (options.failTransactions) throw databaseError()
      calls.transactionChunks.push(inputs)
      return { inserted: inputs.length, superseded: 0, unchanged: 0 }
    },
    recordPrices: async inputs => {
      calls.prices.push(...inputs)
      return { inserted: inputs.length, superseded: 0, unchanged: 0 }
    },
  }
  return { ledger, calls }
}

const createLog = () => {
  const events: Array<Record<string, unknown>> = []
  return { events, log: (event: Record<string, unknown>) => void events.push(event) }
}

const transaction = (sourceKey: string, accountId = 'ibkr:U1'): LedgerTransactionDraft => ({
  sourceKey,
  accountId,
  kind: 'BUY',
  instrument: WORLD_ETF,
  quantity: '1',
  currency: 'EUR',
  occurredAt: AT,
  availableAt: AT,
})

const accountBatch = (accountId: string): LedgerBatch => ({
  ...emptyLedgerBatch(),
  accounts: [
    { id: accountId, wrapper: 'CTO', displayName: accountId, currency: 'EUR', source: 'ibkr' },
  ],
  snapshots: [
    {
      accountId,
      observedAt: AT,
      availableAt: AT,
      isComplete: true,
      includesCash: false,
      lines: [{ instrument: WORLD_ETF, quantity: '2' }],
    },
  ],
  transactions: [transaction(`${accountId}:t1`, accountId)],
})

describe('createLedgerWriter universe classification', () => {
  const universeEtf: EnsureInstrumentInput = {
    kind: 'etf',
    name: 'Amundi MSCI World (PEA)',
    currency: 'EUR',
    isin: 'LU1681043599',
    source: 'powens',
  }
  const snapshotOf = (instrument: EnsureInstrumentInput): LedgerBatch => ({
    ...emptyLedgerBatch(),
    snapshots: [
      {
        accountId: 'powens:21',
        observedAt: AT,
        availableAt: AT,
        isComplete: true,
        includesCash: true,
        lines: [{ instrument, quantity: '3', marketValue: '1500', marketValueCurrency: 'EUR' }],
      },
    ],
  })

  const withClassifications = (alreadyClassified: string[] = []) => {
    const fake = createFakeLedger()
    const recorded: Array<Record<string, unknown>> = []
    const ledger: LedgerWriterRepository = {
      ...fake.ledger,
      classificationsAsOf: async ({ instrumentIds }) =>
        new Map(
          instrumentIds.filter(id => alreadyClassified.includes(id)).map(id => [id, {} as never])
        ),
      recordClassification: async input => {
        recorded.push(input)
        return recorded.length
      },
    }
    return { ledger, recorded }
  }

  it('seeds the verified class of a held research-universe fund once, as a seed declaration', async () => {
    const { ledger, recorded } = withClassifications()
    const writer = createLedgerWriter({ ledger, log: createLog().log })
    await writer.ingest({ source: 'powens', kind: 'test' }, () => [snapshotOf(universeEtf)])

    expect(recorded).toEqual([
      {
        instrumentId: expect.any(String),
        assetClass: 'equity',
        isBroadIndex: true,
        peaEligible: true,
        source: 'seed',
        note: 'univers de recherche vérifié',
        validFrom: '1970-01-01',
      },
    ])
  })

  it('never overrides an existing declaration and ignores instruments outside the universe', async () => {
    const instrumentId = deriveInstrumentId(universeEtf)
    const { ledger, recorded } = withClassifications([instrumentId])
    const writer = createLedgerWriter({ ledger, log: createLog().log })
    await writer.ingest({ source: 'powens', kind: 'test' }, () => [
      snapshotOf(universeEtf),
      snapshotOf({ ...universeEtf, isin: 'FR0000120271', name: 'Hors univers' }),
    ])

    expect(recorded).toEqual([])
  })
})

describe('createLedgerWriter', () => {
  it('writes a batch in one succeeded run, stamping source and run on every fact', async () => {
    const { ledger, calls } = createFakeLedger()
    const { events, log } = createLog()
    const outcome = await createLedgerWriter({ ledger, log }).ingest(
      {
        source: 'ibkr',
        kind: 'ibkr.flex_sync',
        requestId: 'req-1',
        logContext: { connectionId: 3 },
      },
      () => [
        {
          ...accountBatch('ibkr:U1'),
          snapshots: [
            {
              accountId: 'ibkr:U1',
              observedAt: AT,
              availableAt: AT,
              isComplete: true,
              includesCash: false,
              // Two listings of one ISIN become one line.
              lines: [
                {
                  instrument: WORLD_ETF,
                  quantity: '10',
                  costBasis: '900',
                  costBasisCurrency: 'EUR',
                  marketValue: '1000',
                  marketValueCurrency: 'EUR',
                },
                {
                  instrument: WORLD_ETF_OTHER_LISTING,
                  quantity: '3',
                  costBasis: '250',
                  costBasisCurrency: 'EUR',
                  marketValue: '330',
                  marketValueCurrency: 'USD',
                },
              ],
            },
          ],
          transactions: [transaction('t1'), transaction('t2')],
          skipped: { ibkrTradeWithoutDate: 1 },
        },
      ]
    )

    expect(outcome).toEqual({
      status: 'succeeded',
      ingestRunId: 7,
      stats: {
        'skipped.ibkrTradeWithoutDate': 1,
        accountsUpserted: 1,
        instrumentsResolved: 2,
        snapshotsCreated: 1,
        transactionsInserted: 2,
      },
    })
    expect(calls.snapshots[0]).toMatchObject({ source: 'ibkr', ingestRunId: 7 })
    expect(calls.snapshots[0]?.lines).toEqual([
      {
        instrumentId: 'isin:IE00B4L5Y983',
        quantity: '13',
        costBasis: '1150',
        costBasisCurrency: 'EUR',
      },
    ])
    expect(
      calls.transactionChunks[0]?.map(input => [
        input.source,
        input.ingestRunId,
        input.instrumentId,
      ])
    ).toEqual([
      ['ibkr', 7, 'isin:IE00B4L5Y983'],
      ['ibkr', 7, 'isin:IE00B4L5Y983'],
    ])
    // Identical instrument inputs are resolved once per run.
    expect(calls.instruments).toHaveLength(2)
    expect(calls.finished).toEqual([{ id: 7, status: 'succeeded', errorCode: null }])
    expect(events.at(-1)).toMatchObject({
      level: 'info',
      msg: 'ledger ingest finished',
      ledgerSource: 'ibkr',
      ingestKind: 'ibkr.flex_sync',
      requestId: 'req-1',
      connectionId: 3,
      status: 'succeeded',
    })
  })

  it('isolates a failing account and reports a partial run without logging payloads', async () => {
    const { ledger, calls } = createFakeLedger({ failAccounts: ['ibkr:U1'] })
    const { events, log } = createLog()
    const writer = createLedgerWriter({ ledger, log })
    const outcome = await writer.ingest({ source: 'ibkr', kind: 'ibkr.flex_sync' }, () => [
      accountBatch('ibkr:U1'),
      accountBatch('ibkr:U2'),
    ])

    expect(outcome.status).toBe('partial')
    expect(outcome.stats).toMatchObject({
      accountsFailed: 1,
      snapshotsFailed: 1,
      transactionsFailed: 1,
      accountsUpserted: 1,
      snapshotsCreated: 1,
      transactionsInserted: 1,
    })
    expect(calls.snapshots.map(snapshot => snapshot.accountId)).toEqual(['ibkr:U2'])
    expect(calls.finished).toEqual([{ id: 7, status: 'partial', errorCode: 'account:23503' }])
    const failure = events.find(event => event.msg === 'ledger write failed')
    expect(failure).toMatchObject({
      level: 'warn',
      stage: 'account',
      errCode: '23503',
      errTable: 'ledger_transaction',
    })
    expect(JSON.stringify(events)).not.toContain('SECRET LABEL')
    expect(JSON.stringify(events)).not.toContain('-20.5')
  })

  it('reports a failed run when nothing could be written', async () => {
    const { ledger } = createFakeLedger({ failAccounts: ['ibkr:U1'], failTransactions: true })
    const { log } = createLog()
    const outcome = await createLedgerWriter({ ledger, log }).ingest(
      { source: 'ibkr', kind: 'ibkr.flex_sync' },
      () => [accountBatch('ibkr:U1')]
    )
    expect(outcome.status).toBe('failed')
  })

  it('never throws: a run that cannot start or a mapping bug is logged and reported', async () => {
    const down = createFakeLedger({ failStart: true })
    const downLog = createLog()
    expect(
      await createLedgerWriter({ ledger: down.ledger, log: downLog.log }).ingest(
        { source: 'powens', kind: 'powens.connection_sync' },
        () => {
          throw new Error('unreachable')
        }
      )
    ).toEqual({ status: 'failed', ingestRunId: null, stats: {} })
    expect(downLog.events).toEqual([
      expect.objectContaining({
        level: 'error',
        msg: 'ledger ingest could not start',
        errCode: '23503',
      }),
    ])

    const { ledger, calls } = createFakeLedger()
    const { events, log } = createLog()
    const outcome = await createLedgerWriter({ ledger, log }).ingest(
      { source: 'powens', kind: 'powens.connection_sync' },
      () => {
        throw new TypeError('mapper bug')
      }
    )
    expect(outcome.status).toBe('failed')
    expect(calls.finished).toEqual([{ id: 7, status: 'failed', errorCode: 'mapping:TypeError' }])
    expect(
      events.some(event => event.msg === 'ledger write failed' && event.stage === 'mapping')
    ).toBe(true)
  })

  it('bounds each recordTransactions call', async () => {
    const { ledger, calls } = createFakeLedger()
    const { log } = createLog()
    const batch = {
      ...accountBatch('ibkr:U1'),
      snapshots: [],
      transactions: Array.from({ length: 1200 }, (_, index) => transaction(`t${index}`)),
    }
    const outcome = await createLedgerWriter({ ledger, log }).ingest(
      { source: 'ibkr', kind: 'ibkr.flex_sync' },
      () => [batch]
    )
    expect(calls.transactionChunks.map(chunk => chunk.length)).toEqual([500, 500, 200])
    expect(outcome.stats.transactionsInserted).toBe(1200)
  })

  it('records statement prices against resolved instruments with the run source', async () => {
    const { ledger, calls } = createFakeLedger()
    const { log } = createLog()
    const outcome = await createLedgerWriter({ ledger, log }).ingest(
      { source: 'powens', kind: 'powens.connection_sync' },
      () => [
        {
          ...emptyLedgerBatch(),
          prices: [
            {
              instrument: { ...WORLD_ETF, source: 'powens' },
              priceType: 'STATEMENT',
              priceAt: AT,
              value: '552.3',
              currency: 'EUR',
              availableAt: AT,
            },
          ],
        },
      ]
    )
    expect(calls.prices).toEqual([
      {
        instrumentId: 'isin:IE00B4L5Y983',
        priceType: 'STATEMENT',
        priceAt: AT,
        value: '552.3',
        currency: 'EUR',
        availableAt: AT,
        source: 'powens',
      },
    ])
    expect(outcome).toMatchObject({ status: 'succeeded', stats: { pricesInserted: 1 } })
  })
})

describe('safeLedgerErrorFields', () => {
  it('keeps SQLSTATE-level fields of a wrapped database error and drops its message', () => {
    expect(safeLedgerErrorFields(databaseError())).toEqual({
      errName: 'Error',
      errCode: '23503',
      errTable: 'ledger_transaction',
      errConstraint: 'ledger_transaction_account_id_ledger_account_id_fk',
    })
  })

  it('keeps a masked message for other errors', () => {
    expect(safeLedgerErrorFields(new Error('invalid decimal: "1,5"'))).toEqual({
      errName: 'Error',
      errMessage: 'invalid decimal: "…"',
    })
    expect(safeLedgerErrorFields('boom')).toEqual({ errName: 'string' })
  })
})
