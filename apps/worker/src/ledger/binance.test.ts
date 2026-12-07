import { describe, expect, it } from 'bun:test'
import type { BinanceCashFlow, BinanceTrade } from '@finance-os/external-investments/binance'
import { normalizeBinanceSnapshot } from '@finance-os/external-investments/normalizer'
import { mapBinanceSnapshot, splitBinanceSymbol } from './binance'

// Shapes from packages/external-investments/src/external-investments.test.ts.
const GENERATED_AT = '2026-05-01T08:00:00.000Z'
const FETCHED_AT = new Date('2026-05-01T08:00:04.000Z')
const EARLIER = Date.parse('2026-04-30T10:00:00.000Z')

const trade = (overrides: Partial<BinanceTrade> & Pick<BinanceTrade, 'id' | 'symbol'>) => ({
  price: '40000',
  qty: '0.1',
  quoteQty: '4000',
  commission: '4',
  commissionAsset: 'USDT',
  time: EARLIER,
  isBuyer: true,
  ...overrides,
})

const normalize = ({
  trades = [],
  deposits = [],
  withdrawals = [],
}: {
  trades?: BinanceTrade[]
  deposits?: BinanceCashFlow[]
  withdrawals?: BinanceCashFlow[]
}) =>
  normalizeBinanceSnapshot({
    connectionId: '2',
    generatedAt: GENERATED_AT,
    accountAlias: 'Binance Spot',
    accountInfo: {
      accountType: 'SPOT',
      balances: [
        { asset: 'BTC', free: '0.1', locked: '0.0' },
        { asset: 'EUR', free: '125.5', locked: '0' },
        { asset: 'USDT', free: '500', locked: '0' },
        { asset: 'ETH', free: '0', locked: '0' },
      ],
    },
    trades,
    deposits,
    withdrawals,
    coins: [{ coin: 'BTC', name: 'Bitcoin' }],
  })

const map = (input: Parameters<typeof normalize>[0] = {}) =>
  mapBinanceSnapshot({ snapshot: normalize(input), fetchedAt: FETCHED_AT })

describe('splitBinanceSymbol', () => {
  it('splits on the longest known quote asset', () => {
    expect(splitBinanceSymbol('BTCUSDT')).toEqual({ base: 'BTC', quote: 'USDT' })
    expect(splitBinanceSymbol('BTCFDUSD')).toEqual({ base: 'BTC', quote: 'FDUSD' })
    expect(splitBinanceSymbol('ethbtc')).toEqual({ base: 'ETH', quote: 'BTC' })
    expect(splitBinanceSymbol('EURUSDT')).toEqual({ base: 'EUR', quote: 'USDT' })
    expect(splitBinanceSymbol('USDT')).toBeNull()
    expect(splitBinanceSymbol('ABCXYZ')).toBeNull()
  })
})

