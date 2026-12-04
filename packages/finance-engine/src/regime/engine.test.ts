import { describe, expect, it } from 'bun:test'
import { createMarketIndex } from '../market/panel'
import type {
  CorporateEvent,
  DailyBar,
  IsoDate,
  MarketStore,
  SeriesObservation,
} from '../market/types'
import { HEAVY_TEST_TIMEOUT_MS, measureCpuMs } from '../testing/heavy-test'
import { REGIME_MODEL_VERSION } from './config'
import { REGIME_LABELS, analyseRegime, computeRegimeState, regimeHistory } from './engine'
import { syntheticRegimeMarket } from './synthetic'
import type { RegimeLabel } from './types'

const at = (session: IsoDate, time = '20:00:00.000Z') => `${session}T${time}`

/** Share of HMM dates whose filtered most likely state is the true one. */
const filteredAccuracy = (seed: number) => {
  const market = syntheticRegimeMarket({ seed, sessions: 3000, instruments: 6 })
  const panel = createMarketIndex(market.store).panelAt(
    at(market.sessions.at(-1) as IsoDate),
    'research'
  )
  const analysis = analyseRegime(panel)
  const hmm = analysis.hmm
  if (!hmm) throw new Error('the HMM should be fitted')
  let correct = 0
  const rows = hmm.filtered.length / 3
  for (let row = 0; row < rows; row += 1) {
    const p = Array.from(hmm.filtered.subarray(row * 3, row * 3 + 3))
    if (p.indexOf(Math.max(...p)) === market.states[hmm.startIndex + row]) correct += 1
  }
  return { accuracy: correct / rows, analysis }
}

describe('regime engine — synthetic 3-regime switching market', () => {
  for (const seed of [7, 11, 13]) {
    it(
      `filters the known regime with > 80 % accuracy and ordered labels (seed ${seed})`,
      () => {
        const { accuracy, analysis } = filteredAccuracy(seed)
        expect(accuracy).toBeGreaterThan(0.8)
        const fit = analysis.hmm?.fit
        // Labels follow mean realised volatility: calm < normal < stressed, near 8 %, 16 %, 40 %.
        const sigma = fit?.stateVolatility ?? []
        expect(sigma[0] as number).toBeLessThan(sigma[1] as number)
        expect(sigma[1] as number).toBeLessThan(sigma[2] as number)
        for (const [k, expected] of [0.08, 0.16, 0.4].entries()) {
          expect(Math.abs((sigma[k] as number) / expected - 1)).toBeLessThan(0.25)
        }
        const means = (fit?.model.means ?? []).map(row => row[0] as number)
        expect([...means].sort((a, b) => a - b)).toEqual(means)
        const { probabilities } = analysis.state
        expect(probabilities.calm + probabilities.normal + probabilities.stressed).toBeCloseTo(
          1,
          12
        )
      },
      HEAVY_TEST_TIMEOUT_MS
    )
  }

  it(
    'keeps > 80 % accuracy strictly out of sample (expanding refits every quarter)',
    () => {
      const market = syntheticRegimeMarket({
        seed: 7,
        sessions: 3000,
        instruments: 4,
        withMacro: false,
      })
      const picks: number[] = []
      for (let t = 600; t < 3000; t += 20) picks.push(t)
      const states = regimeHistory(
        createMarketIndex(market.store),
        picks.map(t => at(market.sessions[t] as IsoDate)),
        { history: { refitEveryDays: 91, panelMode: 'research' } }
      )
      const correct = states.filter(
        (state, i) =>
          state.mostLikely === REGIME_LABELS[market.states[picks[i] as number] as number]
      )
      expect(correct.length / states.length).toBeGreaterThan(0.8)
    },
    HEAVY_TEST_TIMEOUT_MS
  )

  it('reads the current regime and scales volatility accordingly', () => {
    // Every regime appears in the history; only the last 150 sessions differ.
    const pathEndingIn = (final: number) =>
      Array.from({ length: 2000 }, (_, t) =>
        t >= 1850
          ? final
          : t < 400
            ? 1
            : t < 800
              ? 0
              : t < 1000
                ? 2
                : t < 1400
                  ? 1
                  : t < 1700
                    ? 0
                    : 2
      )
    const scales = [0, 1, 2].map(final => {
      const market = syntheticRegimeMarket({
        seed: 3,
        sessions: 2000,
        instruments: 5,
        statePath: pathEndingIn(final),
      })
      const state = computeRegimeState(
        createMarketIndex(market.store).panelAt(at(market.sessions[1999] as IsoDate), 'research')
      )
      const label = REGIME_LABELS[final] as RegimeLabel
      expect(state.mostLikely).toBe(label)
      expect(state.probabilities[label]).toBeGreaterThan(0.9)
      return state.volatilityScale
    })
    expect(scales[0] as number).toBeLessThan(1)
    expect(scales[0] as number).toBeLessThan(scales[1] as number)
    expect(scales[1] as number).toBeLessThan(scales[2] as number)
    expect(scales[2] as number).toBeGreaterThan(1.3)
  })
})

