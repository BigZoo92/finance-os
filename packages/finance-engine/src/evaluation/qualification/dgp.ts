/**
 * Seeded data-generating processes of the promotion-gate qualification
 * (docs/finance-os-intelligence/alphafabric/qualification/02-promotion-gates.md).
 * SYNTHETIC: nothing here is market evidence. Each process yields, for one
 * registration, the daily rounds its gate would see — issue and resolution
 * instants, the per-date score difference d_t and its predictable loss bound —
 * with the dependence of the real pipeline: one round per issue date, windows
 * overlapping by h − 1 sessions, a cross-section of correlated instruments
 * averaged per date, volatility clustering.
 *
 * Under the null, every process satisfies the gate's H0 EXACTLY at its
 * boundary: E[d_t | information at issue] = δ for every t.
 * - `structural`: Gaussian forecasts of h-session returns scored by CRPS,
 *   scaled by the reference's spread. Returns are conditionally Gaussian with a
 *   persistent stochastic volatility whose path over each window is known at
 *   issue (to the process, not to the forecasters), so E[d | issue] has a
 *   closed form and the null is imposed by re-centring each instrument's
 *   difference on it. Score differences are skewed (left for a model narrower
 *   than the reference) and their spread clusters.
 * - `stylized`: d_t = δ + (s/√h)·Σ of the h daily shocks of its window, shocks
 *   a bounded martingale difference sequence: Gaussian, Student t3, GARCH
 *   clustered, left-skewed, or a rare large loss ("steamroller").
 */
import { normalCdf, normalPdf } from '../normal'
import type { Prng } from '../prng'

export const DAY_MS = 86_400_000
const SQRT_TWO_OVER_PI = Math.sqrt(2 / Math.PI)
const INV_SQRT_PI = 1 / Math.sqrt(Math.PI)

/** One round of a registration's gate. */
export type SimRound = {
  readonly issuedMs: number
  readonly resolvedMs: number
  readonly scoreDifference: number
  /** Predictable bound: scoreDifference ≥ −lossBound surely. */
  readonly lossBound: number
}

export type Calendar = 'crypto' | 'weekday'

export type HorizonSpec = {
  readonly label: '7d' | '30d' | '90d' | '365d' | '21s' | '63s' | '252s'
  readonly sessions: number
  readonly calendar: Calendar
  /** Calendar days from issue to the cycle that records the resolution. */
  readonly resolutionDays: number
}

/** Horizons of the market calendar, with the resolution delay of the daily cycle. */
export const HORIZON_SPECS: Readonly<Record<HorizonSpec['label'], HorizonSpec>> = {
  '7d': { label: '7d', sessions: 7, calendar: 'crypto', resolutionDays: 8 },
  '30d': { label: '30d', sessions: 30, calendar: 'crypto', resolutionDays: 31 },
  '90d': { label: '90d', sessions: 90, calendar: 'crypto', resolutionDays: 91 },
  '365d': { label: '365d', sessions: 365, calendar: 'crypto', resolutionDays: 366 },
  '21s': { label: '21s', sessions: 21, calendar: 'weekday', resolutionDays: 32 },
  '63s': { label: '63s', sessions: 63, calendar: 'weekday', resolutionDays: 93 },
  '252s': { label: '252s', sessions: 252, calendar: 'weekday', resolutionDays: 367 },
}

/** Calendar day of session `index` (weekday calendars skip weekends). */
export const sessionDay = (index: number, calendar: Calendar) =>
  calendar === 'crypto' ? index : Math.floor(index / 5) * 7 + (index % 5)

/** Sessions needed to cover `days` calendar days. */
export const sessionsForDays = (days: number, calendar: Calendar) =>
  calendar === 'crypto' ? days : Math.ceil((days * 5) / 7) + 5

/** CRPS of N(0, s²) at y. */
export const crpsGaussianZeroMean = (s: number, y: number) => {
  const z = y / s
  return s * (z * (2 * normalCdf(z) - 1) + 2 * normalPdf(z) - INV_SQRT_PI)
}

/** E[CRPS(N(0, s²), Y)] for Y ~ N(0, τ²). */
export const expectedCrpsGaussian = (s: number, tau: number) =>
  Math.sqrt(s * s + tau * tau) * SQRT_TWO_OVER_PI - s * INV_SQRT_PI

