import { normalQuantile } from '../../../evaluation/normal'
import type { PointInTimePanel } from '../../../market/panel'
import type { RegimeConfigInput } from '../../../regime/config'
import { computeRegimeState } from '../../../regime/engine'
import type { ForecastHorizon, MarketForecast, MarketForecaster } from '../types'
import {
  abstained,
  forecastBase,
  issued,
  logReturnHistory,
  periodsPerYear,
  riskFreeLogReturn,
  SESSIONS_PER_YEAR,
  trailingLogReturn,
  VARIANCE_PERSISTENCE,
} from './common'
import {
  distributionFromLogDraws,
  REFERENCE_MODEL_CONFIG,
  referenceDraws,
  type ReferenceDraws,
  type ReferenceOverrides,
} from './reference'

/**
 * Challengers of M0. Each one is the reference distribution transformed by a
 * single, pre-specified idea, so a score difference can only come from that
 * idea (the draws are shared: common random numbers). Tilt sizes are fixed
 * before any evaluation and never fitted to returns.
 */

type Model = { id: string; version: string; family: MarketForecaster['family'] }

const shifted = (draws: ReferenceDraws, shift: number) =>
  distributionFromLogDraws(
    Float64Array.from(draws.logSamples, value => value + shift),
    draws.riskFreeLog
  )

const fromReference = (
  model: Model,
  panel: PointInTimePanel,
  instrumentId: string,
  horizon: ForecastHorizon,
  seed: number,
  transform: (draws: ReferenceDraws) => { shift: number; notes: Record<string, number> } | string,
  overrides: ReferenceOverrides = {}
): MarketForecast => {
  const base = forecastBase(model, panel, instrumentId, horizon)
  const draws = referenceDraws(
    panel,
    instrumentId,
    horizon,
    seed,
    REFERENCE_MODEL_CONFIG,
    overrides
  )
  if ('abstain' in draws)
    return abstained(base, draws.abstain.code, draws.abstain.detail, draws.observations)
  const result = transform(draws)
  if (typeof result === 'string') {
    return abstained(base, 'INSUFFICIENT_EVIDENCE', result, draws.observations)
  }
  return issued(base, shifted(draws, result.shift), {
    observations: draws.observations,
    dataQuality: draws.dataQuality,
    notes: { ...draws.notes, ...result.notes, shift: result.shift },
  })
}

// ---------------------------------------------------------------------------
// Trend: time-series momentum (Moskowitz, Ooi & Pedersen 2012)
// ---------------------------------------------------------------------------

/** Annual tilt = κ × sign(12-month excess return) × current annual volatility. */
export const TSMOM_KAPPA = 0.1

export const createTimeSeriesMomentumForecaster = (): MarketForecaster => {
  const model = { id: 'market.trend.tsmom_12m', version: '1', family: 'trend' as const }
  return {
    ...model,
    hypothesis:
      'Le signe du rendement excédentaire des 12 derniers mois prédit le signe du suivant : inclinaison annuelle de 0,1 × volatilité courante dans ce sens (Moskowitz, Ooi & Pedersen 2012).',
    requires: [{ kind: 'total_returns', minSessions: 504 }],
    forecast: ({ panel, instrumentIds, horizon, seed }) =>
      instrumentIds.map(instrumentId =>
        fromReference(model, panel, instrumentId, horizon, seed, draws => {
          const instrument = panel.instrument(instrumentId)
          const periods = instrument ? periodsPerYear(instrument) : SESSIONS_PER_YEAR
          const history = logReturnHistory(panel, instrumentId)
          const past = trailingLogReturn(history.logReturns, periods)
          if (past === null) return 'less than 12 months of history'
          const riskFreeYear = draws.years > 0 ? draws.riskFreeLog / draws.years : 0
          const signal = Math.sign(past - riskFreeYear)
          return {
            shift: TSMOM_KAPPA * signal * draws.annualVolatility * draws.years,
            notes: { signal, trailingExcess: past - riskFreeYear },
          }
        })
      ),
  }
}

