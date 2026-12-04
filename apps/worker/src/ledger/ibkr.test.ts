import { describe, expect, it } from 'bun:test'
import { normalizeIbkrFlexStatement } from '@finance-os/external-investments/normalizer'
import { mapIbkrStatement, readIbkrStatementFacts } from './ibkr'

// Shapes from packages/external-investments/src/external-investments.test.ts,
// with the Flex attributes the ledger needs (toDate, reportDate, ibEntity).
const GENERATED_AT = '2026-05-01T08:00:00.000Z'
const FETCHED_AT = new Date('2026-05-01T08:00:03.000Z')

const CW8_POSITION = {
  accountId: 'U123',
  conid: '756733',
  isin: 'LU1681043599',
  symbol: 'CW8',
  description: 'Amundi MSCI World',
  assetCategory: 'ETF',
  currency: 'EUR',
  position: '3',
  positionValue: '1200',
  costBasisMoney: '1000',
  unrealizedPL: '200',
  reportDate: '20260430',
}
const AIR_LIQUIDE_POSITION = {
  accountId: 'U123',
  conid: '1234',
  isin: 'FR0000120073',
  symbol: 'AI',
  description: 'Air Liquide',
  assetCategory: 'STK',
  currency: 'EUR',
  position: '10',
  positionValue: '1800',
  costBasisMoney: '1500',
  reportDate: '20260430',
}

const flexStatement = (sections: Record<string, unknown>) => ({
  FlexStatement: {
    accountId: 'U123',
    fromDate: '20260430',
    toDate: '20260430',
    AccountInformation: {
      AccountInformation: {
        accountId: 'U123',
        accountType: 'Individual',
        currency: 'EUR',
        ibEntity: 'IBIE',
        dateOpened: '20210315',
      },
    },
    ...sections,
  },
})

const FULL_STATEMENT = flexStatement({
  OpenPositions: { OpenPosition: [CW8_POSITION, AIR_LIQUIDE_POSITION] },
  CashReport: {
    CashReportCurrency: [
      { accountId: 'U123', currency: 'BASE_SUMMARY', endingCash: '238.5' },
      { accountId: 'U123', currency: 'EUR', endingCash: '250.5' },
      { accountId: 'U123', currency: 'USD', endingCash: '-12' },
      { accountId: 'U123', currency: 'GBP', endingCash: '0' },
    ],
  },
  Trades: {
    Trade: [
      {
        accountId: 'U123',
        tradeID: 'T1',
        symbol: 'CW8',
        conid: '756733',
        buySell: 'BUY',
        quantity: '1',
        tradePrice: '400',
        tradeMoney: '400',
        netCash: '-401',
        currency: 'EUR',
        ibCommission: '-1',
        dateTime: '2026-04-30T14:00:00Z',
      },
      {
        accountId: 'U123',
        tradeID: 'T2',
        symbol: 'AI',
        conid: '1234',
        buySell: 'SELL',
        quantity: '-5',
        tradePrice: '180',
        tradeMoney: '-900',
        netCash: '898.75',
        currency: 'EUR',
        ibCommission: '-1.25',
        ibCommissionCurrency: 'USD',
        dateTime: '2026-04-29;15:30:00',
      },
      {
        accountId: 'U123',
        tradeID: 'T3',
        symbol: 'OLD',
        conid: '999',
        buySell: 'SELL',
        quantity: '-2',
        tradePrice: '50',
        tradeMoney: '-100',
        currency: 'EUR',
        dateTime: '2026-04-28T09:00:00Z',
      },
      // No dateTime nor tradeDate: the normalizer falls back to the sync time.
      { accountId: 'U123', tradeID: 'T4', symbol: 'CW8', conid: '756733', quantity: '1' },
    ],
  },
  CashTransactions: {
    CashTransaction: [
      {
        accountId: 'U123',
        transactionID: 'C1',
        type: 'Dividend',
        description: 'CW8(LU1681043599) Cash Dividend EUR 0.5 per Share',
        amount: '5',
        currency: 'EUR',
        dateTime: '2026-04-30',
      },
      {
        accountId: 'U123',
        transactionID: 'C2',
        type: 'Deposits/Withdrawals',
        amount: '-500',
        currency: 'EUR',
        dateTime: '2026-04-27',
      },
      {
        accountId: 'U123',
        transactionID: 'C3',
        type: 'Withholding Tax',
        amount: '-0.75',
        currency: 'EUR',
        dateTime: '2026-04-30',
      },
    ],
  },
})

