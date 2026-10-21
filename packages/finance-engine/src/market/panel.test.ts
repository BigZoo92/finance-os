import { describe, expect, it } from 'bun:test'
import { createMarketIndex } from './panel'
import type {
  CorporateEvent,
  DailyBar,
  MarketInstrument,
  MarketStore,
  SeriesObservation,
} from './types'

const instrument = (id: string, overrides: Partial<MarketInstrument> = {}): MarketInstrument => ({
  id,
  name: id,
  kind: 'etf',
  assetClass: 'equity',
  currency: 'EUR',
  calendar: 'XPAR',
  distribution: 'distributing',
  isBroadIndex: true,
  peaEligible: true,
  listedFrom: '2020-01-01',
  tradable: true,
  ...overrides,
})

const bar = (instrumentId: string, session: string, close: number, extra: Partial<DailyBar> = {}) =>
  ({
    instrumentId,
    session,
    open: close,
    high: close,
    low: close,
    close,
    volume: 1000,
    currency: 'EUR',
    priceBasis: 'raw',
    availableAt: `${session}T17:00:00.000Z`,
    recordedAt: `${session}T18:00:00.000Z`,
    source: 'test',
    version: 1,
    ...extra,
  }) satisfies DailyBar

const baseStore = (): MarketStore => ({
  instruments: [instrument('A')],
  bars: [
    bar('A', '2024-01-02', 100),
    bar('A', '2024-01-03', 102),
    bar('A', '2024-01-04', 99),
    bar('A', '2024-01-05', 101),
  ],
  events: [],
  fx: [],
  series: [],
  compositions: [],
})

const CUTOFF = '2024-01-05T20:00:00.000Z'

const snapshot = (store: MarketStore, cutoff = CUTOFF, mode: 'replay' | 'research' = 'replay') => {
  const panel = createMarketIndex(store).panelAt(cutoff, mode)
  return {
    closes: [...panel.closes('A').values],
    returns: [...panel.totalReturns('A').values],
    dates: [...panel.totalReturns('A').dates],
  }
}