describe('regime engine — look-ahead canary', () => {
  const market = syntheticRegimeMarket({ seed: 21, sessions: 2600, instruments: 5 })
  const cutoffSession = market.sessions[2000] as IsoDate
  const CUTOFF = at(cutoffSession)
  const after = (session: IsoDate, days: number) =>
    new Date(Date.parse(`${session}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10)

  /** Only the records dated up to the cutoff session. */
  const pastOnly: MarketStore = {
    ...market.store,
    bars: market.store.bars.filter(bar => bar.session <= cutoffSession),
    series: market.store.series.filter(row => row.period <= cutoffSession),
    fx: market.store.fx.filter(row => row.date <= cutoffSession),
  }

  const lateBar = (session: IsoDate, availableAt: string): DailyBar => {
    const original = market.store.bars.find(
      bar => bar.instrumentId === 'EQ00' && bar.session === session
    ) as DailyBar
    return {
      ...original,
      close: original.close * 0.7,
      version: 2,
      availableAt,
      recordedAt: availableAt,
    }
  }
  const lateSeries = (
    seriesId: string,
    period: IsoDate,
    value: number,
    availableAt: string
  ): SeriesObservation => ({
    seriesId,
    period,
    value,
    availableAt,
    recordedAt: availableAt,
    source: 'late',
    vintageQuality: 'true_vintage',
  })
  const lateEvents: CorporateEvent[] = [
    {
      kind: 'DIVIDEND',
      instrumentId: 'EQ01',
      exDate: market.sessions[1997] as IsoDate,
      amount: 5,
      availableAt: at(after(cutoffSession, 2)),
      recordedAt: at(after(cutoffSession, 2)),
      source: 'late',
    },
    {
      kind: 'SPLIT',
      instrumentId: 'EQ02',
      exDate: market.sessions[2010] as IsoDate,
      ratio: 2,
      availableAt: at(market.sessions[2005] as IsoDate),
      recordedAt: at(market.sessions[2005] as IsoDate),
      source: 'late',
    },
  ]

  /** Everything: the future, and records about the past published after the cutoff. */
  const withFuture: MarketStore = {
    ...market.store,
    instruments: [
      ...market.store.instruments,
      {
        ...(market.store.instruments[1] as MarketStore['instruments'][number]),
        id: 'LISTED_LATER',
        listedFrom: after(cutoffSession, 5),
      },
      {
        ...(market.store.instruments[1] as MarketStore['instruments'][number]),
        id: 'KNOWN_LATE',
        listedFrom: market.sessions[1500] as IsoDate,
      },
    ],
    bars: [
      ...market.store.bars,
      // A correction of a past close and of the cutoff session itself, published after the cutoff.
      lateBar(market.sessions[1995] as IsoDate, at(after(cutoffSession, 1))),
      lateBar(cutoffSession, at(cutoffSession, '21:00:00.000Z')),
      ...market.store.bars
        .filter(bar => bar.instrumentId === 'EQ03' && bar.session > cutoffSession)
        .map(bar => ({ ...bar, instrumentId: 'LISTED_LATER' })),
      // Bars of a listed instrument backfilled after the cutoff.
      ...market.store.bars
        .filter(
          bar => bar.instrumentId === 'EQ04' && bar.session >= (market.sessions[1500] as IsoDate)
        )
        .map(bar => ({
          ...bar,
          instrumentId: 'KNOWN_LATE',
          availableAt: at(after(cutoffSession, 30)),
          recordedAt: at(after(cutoffSession, 30)),
        })),
    ],
    events: lateEvents,
    series: [
      ...market.store.series,
      lateSeries('US_HY_OAS', market.sessions[1990] as IsoDate, 25, at(after(cutoffSession, 3))),
      lateSeries('VIX', cutoffSession, 90, at(cutoffSession, '22:00:00.000Z')),
      lateSeries('ecb:ESTR', cutoffSession, -4, at(after(cutoffSession, 1), '08:00:00.000Z')),
    ],
  }

  const stateJson = (
    store: MarketStore,
    cutoff = CUTOFF,
    mode: 'research' | 'replay' = 'research'
  ) => JSON.stringify(computeRegimeState(createMarketIndex(store).panelAt(cutoff, mode)))

  it('leaves the state at the cutoff byte-identical when future records are appended', () => {
    expect(stateJson(withFuture)).toBe(stateJson(pastOnly))
    expect(stateJson(withFuture, CUTOFF, 'replay')).toBe(stateJson(pastOnly, CUTOFF, 'replay'))
  })

  it('is sensitive: the same late correction published before the cutoff changes the state', () => {
    const leaked: MarketStore = {
      ...withFuture,
      bars: [
        ...withFuture.bars,
        lateBar(market.sessions[1995] as IsoDate, at(market.sessions[1999] as IsoDate)),
      ],
    }
    expect(stateJson(leaked)).not.toBe(stateJson(pastOnly))
  })

  it('leaves a regime history byte-identical when future records are appended', () => {
    const cutoffs = [1940, 1970, 2000].map(t => at(market.sessions[t] as IsoDate))
    const config = { history: { refitEveryDays: 30, panelMode: 'research' as const } }
    expect(JSON.stringify(regimeHistory(createMarketIndex(withFuture), cutoffs, config))).toBe(
      JSON.stringify(regimeHistory(createMarketIndex(pastOnly), cutoffs, config))
    )
  })
})

describe('regime engine — out of distribution and changepoint', () => {
  const calmPath = Array.from({ length: 1500 }, () => 0)
  const calm = syntheticRegimeMarket({
    seed: 5,
    sessions: 1500,
    instruments: 5,
    statePath: calmPath,
  })
  const last = calm.sessions.at(-1) as IsoDate
  const stateOf = (store: MarketStore) =>
    computeRegimeState(createMarketIndex(store).panelAt(at(last), 'research'))

  it('flags an injected extreme day and not a typical one', () => {
    const typical = stateOf(calm.store)
    expect(typical.outOfDistribution.isOutOfDistribution).toBe(false)
    const crash: MarketStore = {
      ...calm.store,
      bars: calm.store.bars.map(bar =>
        bar.session === last ? { ...bar, close: bar.close * 0.85 } : bar
      ),
    }
    const shocked = stateOf(crash)
    expect(shocked.outOfDistribution.isOutOfDistribution).toBe(true)
    expect(shocked.outOfDistribution.percentile).toBe(1)
    expect(shocked.outOfDistribution.distance).toBeGreaterThan(typical.outOfDistribution.distance)
  })

  it('detects a recent volatility break and dates it near the switch', () => {
    const quiet = stateOf(calm.store)
    expect(quiet.changepoint).toEqual({ detected: false, since: null })
    const path = Array.from({ length: 1500 }, (_, t) => (t >= 1460 ? 2 : 0))
    const broken = syntheticRegimeMarket({
      seed: 5,
      sessions: 1500,
      instruments: 5,
      statePath: path,
    })
    const analysis = analyseRegime(createMarketIndex(broken.store).panelAt(at(last), 'research'))
    expect(analysis.changepoint.detected).toBe(true)
    expect(analysis.changepoint.direction).toBe('up')
    const since = analysis.state.changepoint.since as IsoDate
    expect(since >= (broken.sessions[1450] as IsoDate)).toBe(true)
    expect(since <= (broken.sessions[1470] as IsoDate)).toBe(true)
  })
})

describe('regime engine — determinism and history', () => {
  const market = syntheticRegimeMarket({ seed: 31, sessions: 1600, instruments: 4 })
  const cutoffAt = (t: number) => at(market.sessions[t] as IsoDate)

  it('returns byte-identical states for the same inputs and seed', () => {
    const first = computeRegimeState(
      createMarketIndex(market.store).panelAt(cutoffAt(1599), 'research')
    )
    const second = computeRegimeState(
      createMarketIndex(market.store).panelAt(cutoffAt(1599), 'research')
    )
    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
    expect(first.modelVersion.startsWith(`${REGIME_MODEL_VERSION}+cfg.`)).toBe(true)
    const reseeded = computeRegimeState(
      createMarketIndex(market.store).panelAt(cutoffAt(1599), 'research'),
      {
        hmm: { seed: 99 },
      }
    )
    expect(reseeded.modelVersion).not.toBe(first.modelVersion)
  })

  it('refits at every cutoff by default and then matches computeRegimeState', () => {
    const index = createMarketIndex(market.store)
    const cutoffs = [1500, 1550, 1599].map(cutoffAt)
    const history = regimeHistory(index, cutoffs)
    expect(history.map(state => JSON.stringify(state))).toEqual(
      cutoffs.map(cutoff => JSON.stringify(computeRegimeState(index.panelAt(cutoff, 'research'))))
    )
  })

  it('reuses the last fit between refits, never a later one', () => {
    const index = createMarketIndex(market.store)
    const cutoffs = [1500, 1550, 1599].map(cutoffAt)
    const config = { history: { refitEveryDays: 365, panelMode: 'research' as const } }
    const history = regimeHistory(index, cutoffs, config)
    const first = analyseRegime(index.panelAt(cutoffs[0] as string, 'research'), config)
    const fit = first.hmm?.fit ?? null
    expect(fit?.fittedAtCutoff).toBe(cutoffs[0] as string)
    for (const [i, cutoff] of cutoffs.entries()) {
      // Reusing the fit of the first cutoff reproduces the history exactly.
      const reused = analyseRegime(index.panelAt(cutoff, 'research'), config, { previousFit: fit })
      expect(reused.hmm?.refitted).toBe(false)
      expect(JSON.stringify(history[i])).toBe(JSON.stringify(reused.state))
    }
    const fresh = computeRegimeState(index.panelAt(cutoffs[2] as string, 'research'), config)
    expect(JSON.stringify(history[2])).not.toBe(JSON.stringify(fresh))
    const late =
      analyseRegime(index.panelAt(cutoffs[2] as string, 'research'), config).hmm?.fit ?? null
    expect(() =>
      analyseRegime(index.panelAt(cutoffs[0] as string, 'research'), config, { previousFit: late })
    ).toThrow(RangeError)
  })

  it('rejects cutoffs that are not strictly ascending', () => {
    const index = createMarketIndex(market.store)
    expect(() => regimeHistory(index, [cutoffAt(1550), cutoffAt(1500)])).toThrow(RangeError)
    expect(() => regimeHistory(index, [cutoffAt(1550), cutoffAt(1550)])).toThrow(RangeError)
  })

  it('validates its configuration', () => {
    const panel = createMarketIndex(market.store).panelAt(cutoffAt(1599), 'research')
    expect(() => computeRegimeState(panel, { ood: { thresholdPercentile: 1 } })).toThrow(RangeError)
    expect(() =>
      computeRegimeState(panel, { hmm: { secondaryFeatureIds: ['volatility.realised_21'] } })
    ).toThrow(RangeError)
    expect(() => computeRegimeState(panel, { minUniverseInstruments: 1 })).toThrow(RangeError)
  })
})

describe('regime engine — performance', () => {
  // The 2 s budget is CPU time, not wall-clock: a saturated host stretches the
  // wall clock without any regression, while CPU time tracks the work done.
  it(
    'computes a state for 40 instruments over 25 years in under 2 s',
    () => {
      const market = syntheticRegimeMarket({ seed: 1, sessions: 25 * 252, instruments: 40 })
      const index = createMarketIndex(market.store)
      const { result: state, cpuMs } = measureCpuMs(() =>
        computeRegimeState(index.panelAt(at(market.sessions.at(-1) as IsoDate), 'research'))
      )
      console.info(
        `regime state, 40 instruments × ${25 * 252} sessions: ${cpuMs.toFixed(0)} ms CPU`
      )
      expect(state.missingDimensions).toEqual([])
      expect(cpuMs).toBeLessThan(2000)
    },
    HEAVY_TEST_TIMEOUT_MS
  )
})