// ---------------------------------------------------------------------------
// Cross-sectional momentum within an asset class (Jegadeesh & Titman 1993;
// Asness, Moskowitz & Pedersen 2013)
// ---------------------------------------------------------------------------

export const XSMOM_KAPPA = 0.05
const XSMOM_MIN_PEERS = 5

export const createCrossSectionalMomentumForecaster = (): MarketForecaster => {
  const model = {
    id: 'market.xsmom.12_1',
    version: '1',
    family: 'cross_sectional_momentum' as const,
  }
  return {
    ...model,
    hypothesis:
      'Dans une même classe d’actifs, le rang du rendement 12-1 mois prédit le rang suivant : inclinaison annuelle de 0,05 × score normal du rang × volatilité courante.',
    requires: [{ kind: 'universe', minInstruments: XSMOM_MIN_PEERS }],
    forecast: ({ panel, instrumentIds, horizon, seed }) => {
      // Ranks are computed over every tradable instrument of the class known at
      // the cutoff, not only the requested ones.
      const momentum = new Map<string, { assetClass: string; value: number }>()
      for (const instrument of panel.instruments()) {
        if (!instrument.tradable) continue
        const periods = periodsPerYear(instrument)
        const history = logReturnHistory(panel, instrument.id)
        const value = trailingLogReturn(
          history.logReturns,
          periods - Math.round(periods / 12),
          Math.round(periods / 12)
        )
        if (value !== null)
          momentum.set(instrument.id, { assetClass: instrument.assetClass, value })
      }
      const scores = new Map<string, number>()
      const byClass = new Map<string, Array<{ id: string; value: number }>>()
      for (const [id, entry] of momentum) {
        const peers = byClass.get(entry.assetClass) ?? []
        peers.push({ id, value: entry.value })
        byClass.set(entry.assetClass, peers)
      }
      for (const peers of byClass.values()) {
        if (peers.length < XSMOM_MIN_PEERS) continue
        const sorted = [...peers].sort((a, b) => a.value - b.value || (a.id < b.id ? -1 : 1))
        sorted.forEach((peer, rank) => {
          // Blom normal score of the rank.
          scores.set(peer.id, normalQuantile((rank + 1 - 0.375) / (sorted.length + 0.25)))
        })
      }
      return instrumentIds.map(instrumentId =>
        fromReference(model, panel, instrumentId, horizon, seed, draws => {
          const score = scores.get(instrumentId)
          if (score === undefined) return `fewer than ${XSMOM_MIN_PEERS} peers with 12-1 momentum`
          return {
            shift: XSMOM_KAPPA * score * draws.annualVolatility * draws.years,
            notes: { rankScore: score },
          }
        })
      )
    },
  }
}

// ---------------------------------------------------------------------------
// Volatility: GARCH(1,1) with variance targeting (Bollerslev 1986)
// ---------------------------------------------------------------------------

export type GarchFit = {
  alpha: number
  beta: number
  longRun: number
  logLikelihood: number
  current: number
}

/** Gaussian quasi-likelihood of a variance-targeted GARCH(1,1). */
const garchLogLikelihood = (
  returns: Float64Array,
  alpha: number,
  beta: number,
  longRun: number
) => {
  const omega = longRun * (1 - alpha - beta)
  let variance = longRun
  let logLikelihood = 0
  for (const value of returns) {
    logLikelihood -= 0.5 * (Math.log(2 * Math.PI * variance) + (value * value) / variance)
    variance = omega + alpha * value * value + beta * variance
  }
  return { logLikelihood, next: variance }
}

/**
 * Fits (α, β) on a coarse grid then a local refinement; α + β < 0.999,
 * α ∈ [0.01, 0.3]. Deterministic. Returns the one-step-ahead variance.
 */
