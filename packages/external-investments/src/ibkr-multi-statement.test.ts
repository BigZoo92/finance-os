import { describe, expect, it } from 'bun:test'
import { ExternalInvestmentProviderError } from './errors'
import { parseIbkrFlexXml } from './ibkr-flex-client'
import {
  listIbkrFlexStatements,
  normalizeIbkrFlexStatement,
  selectLatestIbkrFlexStatements,
} from './normalizer'

const GENERATED_AT = '2026-12-04T08:00:00.000Z'

const parseStatement = (xml: string) => {
  const parsed = parseIbkrFlexXml(xml)
  if (parsed.kind !== 'statement') throw new Error('expected a statement')
  return parsed.statement
}

const normalize = (statement: Record<string, unknown>) =>
  normalizeIbkrFlexStatement({
    connectionId: 'ibkr:flex',
    generatedAt: GENERATED_AT,
    accountAlias: 'IBKR',
    queryId: 'q-daily',
    statement,
  })

const dailyStatement = ({
  toDate,
  endingCash,
  positions = '',
  trades = '',
  cashTransactions = '',
}: {
  toDate: string
  endingCash: string
  positions?: string
  trades?: string
  cashTransactions?: string
}) => `
  <FlexStatement accountId="U100" fromDate="${toDate}" toDate="${toDate}" period="Last365CalendarDays" whenGenerated="20261204;080000">
    <AccountInformation accountId="U100" accountType="Individual" currency="EUR" />
    <EquitySummaryInBase>
      <EquitySummaryByReportDateInBase accountId="U100" currency="EUR" reportDate="${toDate}" cash="${endingCash}" total="${endingCash}" />
    </EquitySummaryInBase>
    <CashReport>
      <CashReportCurrency accountId="U100" currency="BASE_SUMMARY" endingCash="${endingCash}" />
      <CashReportCurrency accountId="U100" currency="EUR" endingCash="${endingCash}" endingSettledCash="${endingCash}" />
    </CashReport>
    <OpenPositions>${positions}</OpenPositions>
    <Trades>${trades}</Trades>
    <CashTransactions>${cashTransactions}</CashTransactions>
  </FlexStatement>`

const flexResponse = (statements: string[]) => `
  <FlexQueryResponse queryName="Activity" type="AF">
    <FlexStatements count="${statements.length}">${statements.join('')}</FlexStatements>
  </FlexQueryResponse>`

const DEPOSIT = `<CashTransaction accountId="U100" currency="EUR" type="Deposits/Withdrawals" description="Deposit" amount="500" dateTime="20261201" transactionID="CT-1" />`
const BUY = `<Trade accountId="U100" symbol="CW8" conid="42" currency="EUR" buySell="BUY" quantity="2" tradePrice="500" tradeMoney="1000" netCash="-1001" ibCommission="-1" dateTime="20261203;100000" tradeID="T-1" assetCategory="STK" />`
const POSITION = `<OpenPosition accountId="U100" symbol="CW8" conid="42" description="Amundi MSCI World" assetCategory="STK" currency="EUR" position="2" marketValue="1010" costBasisMoney="1001" reportDate="20261203" />`

/** Three business days: two cash-only days, then a day with a purchase and an open position. */
const DAILY_RESPONSE = flexResponse([
  dailyStatement({ toDate: '20261201', endingCash: '500', cashTransactions: DEPOSIT }),
  // IBKR repeats a movement when statements overlap: it must be counted once.
  dailyStatement({ toDate: '20261202', endingCash: '1500', cashTransactions: DEPOSIT }),
  dailyStatement({
    toDate: '20261203',
    endingCash: '499',
    positions: POSITION,
    trades: BUY,
  }),
])