const lossRatioCache = new Map<number, number>()

/**
 * sup_y [CRPS(N(0, k²), y) − CRPS(N(0, 1), y)]: the largest scaled score loss
 * of a model whose spread is k times the reference's. A dense grid on
 * |z| ≤ 12, the tail limit (1 − k)/√π, and a small margin.
 */
export const lossRatio = (k: number): number => {
  const cached = lossRatioCache.get(k)
  if (cached !== undefined) return cached
  let worst = Math.max(0, (1 - k) * INV_SQRT_PI)
  for (let z = -12; z <= 12; z += 0.0025) {
    worst = Math.max(worst, crpsGaussianZeroMean(k, z) - crpsGaussianZeroMean(1, z))
  }
  const value = worst * (1 + 1e-6) + 1e-9
  lossRatioCache.set(k, value)
  return value
}

/** Standard normal draw truncated at ±limit (by rejection). */
const truncatedNormal = (prng: Prng, limit: number) => {
  for (;;) {
    const value = prng.normal()
    if (Math.abs(value) <= limit) return value
  }
}

// ---------------------------------------------------------------------------
// Structural market
// ---------------------------------------------------------------------------

export type MarketSpec = {
  readonly instruments: number
  /** Correlation of the instruments' daily returns. */
  readonly correlation: number
  /** Daily log-variance AR(1): persistence and innovation sd. */
  readonly volPersistence: number
  readonly volOfVol: number
  /** Correlation of the instruments' volatility innovations. */
  readonly volCorrelation: number
  /** Daily volatility around which log-variance mean-reverts. */
  readonly dailyVolatility: number
  /** EWMA decay of the reference's variance estimate. */
  readonly referenceDecay: number
}

export const DEFAULT_MARKET: MarketSpec = {
  instruments: 3,
  correlation: 0.6,
  volPersistence: 0.985,
  volOfVol: 0.12,
  volCorrelation: 0.7,
  dailyVolatility: 0.03,
  referenceDecay: 0.94,
}

export type SimulatedMarket = {
  readonly spec: MarketSpec
  readonly sessions: number
  /** Per instrument: prefix sums of returns and of variances (length sessions + 1). */
  readonly returnSums: readonly Float64Array[]
  readonly varianceSums: readonly Float64Array[]
  /** Per instrument: EWMA daily variance known at the close of each session. */
  readonly referenceVariance: readonly Float64Array[]
}

const BURN_IN = 250

/** Simulates `sessions` sessions (after a burn-in) of correlated returns with stochastic volatility. */
export const simulateMarket = (prng: Prng, spec: MarketSpec, sessions: number): SimulatedMarket => {
  const total = BURN_IN + sessions
  const { instruments: count } = spec
  const mean = Math.log(spec.dailyVolatility ** 2)
  const logVariance = new Float64Array(count).fill(mean)
  const ewma = new Float64Array(count).fill(spec.dailyVolatility ** 2)
  const returnSums = Array.from({ length: count }, () => new Float64Array(sessions + 1))
  const varianceSums = Array.from({ length: count }, () => new Float64Array(sessions + 1))
  const referenceVariance = Array.from({ length: count }, () => new Float64Array(sessions))
  const loadReturn = Math.sqrt(spec.correlation)
  const idioReturn = Math.sqrt(1 - spec.correlation)
  const loadVol = Math.sqrt(spec.volCorrelation)
  const idioVol = Math.sqrt(1 - spec.volCorrelation)
  for (let session = 0; session < total; session += 1) {
    const commonVol = prng.normal()
    const commonReturn = prng.normal()
    const index = session - BURN_IN
    for (let i = 0; i < count; i += 1) {
      logVariance[i] =
        mean +
        spec.volPersistence * ((logVariance[i] as number) - mean) +
        spec.volOfVol * (loadVol * commonVol + idioVol * prng.normal())
      const variance = Math.exp(logVariance[i] as number)
      const value = Math.sqrt(variance) * (loadReturn * commonReturn + idioReturn * prng.normal())
      if (index >= 0) {
        const sums = returnSums[i] as Float64Array
        const variances = varianceSums[i] as Float64Array
        sums[index + 1] = (sums[index] as number) + value
        variances[index + 1] = (variances[index] as number) + variance
      }
      ewma[i] =
        spec.referenceDecay * (ewma[i] as number) + (1 - spec.referenceDecay) * value * value
      if (index >= 0) (referenceVariance[i] as Float64Array)[index] = ewma[i] as number
    }
  }
  return { spec, sessions, returnSums, varianceSums, referenceVariance }
}

