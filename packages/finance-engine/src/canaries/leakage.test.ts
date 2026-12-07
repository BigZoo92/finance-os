/**
 * LEAKAGE CANARY SUITE (alphafabric/01_DESIGN.md §6: "every historical query
 * is cutoff-enforced; leakage canaries run in CI").
 *
 * For each case, records that became available only after the cutoff are
 * injected into an otherwise identical market store. Every consumer that
 * reads market history — historical queries through the point-in-time panel,
 * forecasts, regime states and backtests — must return byte-identical output
 * at the cutoff. The suite then proves that it bites: two deliberately leaky
 * panels (one ignores `availableAt`/`recordedAt`, one reads the world after
 * the cutoff, as a backtest that peeks at its resolution panel would) must
 * each be caught on every case they can leak.
 *
 * Cases and where each one is covered:
 * - future news (a graph episode or claim available later) and a post-event
 *   graph edge: graph reads, `packages/db/src/graph-projection/leakage-canary*.test.ts`;
 * - revised macro (later vintage), future corporate action, delisted asset
 *   knowledge, future ETF composition, future analyst revision (a series
 *   observation standing in for it), future prices: here, and again through
 *   PostgreSQL in `packages/db/src/market-data/leakage-canary.integration.test.ts`.
 *
 * The panel, walk-forward and regime suites keep their own focused canaries
 * (`market/panel.test.ts`, `backtest/forecast-walk-forward.test.ts`,
 * `regime/engine.test.ts`); this suite runs every case against every consumer.
 */
import { describe, expect, it } from 'bun:test'
import { monthEndCutoffs, runForecastWalkForward } from '../backtest/forecast-walk-forward'
import { simulatePortfolio, type SimAccount } from '../backtest/portfolio-simulator'
import {
  createGarchForecaster,
  createTimeSeriesMomentumForecaster,
} from '../forecast/market/models/challengers'
import { createReferenceForecaster } from '../forecast/market/models/reference'
import {
  createShortHistoryForecaster,
  SHORT_HISTORY_CONFIG,
} from '../forecast/market/models/short-history'
import { DEFAULT_COST_MODEL } from '../market/costs'
import { createMarketIndex, type MarketIndex, type PanelMode } from '../market/panel'
import type {
  CompositionSnapshot,
  DailyBar,
  IsoDate,
  IsoInstant,
  MarketStore,
  SeriesObservation,
} from '../market/types'
import { computeRegimeState } from '../regime/engine'
import { syntheticRegimeMarket } from '../regime/synthetic'
import { FRENCH_TAX_RULES_2026 } from '../tax/rules'
import { HEAVY_TEST_TIMEOUT_MS } from '../testing/heavy-test'

// ---------------------------------------------------------------------------
// The world before the cutoff
// ---------------------------------------------------------------------------

const market = syntheticRegimeMarket({ seed: 4242, sessions: 1500, instruments: 4 })
const CUTOFF_INDEX = 1300
const cutoffSession = market.sessions[CUTOFF_INDEX] as IsoDate
/** After every same-day publication (bars 17:30, series 19:00, recorded 19:30). */
const CUTOFF: IsoInstant = `${cutoffSession}T22:00:00.000Z`
const sessionAt = (offset: number) => market.sessions[CUTOFF_INDEX + offset] as IsoDate
const instant = (session: IsoDate, time = '12:00:00.000Z'): IsoInstant => `${session}T${time}`
/** Published (and recorded) strictly after the cutoff. */
const late = (days: number) => {
  const at = new Date(Date.parse(CUTOFF) + days * 86_400_000).toISOString()
  return { availableAt: at, recordedAt: at }
}
const known = (session: IsoDate) => ({
  availableAt: instant(session, '08:00:00.000Z'),
  recordedAt: instant(session, '08:05:00.000Z'),
})

const analyst = (period: IsoDate, value: number, clocks: ReturnType<typeof known>) =>
  ({
    seriesId: 'analyst:EPS_FY1:EQ00',
    period,
    value,
    source: 'canary',
    vintageQuality: 'true_vintage',
    ...clocks,
  }) satisfies SeriesObservation

const composition = (
  asOf: IsoDate,
  holdings: CompositionSnapshot['holdings'],
  clocks: ReturnType<typeof known>
): CompositionSnapshot => ({ fundId: 'EQ00', asOf, holdings, source: 'canary', ...clocks })