describe('point-in-time panel', () => {
  it('rebuilds simple total returns from closes', () => {
    const view = snapshot(baseStore())
    expect(view.dates).toEqual(['2024-01-03', '2024-01-04', '2024-01-05'])
    expect(view.returns[0]).toBeCloseTo(0.02, 12)
    expect(view.returns[1]).toBeCloseTo(99 / 102 - 1, 12)
  })

  it('never shows a bar available after the cutoff', () => {
    const store = baseStore()
    const panel = createMarketIndex(store).panelAt('2024-01-04T12:00:00.000Z', 'replay')
    // The 2024-01-04 bar is only available at 17:00.
    expect([...panel.closes('A').dates]).toEqual(['2024-01-02', '2024-01-03'])
    expect(panel.audit().hidden.bars).toBe(2)
  })

  it('applies a price correction only once it is known', () => {
    const store = baseStore()
    const corrected: MarketStore = {
      ...store,
      bars: [
        ...store.bars,
        bar('A', '2024-01-03', 103, {
          version: 2,
          availableAt: '2024-01-10T09:00:00.000Z',
          recordedAt: '2024-01-10T09:00:00.000Z',
        }),
      ],
    }
    expect(snapshot(corrected)).toEqual(snapshot(store))
    const later = createMarketIndex(corrected).panelAt('2024-01-11T00:00:00.000Z', 'replay')
    expect(later.closes('A').values[1]).toBe(103)
  })

  describe('look-ahead canaries: injected future knowledge changes nothing', () => {
    const inject = (extra: Partial<MarketStore>): MarketStore => {
      const store = baseStore()
      return {
        instruments: [...store.instruments, ...(extra.instruments ?? [])],
        bars: [...store.bars, ...(extra.bars ?? [])],
        events: [...store.events, ...(extra.events ?? [])],
        fx: [...store.fx, ...(extra.fx ?? [])],
        series: [...store.series, ...(extra.series ?? [])],
        compositions: [...store.compositions, ...(extra.compositions ?? [])],
      }
    }
    const future = {
      availableAt: '2024-02-01T00:00:00.000Z',
      recordedAt: '2024-02-01T00:00:00.000Z',
    }

    it('ignores a future dividend, split and delisting', () => {
      const events: CorporateEvent[] = [
        {
          kind: 'DIVIDEND',
          instrumentId: 'A',
          exDate: '2024-01-04',
          amount: 5,
          source: 'test',
          ...future,
        },
        {
          kind: 'SPLIT',
          instrumentId: 'A',
          exDate: '2024-01-05',
          ratio: 2,
          source: 'test',
          ...future,
        },
        {
          kind: 'DELISTING',
          instrumentId: 'A',
          exDate: '2024-01-04',
          amount: 0,
          source: 'test',
          ...future,
        },
      ]
      expect(snapshot(inject({ events }))).toEqual(snapshot(baseStore()))
    })

    it('ignores a future bar and a future instrument', () => {
      expect(
        snapshot(
          inject({
            bars: [bar('A', '2024-01-08', 150)],
            instruments: [instrument('B', { listedFrom: '2024-01-20' })],
          })
        )
      ).toEqual(snapshot(baseStore()))
      const panel = createMarketIndex(
        inject({ instruments: [instrument('B', { listedFrom: '2024-01-20' })] })
      ).panelAt(CUTOFF, 'replay')
      expect(panel.instruments().map(row => row.id)).toEqual(['A'])
      expect(panel.instrument('B')).toBeNull()
    })

    it('reads the macro vintage known at the cutoff, not the later revision', () => {
      const first: SeriesObservation = {
        seriesId: 'CPI',
        period: '2023-12-01',
        value: 2.9,
        availableAt: '2024-01-04T10:00:00.000Z',
        recordedAt: '2024-01-04T10:00:00.000Z',
        source: 'test',
        vintageQuality: 'true_vintage',
      }
      const revision: SeriesObservation = { ...first, value: 3.4, ...future }
      const store = inject({ series: [first, revision] })
      expect([...createMarketIndex(store).panelAt(CUTOFF, 'replay').series('CPI').values]).toEqual([
        2.9,
      ])
      expect([
        ...createMarketIndex(store).panelAt('2024-02-02T00:00:00.000Z', 'replay').series('CPI')
          .values,
      ]).toEqual([3.4])
    })

    it('ignores a future ETF composition', () => {
      const store = inject({
        compositions: [
          {
            fundId: 'A',
            asOf: '2023-12-29',
            holdings: [{ entityId: 'X', weight: 1 }],
            availableAt: '2024-01-02T00:00:00.000Z',
            recordedAt: '2024-01-02T00:00:00.000Z',
            source: 'test',
          },
          {
            fundId: 'A',
            asOf: '2024-01-31',
            holdings: [{ entityId: 'Y', weight: 1 }],
            source: 'test',
            ...future,
          },
        ],
      })
      expect(createMarketIndex(store).panelAt(CUTOFF, 'replay').composition('A')?.holdings).toEqual(
        [{ entityId: 'X', weight: 1 }]
      )
    })
  })

  it('applies a known dividend at its ex-date and a raw-basis split as a share multiplier', () => {
    const store = baseStore()
    const events: CorporateEvent[] = [
      {
        kind: 'DIVIDEND',
        instrumentId: 'A',
        exDate: '2024-01-03',
        amount: 1,
        availableAt: '2024-01-03T07:00:00.000Z',
        recordedAt: '2024-01-03T07:00:00.000Z',
        source: 'test',
      },
      {
        kind: 'SPLIT',
        instrumentId: 'A',
        exDate: '2024-01-05',
        ratio: 2,
        availableAt: '2024-01-05T07:00:00.000Z',
        recordedAt: '2024-01-05T07:00:00.000Z',
        source: 'test',
      },
    ]
    const bars = store.bars.map(row =>
      row.session === '2024-01-05' ? { ...row, close: 50.5 } : row
    )
    const view = snapshot({ ...store, bars, events })
    expect(view.returns[0]).toBeCloseTo(103 / 100 - 1, 12)
    expect(view.returns[2]).toBeCloseTo(101 / 99 - 1, 12)
  })

  it('replaces a corrected dividend instead of adding it, once the correction is known', () => {
    const store = baseStore()
    const original: CorporateEvent = {
      kind: 'DIVIDEND',
      instrumentId: 'A',
      exDate: '2024-01-03',
      amount: 1,
      availableAt: '2024-01-03T07:00:00.000Z',
      recordedAt: '2024-01-03T07:00:00.000Z',
      source: 'test',
    }
    const correction: CorporateEvent = {
      ...original,
      amount: 2,
      availableAt: '2024-01-05T07:00:00.000Z',
      recordedAt: '2024-01-05T07:00:00.000Z',
    }
    const before = snapshot(
      { ...store, events: [original, correction] },
      '2024-01-04T20:00:00.000Z'
    )
    expect(before.returns[0]).toBeCloseTo(103 / 100 - 1, 12)
    const after = snapshot({ ...store, events: [original, correction] })
    expect(after.returns[0]).toBeCloseTo(104 / 100 - 1, 12)
  })

  it('ends the return series at a known delisting with the cash paid', () => {
    const store = baseStore()
    const events: CorporateEvent[] = [
      {
        kind: 'DELISTING',
        instrumentId: 'A',
        exDate: '2024-01-04',
        amount: 49.5,
        availableAt: '2024-01-04T07:00:00.000Z',
        recordedAt: '2024-01-04T07:00:00.000Z',
        source: 'test',
      },
    ]
    const bars = store.bars.filter(row => row.session < '2024-01-04')
    const view = snapshot({ ...store, bars, events })
    expect(view.dates).toEqual(['2024-01-03', '2024-01-04'])
    expect(view.returns[1]).toBeCloseTo(49.5 / 102 - 1, 12)
  })

  it('distinguishes replay (stored by Finance-OS) from research (publicly available)', () => {
    const store = baseStore()
    const recordedLater: MarketStore = {
      ...store,
      bars: store.bars.map(row => ({ ...row, recordedAt: '2026-10-21T00:00:00.000Z' })),
    }
    expect(snapshot(recordedLater, CUTOFF, 'replay').closes).toEqual([])
    expect(snapshot(recordedLater, CUTOFF, 'research').closes).toEqual([100, 102, 99, 101])
  })

  it('inverts an FX pair stored the other way round', () => {
    const store: MarketStore = {
      ...baseStore(),
      fx: [
        {
          base: 'EUR',
          quote: 'USD',
          date: '2024-01-03',
          rate: 1.25,
          availableAt: '2024-01-03T15:00:00.000Z',
          recordedAt: '2024-01-03T15:00:00.000Z',
          source: 'ecb',
        },
      ],
    }
    const panel = createMarketIndex(store).panelAt(CUTOFF, 'replay')
    expect([...panel.fx('USD', 'EUR').values]).toEqual([0.8])
    expect(panel.audit().reads).toContain('fx:USD/EUR')
  })
})
