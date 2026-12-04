#!/usr/bin/env bun
/**
 * Calibration check of the short-history reference M0s (label R: RESEARCH
 * EVIDENCE ONLY, a backtest on history recorded after the fact, never
 * prospective evidence and never a promotion argument).
 *
 * Long daily series (crypto: BTC, ETH, SOL) are cut into one-year windows: at
 * each cutoff M0s sees only the last `window` returns (252, the depth of the
 * free EODHD plan for an ETF, and 365, one calendar year of crypto), while M0
 * sees the whole history. Cutoffs are spaced by the horizon, so the windows
 * of one instrument do not overlap. Both forecasts are scored on the same
 * outcomes: 90 % interval coverage with a Wilson 95 % interval, mean CRPS and
 * the paired CRPS difference against M0 with a normal 95 % interval.
 *
 * Decision rule, fixed before running: M0s is calibrated at a horizon when
 * the Wilson interval of its 90 % coverage contains 0.90. When it is too
 * narrow (upper bound below 0.90) the widening is chosen on the first half
 * of the cutoffs (the smallest factor of the grid whose coverage reaches
 * 0.90) and checked on the second half; when no factor holds out of sample,
 * the horizon must abstain. Instruments move together (crypto), so the
 * effective sample is smaller than the count and the intervals are optimistic.
 *
 * Usage:
 *   bun scripts/research/short-history-calibration.ts [--cache=data/market-cache] \
 *     [--instruments=crypto:BTC,crypto:ETH,crypto:SOL] [--horizons=7d,30d,90d] [--widening=1]
 */
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  resolveOutcome,
  scoreForecast,
  type ScoredForecast,
} from '../../packages/finance-engine/src/backtest/forecast-walk-forward'
import { wilsonInterval } from '../../packages/finance-engine/src/evaluation/calibration'
import { createReferenceForecaster } from '../../packages/finance-engine/src/forecast/market/models/reference'
import {
  createShortHistoryForecaster,
  SHORT_HISTORY_CONFIG,
} from '../../packages/finance-engine/src/forecast/market/models/short-history'
import {
  CRYPTO_HORIZONS,
  type ForecastHorizon,
  type MarketForecaster,
} from '../../packages/finance-engine/src/forecast/market/types'
import { createMarketIndex } from '../../packages/finance-engine/src/market/panel'
import type { MarketStore } from '../../packages/finance-engine/src/market/types'

const argument = (name: string, fallback: string) =>
  process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback

const cache = resolve(argument('cache', 'data/market-cache'))
const instrumentIds = argument('instruments', 'crypto:BTC,crypto:ETH,crypto:SOL').split(',')
const horizons = CRYPTO_HORIZONS.filter(horizon =>
  argument('horizons', '7d,30d,90d').split(',').includes(horizon.label)
)
/** Widening of the first table: 1 by default, the raw model before any calibration. */
const widening = Number(argument('widening', '1'))
const WIDENING_GRID = [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2]
const WINDOWS = [252, 365]
const SEED = 20_261_204

const readJsonl = async <T>(name: string): Promise<T[]> => {
  try {
    const text = await readFile(join(cache, name), 'utf8')
    return text
      .split('\n')
      .filter(line => line.trim().length > 0)
      .map(line => JSON.parse(line) as T)
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return []
    throw error
  }
}

const store: MarketStore = {
  instruments: await readJsonl('instruments.jsonl'),
  bars: await readJsonl('bars.jsonl'),
  events: await readJsonl('events.jsonl'),
  fx: await readJsonl('fx.jsonl'),
  series: await readJsonl('series.jsonl'),
  compositions: [],
}
const index = createMarketIndex(store)
const end = store.bars.reduce((latest, bar) => (bar.session > latest ? bar.session : latest), '')
const resolution = index.panelAt(`${end}T23:59:59.000Z`, 'research')

const shortModel = (window: number, factor: number): MarketForecaster =>
  createShortHistoryForecaster({
    ...SHORT_HISTORY_CONFIG,
    deferToReferenceAt: null,
    maxHistory: window,
    estimationWidening: factor,
  })