describe('mapBinanceSnapshot', () => {
  it('maps the Spot wallet as a CRYPTO account at Binance France', () => {
    expect(map().accounts).toEqual([
      {
        id: 'binance:spot',
        wrapper: 'CRYPTO',
        displayName: 'Binance Spot',
        currency: 'EUR',
        source: 'binance',
        sourceRef: 'binance:spot',
        institution: 'Binance',
        venueId: 'binance_fr',
        metadata: { accountType: 'SPOT', currencyAssumed: true },
      },
    ])
  })

  it('writes the balances as one complete snapshot observed at the sync time', () => {
    const [snapshot] = map().snapshots
    expect(snapshot).toMatchObject({
      accountId: 'binance:spot',
      observedAt: new Date(GENERATED_AT),
      availableAt: FETCHED_AT,
      isComplete: true,
      includesCash: true,
    })
    expect(snapshot?.lines).toEqual([
      {
        instrument: {
          kind: 'crypto',
          name: 'Bitcoin',
          source: 'binance',
          aliases: [{ scheme: 'BINANCE_ASSET', value: 'BTC' }],
        },
        // Spot balances carry no valuation: value and cost stay unknown.
        quantity: '0.1',
      },
      {
        instrument: { kind: 'cash', name: 'EUR cash', currency: 'EUR', source: 'binance' },
        quantity: '125.5',
        marketValue: '125.5',
        marketValueCurrency: 'EUR',
      },
      {
        instrument: {
          kind: 'stablecoin',
          name: 'USDT',
          source: 'binance',
          aliases: [{ scheme: 'BINANCE_ASSET', value: 'USDT' }],
        },
        quantity: '500',
      },
    ])
  })

  it('keeps ticker-resolved valuations out of the facts', () => {
    const normalized = normalize({})
    const valued = {
      ...normalized,
      positions: normalized.positions.map(position =>
        position.symbol === 'BTC'
          ? {
              ...position,
              providerValue: '5600',
              normalizedValue: '5600',
              valueCurrency: 'EUR',
              valueSource: 'market_resolved' as const,
              valueAsOf: '2026-05-01T08:00:02.000Z',
            }
          : position
      ),
    }
    const [snapshot] = mapBinanceSnapshot({ snapshot: valued, fetchedAt: FETCHED_AT }).snapshots
    expect(snapshot?.observedAt).toEqual(new Date(GENERATED_AT))
    expect(snapshot?.lines[0]).toEqual({
      instrument: expect.objectContaining({ name: 'Bitcoin' }),
      quantity: '0.1',
    })
  })

  it('maps crypto-for-crypto trades as exchanges with the commission in the quote asset', () => {
    const [exchange] = map({ trades: [trade({ id: 42, symbol: 'BTCUSDT' })] }).transactions
    expect(exchange).toEqual({
      sourceKey: 'binance:spot:trade:BTCUSDT:42',
      accountId: 'binance:spot',
      occurredAt: new Date(EARLIER),
      availableAt: FETCHED_AT,
      label: 'BTCUSDT',
      externalId: '42',
      kind: 'CRYPTO_EXCHANGE',
      // Bought BTC with USDT: USDT given, BTC received.
      instrument: expect.objectContaining({
        kind: 'stablecoin',
        aliases: [{ scheme: 'BINANCE_ASSET', value: 'USDT' }],
      }),
      quantity: '4000',
      counterInstrument: expect.objectContaining({ name: 'Bitcoin' }),
      counterQuantity: '0.1',
      unitPrice: '40000',
      currency: 'USDT',
      fees: '4',
    })
  })

  it('maps fiat trades as BUY or SELL of the crypto leg and other-asset commissions as fees of their own', () => {
    const batch = map({
      trades: [
        trade({
          id: 43,
          symbol: 'BTCEUR',
          price: '38000',
          qty: '0.05',
          quoteQty: '1900',
          commission: '0.00005',
          commissionAsset: 'BTC',
        }),
        trade({
          id: 44,
          symbol: 'ETHBTC',
          price: '0.05',
          qty: '1',
          quoteQty: '0.05',
          commission: '0.0001',
          commissionAsset: 'BNB',
          isBuyer: false,
        }),
        trade({
          id: 45,
          symbol: 'EURUSDT',
          price: '1.08',
          qty: '100',
          quoteQty: '108',
          commission: '0.108',
          commissionAsset: 'USDT',
          isBuyer: false,
        }),
      ],
    })
    const summary = batch.transactions.map(draft => ({
      key: draft.sourceKey,
      kind: draft.kind,
      asset: draft.instrument?.aliases?.[0]?.value ?? draft.instrument?.currency,
      quantity: draft.quantity,
      counter: draft.counterInstrument?.aliases?.[0]?.value ?? null,
      counterQuantity: draft.counterQuantity ?? null,
      unitPrice: draft.unitPrice ?? null,
      grossAmount: draft.grossAmount ?? null,
      fees: draft.fees ?? null,
      currency: draft.currency,
    }))
    expect(summary).toEqual([
      {
        key: 'binance:spot:trade:BTCEUR:43',
        kind: 'BUY',
        asset: 'BTC',
        quantity: '0.05',
        counter: null,
        counterQuantity: null,
        unitPrice: '38000',
        grossAmount: '-1900',
        fees: null,
        currency: 'EUR',
      },
      {
        key: 'binance:spot:trade:BTCEUR:43:fee',
        kind: 'FEE',
        asset: 'BTC',
        quantity: '0.00005',
        counter: null,
        counterQuantity: null,
        unitPrice: null,
        grossAmount: '-0.00005',
        fees: null,
        currency: 'BTC',
      },
      {
        key: 'binance:spot:trade:ETHBTC:44',
        kind: 'CRYPTO_EXCHANGE',
        asset: 'ETH',
        quantity: '1',
        counter: 'BTC',
        counterQuantity: '0.05',
        unitPrice: '0.05',
        grossAmount: null,
        fees: null,
        currency: 'BTC',
      },
      {
        key: 'binance:spot:trade:ETHBTC:44:fee',
        kind: 'FEE',
        asset: 'BNB',
        quantity: '0.0001',
        counter: null,
        counterQuantity: null,
        unitPrice: null,
        grossAmount: '-0.0001',
        fees: null,
        currency: 'BNB',
      },
      // Selling EUR for USDT acquires the crypto leg; the pair price is not EUR per USDT.
      {
        key: 'binance:spot:trade:EURUSDT:45',
        kind: 'BUY',
        asset: 'USDT',
        quantity: '108',
        counter: null,
        counterQuantity: null,
        unitPrice: null,
        grossAmount: '-100',
        fees: null,
        currency: 'EUR',
      },
      expect.objectContaining({ key: 'binance:spot:trade:EURUSDT:45:fee', asset: 'USDT' }),
    ])
  })

  it('skips trades it cannot read', () => {
    const { isBuyer: _isBuyer, ...withoutSide } = trade({ id: 47, symbol: 'BTCUSDT' })
    const batch = map({ trades: [trade({ id: 46, symbol: 'ABCXYZ' }), withoutSide] })
    expect(batch.transactions).toEqual([])
    expect(batch.skipped).toEqual({
      binanceTradeWithUnknownPair: 1,
      binanceTradeWithoutDirection: 1,
    })
  })

  it('maps final transfers, voids failed ones and leaves pending ones for a later sync', () => {
    const batch = map({
      deposits: [
        {
          id: 'dep-1',
          amount: '500',
          coin: 'USDT',
          insertTime: EARLIER,
          transactionFee: '0',
          status: 1,
          network: 'TRX',
        },
        { id: 'dep-2', amount: '1', coin: 'ETH', insertTime: EARLIER, status: 0 },
      ],
      withdrawals: [
        {
          id: 'wd-1',
          amount: '0.01',
          coin: 'BTC',
          applyTime: '2026-04-30 10:00:00',
          completeTime: '2026-04-30 10:05:00',
          transactionFee: '0.0001',
          status: 6,
        },
        { id: 'wd-2', amount: '0.02', coin: 'BTC', applyTime: '2026-04-30 11:00:00', status: 3 },
        { id: 'wd-3', amount: '0.03', coin: 'BTC', applyTime: '2026-04-30 12:00:00', status: 4 },
      ],
    })
    expect(batch.transactions).toEqual([
      {
        sourceKey: 'binance:spot:deposit:dep-1',
        accountId: 'binance:spot',
        kind: 'TRANSFER_IN',
        instrument: expect.objectContaining({
          aliases: [{ scheme: 'BINANCE_ASSET', value: 'USDT' }],
        }),
        quantity: '500',
        fees: null,
        currency: 'USDT',
        occurredAt: new Date(EARLIER),
        availableAt: FETCHED_AT,
        label: 'TRX',
        externalId: 'dep-1',
        isVoid: false,
      },
      expect.objectContaining({
        sourceKey: 'binance:spot:withdrawal:wd-1',
        kind: 'TRANSFER_OUT',
        quantity: '0.01',
        fees: '0.0001',
        currency: 'BTC',
        // Binance times without an offset are UTC.
        occurredAt: new Date('2026-04-30T10:05:00.000Z'),
        isVoid: false,
      }),
      expect.objectContaining({ sourceKey: 'binance:spot:withdrawal:wd-2', isVoid: true }),
    ])
    expect(batch.skipped).toEqual({ binancePendingTransfer: 2 })
  })

  it('skips a transfer the normalizer could only date with the sync time', () => {
    const batch = map({ deposits: [{ id: 'dep-3', amount: '5', coin: 'USDT', status: 1 }] })
    expect(batch.transactions).toEqual([])
    expect(batch.skipped).toEqual({ binanceTransferWithoutDate: 1 })
  })

  it('writes no snapshot when holdings are not part of the batch', () => {
    const batch = mapBinanceSnapshot({
      snapshot: normalize({}),
      fetchedAt: FETCHED_AT,
      holdings: false,
    })
    expect(batch.snapshots).toEqual([])
    expect(batch.accounts).toHaveLength(1)
  })
})