const normalize = (statement: Record<string, unknown>) =>
  normalizeIbkrFlexStatement({
    connectionId: '1',
    generatedAt: GENERATED_AT,
    accountAlias: 'IBKR',
    queryId: 'q-daily',
    statement,
  })

const mapStatement = (statement: Record<string, unknown>) =>
  mapIbkrStatement({
    snapshot: normalize(statement),
    facts: readIbkrStatementFacts(statement),
    fetchedAt: FETCHED_AT,
  })

describe('readIbkrStatementFacts', () => {
  it('reads the report date, the OpenPositions section and the account entity', () => {
    const facts = readIbkrStatementFacts(FULL_STATEMENT)
    expect(facts.reportDate).toBe('2026-04-30')
    expect(facts.openPositionsReported).toBe(true)
    expect(facts.accounts.get('U123')).toEqual({ ibEntity: 'IBIE', dateOpened: '2021-03-15' })
    // An empty element still declares the section.
    expect(readIbkrStatementFacts(flexStatement({ OpenPositions: '' })).openPositionsReported).toBe(
      true
    )
    expect(readIbkrStatementFacts(flexStatement({})).openPositionsReported).toBe(false)
  })

  it('reads the latest statement of a daily-breakdown response', () => {
    const day = (toDate: string, endingCash: string) => ({
      accountId: 'U123',
      toDate,
      whenGenerated: '20260501;080000',
      AccountInformation: {
        AccountInformation: { accountId: 'U123', currency: 'EUR', ibEntity: 'IBIE' },
      },
      OpenPositions: '',
      CashReport: {
        CashReportCurrency: { accountId: 'U123', currency: 'EUR', endingCash },
      },
    })
    const statement = { FlexStatement: [day('20260428', '0'), day('20260430', '250')] }
    const facts = readIbkrStatementFacts(statement)
    expect(facts.reportDate).toBe('2026-04-30')
    expect(facts.openPositionsReported).toBe(true)
    expect([...facts.accounts.keys()]).toEqual(['U123'])

    // A cash-only account still yields one complete holding snapshot, at the latest day.
    const batch = mapStatement(statement)
    expect(batch.snapshots).toHaveLength(1)
    expect(batch.snapshots[0]?.includesCash).toBe(true)
    expect(batch.snapshots[0]?.lines.map(line => line.quantity)).toEqual(['250'])
  })
})