const dayAfter = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** Cutoffs spaced by the horizon, from the first date M0 has its 504 returns. */
const cutoffsFor = (horizon: ForecastHorizon) => {
  const firstDates = instrumentIds.map(id => resolution.totalReturns(id).dates[504] ?? end)
  const start = firstDates.reduce((latest, date) => (date > latest ? date : latest))
  const cutoffs: string[] = []
  for (
    let day = start;
    dayAfter(day, horizon.sessions) <= end;
    day = dayAfter(day, horizon.sessions)
  )
    cutoffs.push(`${day}T23:00:00.000Z`)
  return cutoffs
}

type Pair = { cutoff: string; m0: ScoredForecast; model: ScoredForecast }

const scoredPairs = (horizon: ForecastHorizon, model: MarketForecaster): Pair[] => {
  const reference = createReferenceForecaster()
  const pairs: Pair[] = []
  for (const cutoff of cutoffsFor(horizon)) {
    const panel = index.panelAt(cutoff, 'research')
    const request = { panel, instrumentIds, horizon, seed: SEED }
    const m0 = reference.forecast(request)
    const candidate = model.forecast(request)
    for (const [position, instrumentId] of instrumentIds.entries()) {
      const origin = panel.totalReturns(instrumentId).dates.at(-1)
      const base = m0[position]
      const other = candidate[position]
      if (!origin || base?.status !== 'issued' || other?.status !== 'issued') continue
      const outcome = resolveOutcome(resolution, instrumentId, origin, horizon)
      if (!outcome) continue
      pairs.push({ cutoff, m0: scoreForecast(base, outcome), model: scoreForecast(other, outcome) })
    }
  }
  return pairs
}

const percent = (value: number) => `${(value * 100).toFixed(1)} %`
const coverage = (scores: readonly ScoredForecast[]) => {
  const inside = scores.filter(score => score.scores?.inside90).length
  const interval = wilsonInterval({ successes: inside, trials: Math.max(1, scores.length) })
  return {
    rate: inside / Math.max(1, scores.length),
    lower: interval.lower,
    upper: interval.upper,
  }
}
const meanCrps = (scores: readonly ScoredForecast[]) =>
  scores.reduce((sum, score) => sum + (score.scores?.crps ?? 0), 0) / Math.max(1, scores.length)
const pairedDifference = (pairs: readonly Pair[]) => {
  const differences = pairs.map(
    pair => (pair.model.scores?.crps ?? 0) - (pair.m0.scores?.crps ?? 0)
  )
  const mean = differences.reduce((sum, value) => sum + value, 0) / Math.max(1, differences.length)
  const variance =
    differences.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
    Math.max(1, differences.length - 1)
  const half = 1.96 * Math.sqrt(variance / Math.max(1, differences.length))
  return { mean, lower: mean - half, upper: mean + half }
}

const row = (label: string, horizon: string, pairs: readonly Pair[]) => {
  const short = coverage(pairs.map(pair => pair.model))
  const reference = coverage(pairs.map(pair => pair.m0))
  const difference = pairedDifference(pairs)
  const ratio = meanCrps(pairs.map(pair => pair.model)) / meanCrps(pairs.map(pair => pair.m0))
  const verdict =
    short.lower <= 0.9 && short.upper >= 0.9
      ? 'calibré'
      : short.upper < 0.9
        ? 'trop étroit'
        : 'trop large'
  return {
    text: `| ${label} | ${horizon} | ${pairs.length} | ${percent(short.rate)} [${percent(short.lower)} ; ${percent(short.upper)}] | ${percent(reference.rate)} [${percent(reference.lower)} ; ${percent(reference.upper)}] | ${ratio.toFixed(3)} | ${difference.mean.toFixed(4)} [${difference.lower.toFixed(4)} ; ${difference.upper.toFixed(4)}] | ${verdict} |`,
    verdict,
  }
}

console.log(
  '> PREUVE DE RECHERCHE (R), backtest sur un historique enregistré après coup : jamais une preuve prospective.'
)
console.log(
  `> Données : ${instrumentIds.join(', ')} jusqu’au ${end}. Graine ${SEED}. Élargissement évalué : ${widening}.`
)
console.log()
console.log(
  '| M0s (fenêtre) | Horizon | n | Couverture 90 % M0s [Wilson 95 %] | Couverture 90 % M0 [Wilson 95 %] | CRPS M0s / M0 | Δ CRPS M0s − M0 [IC 95 %] | Verdict |'
)
console.log('|---|---|---|---|---|---|---|---|')
const narrow: Array<{ window: number; horizon: ForecastHorizon }> = []
for (const window of WINDOWS) {
  for (const horizon of horizons) {
    const result = row(
      `${window} rendements`,
      horizon.label,
      scoredPairs(horizon, shortModel(window, widening))
    )
    console.log(result.text)
    if (result.verdict === 'trop étroit') narrow.push({ window, horizon })
  }
}