/** Everything Finance-OS could know at the cutoff, and nothing else. */
const clean: MarketStore = {
  ...market.store,
  bars: market.store.bars.filter(bar => bar.session <= cutoffSession),
  series: [
    ...market.store.series.filter(row => row.period <= cutoffSession),
    analyst(sessionAt(-60), 1.2, known(sessionAt(-59))),
    analyst(sessionAt(-20), 1.25, known(sessionAt(-19))),
  ],
  fx: market.store.fx.filter(row => row.date <= cutoffSession),
  compositions: [
    composition(sessionAt(-40), [{ entityId: 'issuer:A', weight: 1 }], known(sessionAt(-38))),
  ],
}

// ---------------------------------------------------------------------------
// Knowledge that became available after the cutoff
// ---------------------------------------------------------------------------

const correctedBar = (instrumentId: string, session: IsoDate, factor: number): DailyBar => {
  const original = clean.bars.find(
    bar => bar.instrumentId === instrumentId && bar.session === session
  ) as DailyBar
  return { ...original, close: original.close * factor, version: 2, source: 'canary', ...late(2) }
}

const revision = (seriesId: string, period: IsoDate, value: number, days: number) =>
  ({
    seriesId,
    period,
    value,
    source: 'revision',
    vintageQuality: 'true_vintage',
    ...late(days),
  }) satisfies SeriesObservation

type LeakCase = { readonly id: string; readonly inject: Partial<MarketStore> }

const CASES: readonly LeakCase[] = [
  {
    id: 'revised_macro',
    inject: {
      // Later vintages of periods the cutoff already knew: €STR (risk-free of
      // every forecast), and the credit spread and implied volatility the
      // regime engine reads.
      series: [
        revision('ecb:ESTR', cutoffSession, 9.5, 1),
        revision('ecb:ESTR', sessionAt(-1), 9.5, 1),
        revision('US_HY_OAS', cutoffSession, 25, 3),
        revision('VIX', sessionAt(-2), 95, 3),
      ],
    },
  },
  {
    id: 'future_corporate_action',
    inject: {
      events: [
        // Published after the cutoff about an ex-date before it.
        {
          kind: 'DIVIDEND',
          instrumentId: 'EQ01',
          exDate: sessionAt(-3),
          amount: 9,
          source: 'canary',
          ...late(4),
        },
        // An ex-date after the cutoff.
        {
          kind: 'DIVIDEND',
          instrumentId: 'EQ01',
          exDate: sessionAt(5),
          amount: 9,
          source: 'canary',
          ...late(1),
        },
      ],
      // And a correction of past closes published later.
      bars: [correctedBar('EQ02', sessionAt(-4), 0.6), correctedBar('EQ02', cutoffSession, 0.5)],
    },
  },
  {
    id: 'delisted_asset_knowledge',
    inject: {
      // The cutoff did not know EQ03 would be (or already was) delisted.
      events: [
        {
          kind: 'DELISTING',
          instrumentId: 'EQ03',
          exDate: sessionAt(-10),
          amount: 0,
          source: 'canary',
          ...late(6),
        },
        {
          kind: 'DELISTING',
          instrumentId: 'EQ01',
          exDate: sessionAt(30),
          amount: 0,
          source: 'canary',
          ...late(20),
        },
      ],
    },
  },
  {
    id: 'future_etf_composition',
    inject: {
      compositions: [
        // A composition dated before the cutoff, published after it.
        composition(sessionAt(-5), [{ entityId: 'issuer:B', weight: 1 }], late(3)),
        // A composition dated after the cutoff.
        composition(sessionAt(15), [{ entityId: 'issuer:C', weight: 1 }], late(16)),
      ],
    },
  },
  {
    id: 'future_analyst_revision',
    inject: {
      series: [analyst(sessionAt(-20), 3.9, late(2)), analyst(sessionAt(10), 4.4, late(11))],
    },
  },
  {
    id: 'future_prices',
    inject: {
      bars: market.store.bars.filter(bar => bar.session > cutoffSession),
      series: market.store.series.filter(row => row.period > cutoffSession),
      fx: market.store.fx.filter(row => row.date > cutoffSession),
      instruments: [
        {
          ...(market.store.instruments[1] as MarketStore['instruments'][number]),
          id: 'LISTED_LATER',
          listedFrom: sessionAt(20),
        },
      ],
    },
  },
]

const withInjection = (inject: Partial<MarketStore>): MarketStore => ({
  instruments: [...clean.instruments, ...(inject.instruments ?? [])],
  bars: [...clean.bars, ...(inject.bars ?? [])],
  events: [...clean.events, ...(inject.events ?? [])],
  fx: [...clean.fx, ...(inject.fx ?? [])],
  series: [...clean.series, ...(inject.series ?? [])],
  compositions: [...clean.compositions, ...(inject.compositions ?? [])],
})