export const fitGarch = (returns: Float64Array): GarchFit | null => {
  if (returns.length < 250) return null
  let longRun = 0
  for (const value of returns) longRun += value * value
  longRun /= returns.length
  if (!(longRun > 0)) return null
  let best = { alpha: 0.05, beta: 0.9, logLikelihood: -Infinity, next: longRun }
  const consider = (alpha: number, beta: number) => {
    if (alpha < 0.005 || alpha > 0.3 || beta < 0.5 || alpha + beta >= 0.999) return
    const result = garchLogLikelihood(returns, alpha, beta, longRun)
    if (result.logLikelihood > best.logLikelihood) best = { alpha, beta, ...result }
  }
  for (let alpha = 0.02; alpha <= 0.2; alpha += 0.02) {
    for (let beta = 0.7; beta < 0.995; beta += 0.02) consider(alpha, beta)
  }
  for (let step = 0.01; step >= 0.000_5; step /= 2) {
    let improved = true
    while (improved) {
      improved = false
      const { alpha, beta, logLikelihood } = best
      for (const [da, db] of [
        [step, 0],
        [-step, 0],
        [0, step],
        [0, -step],
        [step, -step],
        [-step, step],
      ] as const) {
        consider(alpha + da, beta + db)
      }
      improved = best.logLikelihood > logLikelihood
    }
  }
  return {
    alpha: best.alpha,
    beta: best.beta,
    longRun,
    logLikelihood: best.logLikelihood,
    current: best.next,
  }
}

export const garchHorizonVariance = (fit: GarchFit, horizon: number) => {
  const persistence = fit.alpha + fit.beta
  const geometric = (1 - persistence ** horizon) / (1 - persistence)
  return horizon * fit.longRun + geometric * (fit.current - fit.longRun)
}

const GARCH_WINDOW = 2520

export const createGarchForecaster = (): MarketForecaster => {
  const model = { id: 'market.vol.garch11', version: '1', family: 'volatility' as const }
  return {
    ...model,
    hypothesis:
      'Une GARCH(1,1) estimée (ciblage de variance, 10 ans) prévoit mieux la largeur de la distribution que la EWMA à persistance fixe de M0 (QLIKE et CRPS).',
    requires: [{ kind: 'total_returns', minSessions: 504 }],
    forecast: ({ panel, instrumentIds, horizon, seed }) =>
      instrumentIds.map(instrumentId => {
        const history = logReturnHistory(panel, instrumentId)
        const window = history.logReturns.subarray(
          Math.max(0, history.logReturns.length - GARCH_WINDOW)
        )
        const fit = fitGarch(window)
        if (!fit) {
          return abstained(
            forecastBase(model, panel, instrumentId, horizon),
            'INSUFFICIENT_EVIDENCE',
            'GARCH needs 250 returns',
            window.length
          )
        }
        return fromReference(
          model,
          panel,
          instrumentId,
          horizon,
          seed,
          () => ({ shift: 0, notes: { garchAlpha: fit.alpha, garchBeta: fit.beta } }),
          { horizonVariance: garchHorizonVariance(fit, horizon.sessions) }
        )
      }),
  }
}

// ---------------------------------------------------------------------------
// Volatility: HAR on squared daily returns (Corsi 2009)
// ---------------------------------------------------------------------------