/** A forecaster of the structural market: its spread relative to the reference's. */
export type SpreadModel =
  | { readonly kind: 'scale'; readonly scale: number }
  /** Knows the true conditional spread (rounded to 0.001, capped to [0.5, 2] × the reference's). */
  | { readonly kind: 'oracle' }

export type StructuralRoundsInput = {
  readonly market: SimulatedMarket
  readonly horizon: HorizonSpec
  readonly model: SpreadModel
  /** The reference's spread multiplier (1: EWMA as is; < 1: too narrow). */
  readonly referenceBias?: number
  /** Issue sessions [from, to) of the registration. */
  readonly fromSession: number
  readonly toSession: number
  /** Epoch ms of session 0 at the cycle's time of day. */
  readonly originMs: number
  /** 'null': re-centred on E[d | issue] = minimumEffect; 'raw': the process as is (power). */
  readonly mode: 'null' | 'raw'
  readonly minimumEffect: number
}

/** Rounds of one registration on the structural market. */
export const structuralRounds = (input: StructuralRoundsInput): SimRound[] => {
  const { market, horizon, model, mode, minimumEffect: delta } = input
  const bias = input.referenceBias ?? 1
  const h = horizon.sessions
  const count = market.spec.instruments
  const rounds: SimRound[] = []
  const last = Math.min(input.toSession, market.sessions - h)
  for (let t = input.fromSession; t < last; t += 1) {
    let sum = 0
    let bound = 0
    for (let i = 0; i < count; i += 1) {
      // Forecast issued at the close of session t for sessions t + 1 … t + h.
      const reference =
        bias * Math.sqrt(h * ((market.referenceVariance[i] as Float64Array)[t] as number))
      const sums = market.returnSums[i] as Float64Array
      const variances = market.varianceSums[i] as Float64Array
      const outcome = (sums[t + 1 + h] as number) - (sums[t + 1] as number)
      const tau = Math.sqrt((variances[t + 1 + h] as number) - (variances[t + 1] as number))
      const scale =
        model.kind === 'scale'
          ? model.scale
          : Math.round(Math.min(2, Math.max(0.5, tau / reference)) * 1000) / 1000
      const spread = scale * reference
      const raw =
        (crpsGaussianZeroMean(reference, outcome) - crpsGaussianZeroMean(spread, outcome)) /
        reference
      const loss = lossRatio(scale)
      if (mode === 'raw') {
        sum += Math.max(-1, Math.min(1, raw))
        bound += Math.min(1, loss)
      } else {
        const conditional =
          (expectedCrpsGaussian(reference, tau) - expectedCrpsGaussian(spread, tau)) / reference
        sum += raw - conditional + delta
        bound += loss + conditional
      }
    }
    const issuedMs = input.originMs + sessionDay(t, horizon.calendar) * DAY_MS
    const scoreDifference = sum / count
    rounds.push({
      issuedMs,
      resolvedMs: issuedMs + horizon.resolutionDays * DAY_MS,
      scoreDifference,
      lossBound: mode === 'raw' ? bound / count : Math.max(0, bound / count - delta),
    })
  }
  return rounds
}

// ---------------------------------------------------------------------------
// Stylized score differences
// ---------------------------------------------------------------------------

export type ShockKind = 'gaussian' | 't3' | 'garch' | 'left_skew' | 'rare_loss'