// ---------------------------------------------------------------------------
// Consumers: each returns a canonical digest of what it computed at the cutoff
// ---------------------------------------------------------------------------

type IndexFactory = (store: MarketStore) => MarketIndex

const SERIES_READ = ['ecb:ESTR', 'US_HY_OAS', 'VIX', 'analyst:EPS_FY1:EQ00'] as const
const INSTRUMENTS = ['EQ00', 'EQ01', 'EQ02', 'EQ03', 'LISTED_LATER'] as const

const digest = (value: unknown) =>
  JSON.stringify(value, (_key, item) => (item instanceof Float64Array ? Array.from(item) : item))

const historicalQueries = (index: MarketIndex) => {
  const read = (mode: PanelMode) => {
    const panel = index.panelAt(CUTOFF, mode)
    return {
      instruments: panel.instruments().map(row => row.id),
      prices: INSTRUMENTS.map(id => ({
        id,
        listed: panel.instrument(id) !== null,
        closes: panel.closes(id),
        totalReturns: panel.totalReturns(id),
        delisting: panel.delisting(id),
      })),
      series: SERIES_READ.map(id => panel.series(id)),
      fx: panel.fx('EUR', 'USD'),
      composition: panel.composition('EQ00'),
    }
  }
  return digest({ replay: read('replay'), research: read('research') })
}

const H21 = { sessions: 21, label: '21s' as const }
const FORECASTERS = [
  createReferenceForecaster(),
  createTimeSeriesMomentumForecaster(),
  createGarchForecaster(),
  // The short-history reference on the last year of each series (it would defer to M0 here).
  createShortHistoryForecaster({
    ...SHORT_HISTORY_CONFIG,
    deferToReferenceAt: null,
    maxHistory: 252,
  }),
]

const forecasts = (index: MarketIndex) => {
  const panel = index.panelAt(CUTOFF, 'replay')
  return digest(
    FORECASTERS.flatMap(model =>
      model.forecast({
        panel,
        instrumentIds: ['EQ00', 'EQ01', 'EQ02', 'EQ03'],
        horizon: H21,
        seed: 7,
      })
    )
  )
}

const regime = (index: MarketIndex) => digest(computeRegimeState(index.panelAt(CUTOFF, 'research')))

const cto: SimAccount = {
  id: 'cto',
  wrapper: 'CTO',
  regime: 'cto',
  venueId: 'none',
  openedAt: null,
}

const backtests = (index: MarketIndex) => {
  // Walk-forward forecasts whose outcomes resolve on the panel at the cutoff.
  const walkForward = runForecastWalkForward(index, {
    cutoffs: monthEndCutoffs(sessionAt(-140), sessionAt(-25)),
    horizons: [H21],
    models: [createReferenceForecaster()],
    instrumentIds: ['EQ00', 'EQ01', 'EQ02', 'EQ03'],
    seed: 3,
    mode: 'research',
    resolutionCutoff: CUTOFF,
  })
  // A portfolio priced by the panel at the cutoff.
  const portfolio = simulatePortfolio({
    index,
    mode: 'research',
    priceCutoff: CUTOFF,
    accounts: [cto],
    initialPositions: [],
    initialCash: { cto: 10_000 },
    orders: ['EQ01', 'EQ02', 'EQ03'].map((instrumentId, order) => ({
      id: `buy-${instrumentId}`,
      decidedAt: instant(sessionAt(-60 + order)),
      accountId: 'cto',
      instrumentId,
      side: 'BUY' as const,
      amountEur: 3_000,
      label: 'canary',
    })),
    cashFlows: [],
    start: sessionAt(-80),
    valuationDates: [sessionAt(-30), sessionAt(-5), sessionAt(-1), cutoffSession],
    costModel: DEFAULT_COST_MODEL,
    taxRuleSet: FRENCH_TAX_RULES_2026,
  })
  return digest({ walkForward: walkForward.scored, portfolio })
}

const CONSUMERS = {
  historical_queries: historicalQueries,
  forecasts,
  regime,
  backtests,
} as const satisfies Record<string, (index: MarketIndex) => string>
type ConsumerId = keyof typeof CONSUMERS