describe('mapIbkrStatement', () => {
  it('maps the account as an IBKR Ireland CTO', () => {
    expect(mapStatement(FULL_STATEMENT).accounts).toEqual([
      {
        id: 'ibkr:U123',
        wrapper: 'CTO',
        displayName: 'IBKR',
        currency: 'EUR',
        source: 'ibkr',
        sourceRef: 'U123',
        institution: 'Interactive Brokers',
        venueId: 'ibkr_ie',
        country: 'IE',
        openedAt: '2021-03-15',
        metadata: { accountType: 'Individual', ibEntity: 'IBIE' },
      },
    ])
  })

  it('writes one complete snapshot at the report date with CashReport cash', () => {
    const [snapshot] = mapStatement(FULL_STATEMENT).snapshots
    expect(snapshot?.observedAt.toISOString()).toBe('2026-04-30T23:59:59.999Z')
    expect(snapshot?.availableAt).toBe(FETCHED_AT)
    expect(snapshot?.isComplete).toBe(true)
    expect(snapshot?.includesCash).toBe(true)
    expect(snapshot?.lines).toEqual([
      {
        instrument: {
          kind: 'etf',
          name: 'Amundi MSCI World',
          source: 'ibkr',
          currency: 'EUR',
          isin: 'LU1681043599',
          aliases: [{ scheme: 'IBKR_CONID', value: '756733' }],
          fallbackKey: 'conid:756733',
        },
        quantity: '3',
        costBasis: '1000',
        costBasisCurrency: 'EUR',
        marketValue: '1200',
        marketValueCurrency: 'EUR',
      },
      // assetCategory STK is not classified by the normalizer: kind stays `other`.
      expect.objectContaining({
        instrument: expect.objectContaining({ kind: 'other', isin: 'FR0000120073' }),
        quantity: '10',
      }),
      expect.objectContaining({
        instrument: { kind: 'cash', name: 'EUR cash', currency: 'EUR', source: 'ibkr' },
        quantity: '250.5',
      }),
      // A negative balance is a debt the snapshot must show; a zero balance is no holding.
      expect.objectContaining({
        instrument: expect.objectContaining({ kind: 'cash', currency: 'USD' }),
        quantity: '-12',
      }),
    ])
  })

  it('maps trades with cash-signed amounts, direction from the signed quantity and separate foreign fees', () => {
    const batch = mapStatement(FULL_STATEMENT)
    const trades = batch.transactions.filter(draft => draft.sourceKey.includes(':trade:'))
    expect(trades).toEqual([
      {
        sourceKey: 'ibkr:U123:trade:T1',
        accountId: 'ibkr:U123',
        kind: 'BUY',
        instrument: expect.objectContaining({ isin: 'LU1681043599' }),
        quantity: '1',
        unitPrice: '400',
        grossAmount: '-400',
        fees: '1',
        currency: 'EUR',
        occurredAt: new Date('2026-04-30T14:00:00.000Z'),
        availableAt: FETCHED_AT,
        label: 'CW8',
        externalId: 'T1',
      },
      expect.objectContaining({
        sourceKey: 'ibkr:U123:trade:T2',
        kind: 'SELL',
        quantity: '5',
        grossAmount: '900',
        fees: null,
        occurredAt: new Date('2026-04-29T15:30:00.000Z'),
      }),
      {
        sourceKey: 'ibkr:U123:trade:T2:fee',
        accountId: 'ibkr:U123',
        kind: 'FEE',
        grossAmount: '-1.25',
        currency: 'USD',
        occurredAt: new Date('2026-04-29T15:30:00.000Z'),
        availableAt: FETCHED_AT,
        label: 'Commission AI',
        externalId: 'T2',
      },
      // A security no longer held keeps its contract id as identity.
      expect.objectContaining({
        sourceKey: 'ibkr:U123:trade:T3',
        kind: 'SELL',
        instrument: expect.objectContaining({
          aliases: [{ scheme: 'IBKR_CONID', value: '999' }],
          fallbackKey: 'conid:999',
        }),
      }),
    ])
    expect(batch.skipped).toEqual({ ibkrTradeWithoutDate: 1 })
  })

  it('maps cash movements by type and sign', () => {
    const cash = mapStatement(FULL_STATEMENT).transactions.filter(draft =>
      draft.sourceKey.includes(':cash:')
    )
    expect(
      cash.map(draft => [draft.sourceKey, draft.kind, draft.grossAmount, draft.label])
    ).toEqual([
      ['ibkr:U123:cash:C1', 'DIVIDEND', '5', 'CW8(LU1681043599) Cash Dividend EUR 0.5 per Share'],
      // IBKR files withdrawals under "Deposits/Withdrawals": the sign decides.
      ['ibkr:U123:cash:C2', 'WITHDRAWAL', '-500', 'Deposits/Withdrawals'],
      ['ibkr:U123:cash:C3', 'TAX', '-0.75', 'Withholding Tax'],
    ])
    expect(cash[0]?.occurredAt).toEqual(new Date('2026-04-30T00:00:00.000Z'))
  })

  it('says nothing about holdings when the statement has no OpenPositions section', () => {
    const batch = mapStatement(
      flexStatement({
        CashReport: {
          CashReportCurrency: { accountId: 'U123', currency: 'EUR', endingCash: '10' },
        },
      })
    )
    expect(batch.snapshots).toEqual([])
    expect(batch.skipped).toEqual({ ibkrStatementWithoutOpenPositions: 1 })
  })

  it('records a sold-out account as a snapshot holding only its cash', () => {
    const batch = mapStatement(
      flexStatement({
        OpenPositions: '',
        CashReport: {
          CashReportCurrency: { accountId: 'U123', currency: 'EUR', endingCash: '3200' },
        },
      })
    )
    expect(batch.snapshots.map(snapshot => snapshot.lines.map(line => line.quantity))).toEqual([
      ['3200'],
    ])
  })

  it('does not claim completeness with a position of unknown quantity', () => {
    const { position: _position, ...withoutQuantity } = CW8_POSITION
    const batch = mapStatement(
      flexStatement({ OpenPositions: { OpenPosition: [withoutQuantity, AIR_LIQUIDE_POSITION] } })
    )
    expect(batch.snapshots).toEqual([])
    expect(batch.skipped).toEqual({ ibkrSnapshotWithUnknownQuantity: 1 })
  })

  it('keeps only the latest report date of a multi-day statement', () => {
    const batch = mapStatement(
      flexStatement({
        OpenPositions: {
          OpenPosition: [
            { ...AIR_LIQUIDE_POSITION, reportDate: '20260429' },
            { ...CW8_POSITION, reportDate: '20260430' },
          ],
        },
      })
    )
    const [snapshot] = batch.snapshots
    expect(snapshot?.lines.map(line => line.instrument.isin)).toEqual(['LU1681043599'])
    // No CashReport: cash is not part of this picture.
    expect(snapshot?.includesCash).toBe(false)
  })

  it('keeps derived market-cache valuations out of the facts', () => {
    const statement = flexStatement({
      OpenPositions: { OpenPosition: [{ ...CW8_POSITION, positionValue: undefined }] },
    })
    const normalized = normalize(statement)
    const enriched = {
      ...normalized,
      positions: normalized.positions.map(position => ({
        ...position,
        providerValue: '1210',
        normalizedValue: '1210',
        valueSource: 'market_cache' as const,
      })),
    }
    const [snapshot] = mapIbkrStatement({
      snapshot: enriched,
      facts: readIbkrStatementFacts(statement),
      fetchedAt: FETCHED_AT,
    }).snapshots
    expect(snapshot?.lines[0]).not.toHaveProperty('marketValue')
    expect(snapshot?.lines[0]?.costBasis).toBe('1000')
  })

  it('observes a same-day statement no later than when it was fetched', () => {
    const statement = flexStatement({ OpenPositions: { OpenPosition: CW8_POSITION } })
    const [snapshot] = mapIbkrStatement({
      snapshot: normalize(statement),
      facts: readIbkrStatementFacts(statement),
      fetchedAt: new Date('2026-04-30T18:00:00.000Z'),
    }).snapshots
    expect(snapshot?.observedAt.toISOString()).toBe('2026-04-30T18:00:00.000Z')
  })

  it('leaves the country unknown for an unlisted entity and flags an assumed currency', () => {
    const statement = {
      FlexStatement: {
        toDate: '20260430',
        AccountInformation: { accountId: 'U9', ibEntity: 'IBXX' },
        OpenPositions: { OpenPosition: { ...CW8_POSITION, accountId: 'U9' } },
      },
    }
    const [account] = mapStatement(statement).accounts
    expect(account).toMatchObject({
      id: 'ibkr:U9',
      country: null,
      venueId: 'ibkr',
      currency: 'EUR',
      metadata: { ibEntity: 'IBXX', currencyAssumed: true },
    })
  })

  it('skips the normalizer stand-in account of a statement that names none', () => {
    const statement = {
      FlexStatement: {
        toDate: '20260430',
        Trades: {
          Trade: { tradeID: 'T9', symbol: 'CW8', quantity: '1', dateTime: '2026-04-30T14:00:00Z' },
        },
      },
    }
    const batch = mapStatement(statement)
    expect(batch.accounts).toEqual([])
    expect(batch.transactions).toEqual([])
    expect(batch.skipped).toEqual({ ibkrUnidentifiedAccount: 1, ibkrRecordForUnknownAccount: 1 })
  })
})