/** Bounded, mean-zero, unit-variance daily shocks and the largest negative one. */
const shockSampler = (prng: Prng, kind: ShockKind) => {
  switch (kind) {
    case 'gaussian':
      return { draw: () => truncatedNormal(prng, 6), largestLoss: 6 }
    case 't3': {
      // t3 / √3 has unit variance; symmetric truncation keeps the mean at 0.
      const draw = () => {
        for (;;) {
          const z = prng.normal()
          let chi = 0
          for (let j = 0; j < 3; j += 1) chi += prng.normal() ** 2
          const value = z / Math.sqrt(chi / 3) / Math.sqrt(3)
          if (Math.abs(value) <= 15) return value
        }
      }
      return { draw, largestLoss: 15 }
    }
    case 'garch': {
      // GARCH(1,1) with persistence 0.98 and unit long-run variance, variance capped at 9.
      let variance = 1
      const draw = () => {
        const value = Math.sqrt(variance) * truncatedNormal(prng, 6)
        variance = Math.min(9, 0.02 + 0.08 * value * value + 0.9 * variance)
        return value
      }
      return { draw, largestLoss: 18 }
    }
    case 'left_skew': {
      // 1 − E with E ~ Exp(1) truncated at 15, re-centred exactly: skewness −2.
      const cut = 15
      const truncatedMean = (1 - (cut + 1) * Math.exp(-cut)) / (1 - Math.exp(-cut))
      const draw = () => {
        for (;;) {
          const e = -Math.log(1 - prng.uniform())
          if (e <= cut) return truncatedMean - e
        }
      }
      return { draw, largestLoss: cut }
    }
    case 'rare_loss': {
      // −7 with probability 2 %, a small gain otherwise: mean 0, variance 1, skewness ≈ −6.9.
      const p = 0.02
      const loss = Math.sqrt((1 - p) / p)
      const gain = (p * loss) / (1 - p)
      return { draw: () => (prng.uniform() < p ? -loss : gain), largestLoss: loss }
    }
  }
}

export type StylizedRoundsInput = {
  readonly prng: Prng
  readonly kind: ShockKind
  readonly horizon: HorizonSpec
  /** Issue sessions of the registration (consecutive, from session 0). */
  readonly sessions: number
  readonly instruments: number
  readonly correlation: number
  /** Standard deviation of one instrument's window difference. */
  readonly spread: number
  readonly originMs: number
  readonly minimumEffect: number
}

/** Rounds of one registration with stylized score differences (exact null at the boundary). */
export const stylizedRounds = (input: StylizedRoundsInput): SimRound[] => {
  const { prng, horizon, instruments: count, spread, minimumEffect: delta } = input
  const h = horizon.sessions
  const length = input.sessions + h + 1
  const common = shockSampler(prng, input.kind)
  const idio = Array.from({ length: count }, () => shockSampler(prng, input.kind))
  const load = Math.sqrt(input.correlation)
  const own = Math.sqrt(1 - input.correlation)
  const sums = Array.from({ length: count }, () => new Float64Array(length + 1))
  for (let session = 0; session < length; session += 1) {
    const shared = common.draw()
    for (let i = 0; i < count; i += 1) {
      const series = sums[i] as Float64Array
      series[session + 1] =
        (series[session] as number) +
        load * shared +
        own * (idio[i] as { draw: () => number }).draw()
    }
  }
  const scale = spread / Math.sqrt(h)
  // Each shock is ≥ −(load + own)·largestLoss; clipping at [2δ − 1, 1] keeps |d| ≤ 1 (never
  // reached by these spreads: the clip is a guard, symmetric around δ).
  const largest = (load + own) * common.largestLoss
  const lossBound = Math.min(1 - 2 * delta, Math.max(0, spread * Math.sqrt(h) * largest - delta))
  const rounds: SimRound[] = []
  for (let t = 0; t < input.sessions; t += 1) {
    let sum = 0
    for (let i = 0; i < count; i += 1) {
      const series = sums[i] as Float64Array
      const window = (series[t + 1 + h] as number) - (series[t + 1] as number)
      sum += Math.max(2 * delta - 1, Math.min(1, delta + scale * window))
    }
    const issuedMs = input.originMs + sessionDay(t, horizon.calendar) * DAY_MS
    rounds.push({
      issuedMs,
      resolvedMs: issuedMs + horizon.resolutionDays * DAY_MS,
      scoreDifference: sum / count,
      lossBound,
    })
  }
  return rounds
}