/** The split of a horizon's cutoffs: selection on the first half, check on the second. */
const splitOf = (horizon: ForecastHorizon) => {
  const cutoffs = cutoffsFor(horizon)
  return cutoffs[Math.floor(cutoffs.length / 2)]
}
const verdictOf = (interval: { lower: number; upper: number }) =>
  interval.lower <= 0.9 && interval.upper >= 0.9
    ? 'calibré'
    : interval.upper < 0.9
      ? 'trop étroit : abstention'
      : 'trop large (prudent)'

/** Smallest factor of the grid whose first-half coverage reaches 90 % (null: none). */
const chooseFactor = (window: number, horizon: ForecastHorizon) => {
  const split = splitOf(horizon)
  for (const factor of WIDENING_GRID) {
    const first = scoredPairs(horizon, shortModel(window, factor)).filter(
      pair => pair.cutoff < split
    )
    if (coverage(first.map(pair => pair.model)).rate >= 0.9) return factor
  }
  return null
}

if (narrow.length > 0) {
  console.log()
  console.log(
    'Élargissement choisi par horizon sur la première moitié des dates, vérifié sur la seconde :'
  )
  console.log()
  console.log(
    '| M0s (fenêtre) | Horizon | Facteur (1re moitié) | n (2de moitié) | Couverture 2de moitié [Wilson 95 %] | Verdict hors échantillon |'
  )
  console.log('|---|---|---|---|---|---|')
  const chosen: number[] = []
  for (const { window, horizon } of narrow) {
    const factor = chooseFactor(window, horizon)
    if (factor === null) {
      console.log(`| ${window} rendements | ${horizon.label} | aucun ≤ 2 | — | — | abstention |`)
      continue
    }
    if (window === 252) chosen.push(factor)
    const second = scoredPairs(horizon, shortModel(window, factor)).filter(
      pair => pair.cutoff >= splitOf(horizon)
    )
    const held = coverage(second.map(pair => pair.model))
    console.log(
      `| ${window} rendements | ${horizon.label} | ${factor} | ${second.length} | ${percent(held.rate)} [${percent(held.lower)} ; ${percent(held.upper)}] | ${verdictOf(held)} |`
    )
  }

  // One factor for every horizon (the largest first-half choice at the ETF depth, 252
  // returns), checked on the second half only: the value the configuration may adopt.
  const single = Math.max(1, ...chosen)
  console.log()
  console.log(
    `Facteur unique choisi sur la première moitié (le plus grand des choix à 252 rendements) : ${single}. Configuration actuelle : ${SHORT_HISTORY_CONFIG.estimationWidening}. Vérification sur la seconde moitié :`
  )
  console.log()
  console.log(
    '| M0s (fenêtre) | Horizon | n (2de moitié) | Couverture M0s [Wilson 95 %] | Couverture M0 [Wilson 95 %] | CRPS M0s / M0 | Verdict hors échantillon |'
  )
  console.log('|---|---|---|---|---|---|---|')
  for (const window of WINDOWS) {
    for (const horizon of horizons) {
      const second = scoredPairs(horizon, shortModel(window, single)).filter(
        pair => pair.cutoff >= splitOf(horizon)
      )
      const held = coverage(second.map(pair => pair.model))
      const reference = coverage(second.map(pair => pair.m0))
      const ratio = meanCrps(second.map(pair => pair.model)) / meanCrps(second.map(pair => pair.m0))
      console.log(
        `| ${window} rendements | ${horizon.label} | ${second.length} | ${percent(held.rate)} [${percent(held.lower)} ; ${percent(held.upper)}] | ${percent(reference.rate)} [${percent(reference.lower)} ; ${percent(reference.upper)}] | ${ratio.toFixed(3)} | ${verdictOf(held)} |`
      )
    }
  }
}