/** Ordinary least squares by normal equations (small k), Gaussian elimination with pivoting. */
export const ordinaryLeastSquares = (rows: readonly number[][], targets: readonly number[]) => {
  const k = rows[0]?.length ?? 0
  const xtx = Array.from({ length: k }, () => Array.from({ length: k }, () => 0))
  const xty = Array.from({ length: k }, () => 0)
  rows.forEach((row, index) => {
    for (let i = 0; i < k; i += 1) {
      xty[i] = (xty[i] as number) + (row[i] as number) * (targets[index] as number)
      for (let j = 0; j < k; j += 1) {
        ;(xtx[i] as number[])[j] =
          ((xtx[i] as number[])[j] as number) + (row[i] as number) * (row[j] as number)
      }
    }
  })
  // Solve xtx · b = xty.
  const matrix = xtx.map((row, index) => [...row, xty[index] as number])
  for (let column = 0; column < k; column += 1) {
    let pivot = column
    for (let row = column + 1; row < k; row += 1) {
      if (
        Math.abs((matrix[row] as number[])[column] as number) >
        Math.abs((matrix[pivot] as number[])[column] as number)
      )
        pivot = row
    }
    if (Math.abs((matrix[pivot] as number[])[column] as number) < 1e-12) return null
    ;[matrix[column], matrix[pivot]] = [matrix[pivot] as number[], matrix[column] as number[]]
    const lead = matrix[column] as number[]
    for (let row = 0; row < k; row += 1) {
      if (row === column) continue
      const target = matrix[row] as number[]
      const factor = (target[column] as number) / (lead[column] as number)
      for (let c = column; c <= k; c += 1)
        target[c] = (target[c] as number) - factor * (lead[c] as number)
    }
  }
  return matrix.map((row, index) => (row[k] as number) / (row[index] as number))
}

const HAR_WINDOW = 2520

/** Log-HAR: log(mean r² over the next h) on log daily, weekly and monthly averages of r². */
export const harHorizonVariance = (returns: Float64Array, horizon: number) => {
  const squares = Float64Array.from(returns, value => value * value)
  const epsilon = 1e-10
  const average = (end: number, length: number) => {
    let sum = 0
    for (let index = end - length; index < end; index += 1) sum += squares[index] as number
    return sum / length
  }
  const features = (end: number) => [
    1,
    Math.log(average(end, 1) + epsilon),
    Math.log(average(end, 5) + epsilon),
    Math.log(average(end, 22) + epsilon),
  ]
  const rows: number[][] = []
  const targets: number[] = []
  for (let end = 22; end + horizon <= squares.length; end += 1) {
    rows.push(features(end))
    let future = 0
    for (let index = end; index < end + horizon; index += 1) future += squares[index] as number
    targets.push(Math.log(future / horizon + epsilon))
  }
  if (rows.length < 250) return null
  const coefficients = ordinaryLeastSquares(rows, targets)
  if (!coefficients) return null
  let residualVariance = 0
  rows.forEach((row, index) => {
    const fitted = row.reduce((sum, value, i) => sum + value * (coefficients[i] as number), 0)
    residualVariance += ((targets[index] as number) - fitted) ** 2
  })
  residualVariance /= rows.length
  const latest = features(squares.length)
  const predicted = latest.reduce((sum, value, i) => sum + value * (coefficients[i] as number), 0)
  // exp(E[log]) underestimates the mean: lognormal correction (overlapping targets: approximation).
  return horizon * Math.exp(predicted + residualVariance / 2)
}

export const createHarForecaster = (): MarketForecaster => {
  const model = { id: 'market.vol.har', version: '1', family: 'volatility' as const }
  return {
    ...model,
    hypothesis:
      'Une régression HAR log (moyennes jour, semaine, mois des carrés) prévoit mieux la variance de l’horizon que la EWMA de M0 (QLIKE et CRPS).',
    requires: [{ kind: 'total_returns', minSessions: 504 }],
    forecast: ({ panel, instrumentIds, horizon, seed }) =>
      instrumentIds.map(instrumentId => {
        const history = logReturnHistory(panel, instrumentId)
        const window = history.logReturns.subarray(
          Math.max(0, history.logReturns.length - HAR_WINDOW)
        )
        const variance = window.length > 300 ? harHorizonVariance(window, horizon.sessions) : null
        if (variance === null) {
          return abstained(
            forecastBase(model, panel, instrumentId, horizon),
            'INSUFFICIENT_EVIDENCE',
            'HAR needs 250 complete windows',
            window.length
          )
        }
        return fromReference(
          model,
          panel,
          instrumentId,
          horizon,
          seed,
          () => ({ shift: 0, notes: {} }),
          {
            horizonVariance: variance,
          }
        )
      }),
  }
}