/** The (case, consumer) pairs whose output at the cutoff changed when the case was injected. */
const findLeaks = (createIndex: IndexFactory, cases: readonly LeakCase[] = CASES) => {
  const ids = Object.keys(CONSUMERS) as ConsumerId[]
  const baseline = createIndex(clean)
  const reference = new Map(ids.map(id => [id, CONSUMERS[id](baseline)]))
  const leaks: Array<{ case: string; consumer: ConsumerId }> = []
  for (const leakCase of cases) {
    const index = createIndex(withInjection(leakCase.inject))
    for (const id of ids) {
      if (CONSUMERS[id](index) !== reference.get(id)) {
        leaks.push({ case: leakCase.id, consumer: id })
      }
    }
  }
  return leaks
}

// ---------------------------------------------------------------------------
// Deliberately leaky panels (mutants)
// ---------------------------------------------------------------------------

const TEN_YEARS_MS = 10 * 365 * 86_400_000
const earlier = (instantText: IsoInstant) =>
  new Date(Date.parse(instantText) - TEN_YEARS_MS).toISOString()

/** MUTANT 1: a panel that ignores `availableAt` and `recordedAt` (every record looks known). */
const ignoresPublicationTime: IndexFactory = store => {
  const shift = <T extends { availableAt: IsoInstant; recordedAt: IsoInstant }>(row: T): T => ({
    ...row,
    availableAt: earlier(row.availableAt),
    recordedAt: earlier(row.recordedAt),
  })
  return createMarketIndex({
    instruments: store.instruments,
    bars: store.bars.map(shift),
    events: store.events.map(shift),
    fx: store.fx.map(shift),
    series: store.series.map(shift),
    compositions: store.compositions.map(shift),
  })
}

/** MUTANT 2: a consumer that reads the world after the cutoff (the resolution panel). */
const readsAfterCutoff: IndexFactory = store => {
  const index = createMarketIndex(store)
  const farFuture = new Date(Date.parse(CUTOFF) + TEN_YEARS_MS).toISOString()
  return { panelAt: (_cutoff: IsoInstant, mode: PanelMode) => index.panelAt(farFuture, mode) }
}

// ---------------------------------------------------------------------------

describe('LEAKAGE CANARIES: knowledge published after the cutoff changes nothing', () => {
  it(
    'has a meaningful baseline: every consumer produces output at the cutoff',
    () => {
      const index = createMarketIndex(clean)
      const panel = index.panelAt(CUTOFF, 'replay')
      expect(panel.closes('EQ00').dates.at(-1)).toBe(cutoffSession)
      expect(panel.composition('EQ00')?.holdings).toEqual([{ entityId: 'issuer:A', weight: 1 }])
      const issued = FORECASTERS.flatMap(model =>
        model.forecast({ panel, instrumentIds: ['EQ00'], horizon: H21, seed: 7 })
      ).filter(forecast => forecast.status === 'issued')
      expect(issued.length).toBe(FORECASTERS.length)
      expect(computeRegimeState(index.panelAt(CUTOFF, 'research')).mostLikely).not.toBeNull()
    },
    HEAVY_TEST_TIMEOUT_MS
  )

  for (const leakCase of CASES) {
    it(
      `${leakCase.id}: historical queries, forecasts, regime and backtests are byte-identical`,
      () => {
        expect(findLeaks(store => createMarketIndex(store), [leakCase])).toEqual([])
      },
      HEAVY_TEST_TIMEOUT_MS
    )
  }
})

describe('LEAKAGE CANARIES bite: deliberately leaky panels are caught', () => {
  const publicationCases = CASES.filter(leakCase => leakCase.id !== 'future_prices')

  it(
    'a panel ignoring availableAt leaks every late publication, and the canary sees it',
    () => {
      const leaks = findLeaks(ignoresPublicationTime, publicationCases)
      // Every late publication is visible to a historical query...
      for (const leakCase of publicationCases) {
        expect(leaks).toContainEqual({ case: leakCase.id, consumer: 'historical_queries' })
      }
      // ...and those a model reads reach the forecasts, the regime state and the backtests.
      for (const id of ['revised_macro', 'future_corporate_action', 'delisted_asset_knowledge']) {
        for (const consumer of ['forecasts', 'regime', 'backtests'] as const) {
          expect(leaks).toContainEqual({ case: id, consumer })
        }
      }
    },
    HEAVY_TEST_TIMEOUT_MS
  )

  it(
    'a consumer reading the world after the cutoff is caught on every case',
    () => {
      const caught = new Set(findLeaks(readsAfterCutoff).map(leak => leak.case))
      expect([...caught].sort()).toEqual(CASES.map(leakCase => leakCase.id).sort())
    },
    HEAVY_TEST_TIMEOUT_MS
  )
})