describe('IBKR Flex multi-statement responses', () => {
  it('keeps every FlexStatement of a daily-breakdown response', () => {
    const statement = parseStatement(DAILY_RESPONSE)
    expect(listIbkrFlexStatements(statement)).toHaveLength(3)
    const latest = selectLatestIbkrFlexStatements(statement)
    expect(latest).toHaveLength(1)
    expect(latest[0]?.toDate).toBe('20261203')
  })

  it('takes positions and cash from the latest statement and activity from all of them', () => {
    const snapshot = normalize(parseStatement(DAILY_RESPONSE))

    expect(snapshot.accounts).toHaveLength(1)
    expect(snapshot.accounts[0]?.accountExternalId).toBe('U100')
    expect(snapshot.accounts[0]?.degradedReasons).toEqual([])

    // One security position plus the latest day's EUR cash, never earlier days' cash.
    expect(snapshot.positions.map(position => position.positionKey).sort()).toEqual([
      'ibkr:U100:cash:EUR',
      'ibkr:ibkr:flex:U100:ibkr:42',
    ])
    const cash = snapshot.positions.find(position => position.assetClass === 'cash')
    expect(cash?.normalizedValue).toBe('499')
    expect(cash?.valueSource).toBe('provider_reported')
    const security = snapshot.positions.find(position => position.assetClass !== 'cash')
    expect(security?.normalizedValue).toBe('1010')

    // The equity summary is the latest day's, too.
    expect(snapshot.accounts[0]?.metadata).toMatchObject({
      equitySummary: { reportDate: '20261203', cash: '499' },
      cashReportPresent: true,
    })

    // The deposit repeated in two statements is counted once; the trade is kept.
    expect(snapshot.cashFlows.map(flow => flow.providerCashFlowId)).toEqual(['CT-1'])
    expect(snapshot.trades.map(trade => trade.providerTradeId)).toEqual(['T-1'])

    expect(snapshot.rawImports[0]?.payload).toEqual({
      queryId: 'q-daily',
      statementCount: 3,
      snapshotStatementCount: 1,
      accountRowCount: 1,
      positionRowCount: 1,
      tradeRowCount: 1,
      cashRowCount: 1,
      cashReportAccountCount: 1,
      equitySummaryAccountCount: 1,
    })
  })

  it('surfaces a cash-only latest day as a valued cash position', () => {
    const statement = parseStatement(
      flexResponse([
        dailyStatement({ toDate: '20261201', endingCash: '0' }),
        dailyStatement({ toDate: '20261202', endingCash: '250' }),
        dailyStatement({ toDate: '20261203', endingCash: '300' }),
      ])
    )
    const snapshot = normalize(statement)
    expect(snapshot.positions).toHaveLength(1)
    expect(snapshot.positions[0]).toMatchObject({
      assetClass: 'cash',
      currency: 'EUR',
      normalizedValue: '300',
      valueCurrency: 'EUR',
      valueSource: 'provider_reported',
    })
    expect(snapshot.degradedReasons).toEqual([])
  })

  it('orders statements by toDate, then whenGenerated, regardless of document order', () => {
    const statement = parseStatement(
      flexResponse([
        dailyStatement({ toDate: '20261203', endingCash: '300' }),
        dailyStatement({ toDate: '20261201', endingCash: '100' }),
        dailyStatement({ toDate: '20261202', endingCash: '200' }),
      ])
    )
    expect(normalize(statement).positions[0]?.normalizedValue).toBe('300')
  })

  it('keeps one latest statement per account', () => {
    const statement = parseStatement(
      flexResponse([
        dailyStatement({ toDate: '20261202', endingCash: '200' }),
        `<FlexStatement accountId="U200" toDate="20261201" whenGenerated="20261204;080000">
          <AccountInformation accountId="U200" currency="EUR" />
          <CashReport><CashReportCurrency accountId="U200" currency="EUR" endingCash="70" /></CashReport>
        </FlexStatement>`,
        dailyStatement({ toDate: '20261201', endingCash: '100' }),
      ])
    )
    const snapshot = normalize(statement)
    expect(snapshot.accounts.map(account => account.accountExternalId)).toEqual(['U100', 'U200'])
    expect(
      snapshot.positions.map(position => [position.accountExternalId, position.normalizedValue])
    ).toEqual([
      ['U100', '200'],
      ['U200', '70'],
    ])
  })

  it('attributes rows without an accountId field to their statement account', () => {
    const statement = parseStatement(
      flexResponse([
        `<FlexStatement accountId="U300" toDate="20261203" whenGenerated="20261204;080000">
          <AccountInformation accountId="U300" currency="EUR" />
          <CashReport><CashReportCurrency currency="EUR" endingCash="42" /></CashReport>
        </FlexStatement>`,
      ])
    )
    const snapshot = normalize(statement)
    expect(snapshot.positions.map(position => position.positionKey)).toEqual(['ibkr:U300:cash:EUR'])
  })

  it('still reports no activity when every statement is empty', () => {
    const empty = (toDate: string) =>
      `<FlexStatement accountId="U100" toDate="${toDate}" whenGenerated="20261204;080000">
        <AccountInformation accountId="U100" currency="EUR" />
        <OpenPositions /><Trades /><CashTransactions />
      </FlexStatement>`
    const statement = parseStatement(flexResponse([empty('20261201'), empty('20261202')]))
    try {
      normalize(statement)
      throw new Error('expected PROVIDER_NO_ACTIVITY')
    } catch (error) {
      expect(error).toBeInstanceOf(ExternalInvestmentProviderError)
      expect((error as ExternalInvestmentProviderError).code).toBe('PROVIDER_NO_ACTIVITY')
    }
  })
})

describe('IBKR Flex single-statement responses (regression)', () => {
  const SINGLE_RESPONSE = flexResponse([
    dailyStatement({
      toDate: '20261203',
      endingCash: '499',
      positions: POSITION,
      trades: BUY,
      cashTransactions: DEPOSIT,
    }),
  ])

  it('parses one FlexStatement as before and normalizes all its sections', () => {
    const statement = parseStatement(SINGLE_RESPONSE)
    expect(listIbkrFlexStatements(statement)).toHaveLength(1)

    const snapshot = normalize(statement)
    expect(snapshot.accounts.map(account => account.accountExternalId)).toEqual(['U100'])
    expect(snapshot.positions.map(position => position.positionKey)).toEqual([
      'ibkr:ibkr:flex:U100:ibkr:42',
      'ibkr:U100:cash:EUR',
    ])
    expect(snapshot.trades.map(trade => trade.tradeKey)).toEqual(['ibkr:ibkr:flex:T-1'])
    expect(snapshot.cashFlows.map(flow => flow.cashFlowKey)).toEqual(['ibkr:ibkr:flex:CT-1'])
    expect(snapshot.rawImports[0]?.payload).toMatchObject({
      statementCount: 1,
      snapshotStatementCount: 1,
      positionRowCount: 1,
      tradeRowCount: 1,
      cashRowCount: 1,
    })
  })

  it('normalizes a bare FlexStatement object and its wrapped form identically', () => {
    const wrapped = parseStatement(SINGLE_RESPONSE)
    const bare = wrapped.FlexStatement as Record<string, unknown>
    expect(normalize(bare)).toEqual(normalize(wrapped))
  })

  it('keeps the FlexStatement key for a response without FlexQueryResponse', () => {
    const statement = parseStatement(
      dailyStatement({ toDate: '20261203', endingCash: '10' }).trim()
    )
    expect(listIbkrFlexStatements(statement)).toHaveLength(1)
    expect(normalize(statement).positions[0]?.normalizedValue).toBe('10')
  })
})