// ---------------------------------------------------------------------------
// Carry: bond yield over the risk-free rate (Koijen, Moskowitz, Pedersen &
// Vrugt 2018)
// ---------------------------------------------------------------------------

/** Instrument → yield series of matching duration (percent per year). */
export type CarryMap = Readonly<Record<string, string>>

export const createCarryForecaster = (carryMap: CarryMap): MarketForecaster => {
  const model = { id: 'market.carry.yield_spread', version: '1', family: 'carry' as const }
  return {
    ...model,
    hypothesis:
      'Pour une obligation, le rendement excédentaire attendu est l’écart entre le taux de la maturité correspondante et le sans risque (portage), au lieu de la prime a priori de M0.',
    requires: [{ kind: 'total_returns', minSessions: 504 }],
    forecast: ({ panel, instrumentIds, horizon, seed }) =>
      instrumentIds.map(instrumentId =>
        fromReference(model, panel, instrumentId, horizon, seed, draws => {
          const seriesId = carryMap[instrumentId]
          if (!seriesId) return 'no yield series mapped to this instrument'
          const yieldLog = riskFreeLogReturn(panel, [seriesId], draws.years)
          if (yieldLog.missing) return `yield series ${seriesId} unavailable at the cutoff`
          const priorExcess = draws.notes.excessPosterior ?? 0
          // Replace M0's premium by the carry over the horizon.
          const shift = yieldLog.value - draws.riskFreeLog - priorExcess * draws.years
          return {
            shift,
            notes: { carry: (yieldLog.value - draws.riskFreeLog) / Math.max(draws.years, 1e-9) },
          }
        })
      ),
  }
}

// ---------------------------------------------------------------------------
// Regime-scaled volatility (Hamilton 1989; Ang & Bekaert 2002): the regime is
// used as a RISK variable only — it rescales the width, never the centre.
// ---------------------------------------------------------------------------

export const createRegimeScaledForecaster = (
  regimeConfig: RegimeConfigInput = {}
): MarketForecaster => {
  const model = { id: 'market.regime.vol_scaled', version: '1', family: 'regime' as const }
  return {
    ...model,
    hypothesis:
      'L’état de régime filtré (HMM à 3 états sur la volatilité) apporte une information de largeur au-delà de la EWMA de M0 : volatilité multipliée par le facteur du mélange d’états, amorti sur l’horizon.',
    requires: [{ kind: 'total_returns', minSessions: 504 }],
    forecast: ({ panel, instrumentIds, horizon, seed }) => {
      const state = computeRegimeState(panel, regimeConfig)
      return instrumentIds.map(instrumentId => {
        if (state.outOfDistribution.isOutOfDistribution) {
          return abstained(
            forecastBase(model, panel, instrumentId, horizon),
            'OUT_OF_DISTRIBUTION',
            `regime features at percentile ${state.outOfDistribution.percentile.toFixed(3)}`
          )
        }
        // The scale decays toward 1 at the variance persistence of M0.
        const decay =
          (VARIANCE_PERSISTENCE * (1 - VARIANCE_PERSISTENCE ** horizon.sessions)) /
          ((1 - VARIANCE_PERSISTENCE) * horizon.sessions)
        const scale = 1 + (state.volatilityScale - 1) * decay
        return fromReference(
          model,
          panel,
          instrumentId,
          horizon,
          seed,
          () => ({
            shift: 0,
            notes: {
              regimeScale: scale,
              pCalm: state.probabilities.calm,
              pStressed: state.probabilities.stressed,
            },
          }),
          { volatilityScale: scale }
        )
      })
    },
  }
}
