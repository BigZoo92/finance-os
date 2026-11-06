/**
 * Scenarios of the promotion-gate qualification (SYNTHETIC). Each experiment
 * builds real sealed pre-registrations (`buildMarketPreregistration`, the
 * current ledger rule or the superseded one, `amendToCurrentRule`), draws the
 * rounds their gates would see from `dgp.ts`, and replays every registration's
 * daily evaluation with the real gate (`replay.ts`). It returns, per
 * registration, whether it was ever promoted; a family is falsely promoted when
 * any of its true-null registrations is.
 */
import {
  amendToCurrentRule,
  buildMarketPreregistration,
  legacyMarketPromotionRule,
  marketPlannedRounds,
  marketPromotionRule,
  MARKET_MINIMUM_EFFECT,
} from '../../forecast/market/governance'
import { createGarchForecaster } from '../../forecast/market/models/challengers'
import type { ForecastHorizon } from '../../forecast/market/types'
import { createPrng, type Prng } from '../prng'
import { sealPreregistration, type Preregistration } from '../promotion'
import { createEProcess } from '../sequential'
import {
  DAY_MS,
  DEFAULT_MARKET,
  HORIZON_SPECS,
  sessionDay,
  sessionsForDays,
  simulateMarket,
  structuralRounds,
  stylizedRounds,
  type HorizonSpec,
  type MarketSpec,
  type ShockKind,
  type SimRound,
  type SimulatedMarket,
  type SpreadModel,
} from './dgp'
import { replayRegistration } from './replay'

/**
 * - `legacy`: the superseded production rule (α = 0.05 / challengers registered
 *   together, group-sequential DM-HLN looks OR the symmetric e-process);
 * - `ledger`: the current rule (ledger slot level, anytime-valid e-process only).
 * A scenario may override α of either (`testAlpha`) to compare the two tests
 * at one common level.
 */
export type RuleKind = 'legacy' | 'ledger'

export type ExperimentResult = {
  /** Per registration: label, sealed α, ever promoted. */
  readonly registrations: ReadonlyArray<{
    readonly label: string
    readonly alpha: number
    readonly promoted: boolean
  }>
}

export type Scenario = {
  readonly id: string
  readonly title: string
  /** 'size': every registration is a true null; 'power': the model is truly better. */
  readonly kind: 'size' | 'power'
  readonly run: (seed: number, rule: RuleKind) => ExperimentResult
}

/** Monday 2027-01-04 at the cycle's hour: session 0 of every experiment. */
const ORIGIN_MS = Date.parse('2027-01-04T20:00:00.000Z')
const DELTA = MARKET_MINIMUM_EFFECT
const forecasterIdentity = createGarchForecaster()

const horizonOf = (spec: HorizonSpec): ForecastHorizon => ({
  sessions: spec.sessions,
  label: spec.label,
})

type RegistrationInput = {
  readonly rule: RuleKind
  readonly horizon: HorizonSpec
  /** Ledger slot (current rule). */
  readonly slot: number
  /** Challengers registered together (superseded rule). */
  readonly challengerCount: number
  readonly modelId: string
  /** First issue session (registration one hour before it). */
  readonly session: number
  /** Overrides α for a per-test size at a common level (no family-wise slot). */
  readonly testAlpha?: number
  readonly searchSpace?: Readonly<Record<string, readonly number[]>>
}

/** A sealed registration, as the governance would store it. */
export const simulatedRegistration = (input: RegistrationInput): Preregistration => {
  const registeredAt = new Date(
    ORIGIN_MS + sessionDay(input.session, input.horizon.calendar) * DAY_MS - 3_600_000
  ).toISOString()
  const sealed = buildMarketPreregistration({
    forecaster: { ...forecasterIdentity, id: input.modelId, version: '1' },
    horizon: horizonOf(input.horizon),
    universe: ['SIM'],
    registeredAt,
    ledgerSlot: input.slot,
    ...(input.searchSpace ? { searchSpace: input.searchSpace } : {}),
  })
  const { hash: _hash, ...content } = sealed
  if (input.rule === 'legacy') {
    const rule = legacyMarketPromotionRule(input.challengerCount, horizonOf(input.horizon))
    return sealPreregistration({
      ...content,
      promotionRule: input.testAlpha === undefined ? rule : { ...rule, alpha: input.testAlpha },
    })
  }
  if (input.testAlpha === undefined) return sealed
  const { familyWise: _slot, ...rule } = marketPromotionRule(input.slot, horizonOf(input.horizon))
  return sealPreregistration({ ...content, promotionRule: { ...rule, alpha: input.testAlpha } })
}

/** The registration's budget: rounds issued after it and resolved within its stopping rule. */
const withinBudget = (preregistration: Preregistration, rounds: readonly SimRound[]) => {
  const registered = Date.parse(preregistration.registeredAt)
  const end = registered + preregistration.stoppingRule.maxDurationDays * DAY_MS
  return rounds.filter(round => round.issuedMs > registered && round.resolvedMs <= end)
}

/** Sessions a registration starting at `session` may use. */
const lifetimeSessions = (preregistration: Preregistration, horizon: HorizonSpec) =>
  sessionsForDays(preregistration.stoppingRule.maxDurationDays, horizon.calendar) + 2

const result = (
  rows: Array<{ label: string; preregistration: Preregistration; promoted: boolean }>
): ExperimentResult => ({
  registrations: rows.map(row => ({
    label: row.label,
    alpha: row.preregistration.promotionRule.alpha,
    promoted: row.promoted,
  })),
})

/** Ledger slots in the governance's order: horizons with the most planned rounds first. */
const slotOrder = (horizons: readonly HorizonSpec[]) =>
  horizons
    .map((horizon, index) => ({ horizon, index }))
    .toSorted(
      (left, right) =>
        marketPlannedRounds(horizonOf(right.horizon)) - marketPlannedRounds(horizonOf(left.horizon))
    )

// ---------------------------------------------------------------------------
// Single registrations
// ---------------------------------------------------------------------------

const singleStylized = (
  id: string,
  title: string,
  kind: ShockKind,
  horizon: HorizonSpec,
  options: { instruments?: number; correlation?: number; testAlpha?: number } = {}
): Scenario => ({
  id,
  title,
  kind: 'size',
  run: (seed, rule) => {
    const prng = createPrng(seed)
    const preregistration = simulatedRegistration({
      rule,
      horizon,
      slot: 1,
      challengerCount: 1,
      modelId: 'sim.single',
      session: 0,
      ...(options.testAlpha === undefined ? {} : { testAlpha: options.testAlpha }),
    })
    const rounds = stylizedRounds({
      prng,
      kind,
      horizon,
      sessions: lifetimeSessions(preregistration, horizon),
      instruments: options.instruments ?? 3,
      correlation: options.correlation ?? 0.6,
      spread: 0.05,
      originMs: ORIGIN_MS,
      minimumEffect: DELTA,
    })
    const replay = replayRegistration(preregistration, withinBudget(preregistration, rounds))
    return result([{ label: horizon.label, preregistration, promoted: replay.promoted }])
  },
})

const marketFor = (prng: Prng, spec: MarketSpec, sessions: number) =>
  simulateMarket(prng, spec, sessions)

const singleStructural = (
  id: string,
  title: string,
  horizon: HorizonSpec,
  model: SpreadModel,
  options: {
    market?: Partial<MarketSpec>
    mode?: 'null' | 'raw'
    referenceBias?: number
    testAlpha?: number
    slot?: number
    challengerCount?: number
    kind?: Scenario['kind']
  } = {}
): Scenario => ({
  id,
  title,
  kind: options.kind ?? 'size',
  run: (seed, rule) => {
    const prng = createPrng(seed)
    const preregistration = simulatedRegistration({
      rule,
      horizon,
      slot: options.slot ?? 1,
      challengerCount: options.challengerCount ?? 1,
      modelId: 'sim.structural',
      session: 0,
      ...(options.testAlpha === undefined ? {} : { testAlpha: options.testAlpha }),
    })
    const sessions = lifetimeSessions(preregistration, horizon) + horizon.sessions + 1
    const market = marketFor(prng, { ...DEFAULT_MARKET, ...options.market }, sessions)
    const rounds = structuralRounds({
      market,
      horizon,
      model,
      ...(options.referenceBias === undefined ? {} : { referenceBias: options.referenceBias }),
      fromSession: 0,
      toSession: sessions,
      originMs: ORIGIN_MS,
      mode: options.mode ?? 'null',
      minimumEffect: DELTA,
    })
    const replay = replayRegistration(preregistration, withinBudget(preregistration, rounds))
    return result([{ label: horizon.label, preregistration, promoted: replay.promoted }])
  },
})

// ---------------------------------------------------------------------------
// Families
// ---------------------------------------------------------------------------

/** Every (model, horizon) registered on the same day on one market; slots by horizon, then model. */
const familyStructural = (
  id: string,
  title: string,
  models: ReadonlyArray<{ readonly label: string; readonly scale: number }>,
  horizons: readonly HorizonSpec[],
  challengerCount: number
): Scenario => ({
  id,
  title,
  kind: 'size',
  run: (seed, rule) => {
    const prng = createPrng(seed)
    const ordered = slotOrder(horizons).flatMap(({ horizon }) =>
      models.map(model => ({ horizon, model }))
    )
    const registrations = ordered.map(({ horizon, model }, index) => ({
      horizon,
      model,
      preregistration: simulatedRegistration({
        rule,
        horizon,
        slot: index + 1,
        challengerCount,
        modelId: `sim.${model.label}`,
        session: 0,
      }),
    }))
    const sessions =
      Math.max(
        ...registrations.map(
          row => lifetimeSessions(row.preregistration, row.horizon) + row.horizon.sessions
        )
      ) + 1
    const market = marketFor(prng, DEFAULT_MARKET, sessions)
    return result(
      registrations.map(row => {
        const rounds = structuralRounds({
          market,
          horizon: row.horizon,
          model: { kind: 'scale', scale: row.model.scale },
          fromSession: 0,
          toSession: sessions,
          originMs: ORIGIN_MS,
          mode: 'null',
          minimumEffect: DELTA,
        })
        return {
          label: `${row.model.label}@${row.horizon.label}`,
          preregistration: row.preregistration,
          promoted: replayRegistration(
            row.preregistration,
            withinBudget(row.preregistration, rounds)
          ).promoted,
        }
      })
    )
  },
})

/** Resolution instant at which the harm e-process (family level) ends a gate, or null. */
const replayHarmEnd = (preregistration: Preregistration, rounds: readonly SimRound[]) => {
  const { alpha, familyWise } = preregistration.promotionRule
  const level = familyWise?.familyAlpha ?? alpha
  // The gate's not_significantly_worse: the mixture e-process on −d, registered bound.
  const harm = createEProcess({ bound: preregistration.metric.differenceBound })
  let lastResolved = Number.NEGATIVE_INFINITY
  for (const round of rounds) {
    if (round.issuedMs < lastResolved) continue
    lastResolved = round.resolvedMs
    harm.update(-round.scoreDifference)
    if (harm.rejectsAt(level)) return round.resolvedMs
  }
  return null
}

/**
 * The learning loop over `years`: one segment, a challenger registered, judged
 * until its gate ends (harm REJECT or stopping rule), then a new challenger
 * the next day, each a true null: half at the boundary E[d | issue] = δ, half
 * clearly harmful (E[d | issue] = −0.03). Slots follow `firstSlot` (the
 * catalog registered before them).
 */
const learningLoop = (
  id: string,
  title: string,
  years: number,
  firstSlot: number,
  challengerCount: number
): Scenario => ({
  id,
  title,
  kind: 'size',
  run: (seed, rule) => {
    const prng = createPrng(seed)
    const horizon = HORIZON_SPECS['7d']
    const total = years * 365
    const market = marketFor(prng, DEFAULT_MARKET, total + 4 * 365 + horizon.sessions + 2)
    const rows: Array<{ label: string; preregistration: Preregistration; promoted: boolean }> = []
    let session = 0
    let index = 0
    while (session < total) {
      const preregistration = simulatedRegistration({
        rule,
        horizon,
        slot: firstSlot + index,
        challengerCount,
        modelId: `sim.learned.${index}`,
        session,
      })
      const boundary = prng.uniform() < 0.5
      const scale = Math.round((0.8 + 0.5 * prng.uniform()) * 1000) / 1000
      const rounds = withinBudget(
        preregistration,
        structuralRounds({
          market,
          horizon,
          model: { kind: 'scale', scale },
          fromSession: session,
          toSession: session + lifetimeSessions(preregistration, horizon),
          originMs: ORIGIN_MS,
          mode: 'null',
          minimumEffect: boundary ? DELTA : -0.03,
        })
      )
      const replay = replayRegistration(preregistration, rounds)
      rows.push({ label: `challenger ${index + 1}`, preregistration, promoted: replay.promoted })
      if (replay.promoted) break
      // The gate ends at its harm REJECT, else at its stopping rule; a new challenger the next day.
      const endMs =
        replayHarmEnd(preregistration, rounds) ??
        Date.parse(preregistration.registeredAt) +
          preregistration.stoppingRule.maxDurationDays * DAY_MS
      session = Math.ceil((endMs - ORIGIN_MS) / DAY_MS) + 1
      index += 1
    }
    return result(rows)
  },
})

/**
 * Amendment before data: a registration of the superseded rule, re-sealed three
 * days later under the current rule by `amendToCurrentRule` (no evidence
 * resolved yet); only the amendment is judged, on rounds issued after it.
 */
const amendmentScenario: Scenario = {
  id: 'pre_data_amendment',
  title: 'Registration of the old rule amended before data to the ledger rule (7d)',
  kind: 'size',
  run: (seed, rule) => {
    const prng = createPrng(seed)
    const horizon = HORIZON_SPECS['7d']
    const original = simulatedRegistration({
      rule: 'legacy',
      horizon,
      slot: 1,
      challengerCount: 5,
      modelId: 'sim.amended',
      session: 0,
    })
    const amendedAt = new Date(Date.parse(original.registeredAt) + 3 * DAY_MS).toISOString()
    const judged =
      rule === 'ledger'
        ? (amendToCurrentRule(original, horizonOf(horizon), amendedAt, 1) as Preregistration)
        : original
    const sessions = lifetimeSessions(judged, horizon) + 8
    const market = marketFor(prng, DEFAULT_MARKET, sessions + horizon.sessions + 1)
    const rounds = structuralRounds({
      market,
      horizon,
      model: { kind: 'scale', scale: 0.85 },
      fromSession: 0,
      toSession: sessions,
      originMs: ORIGIN_MS,
      mode: 'null',
      minimumEffect: DELTA,
    })
    return result([
      {
        label: rule === 'ledger' ? 'amended' : 'original',
        preregistration: judged,
        promoted: replayRegistration(judged, withinBudget(judged, rounds)).promoted,
      },
    ])
  },
}

/**
 * Research selection and an overfit challenger: `variants` parameterisations
 * are compared on two years of history, the best in-sample one is registered
 * (its whole grid in the search space) and judged prospectively. Every variant
 * is a true null prospectively (E[d | issue] = δ); in sample they differ only
 * by their own noise, which the selection exploits.
 */
const selectionScenario = (id: string, title: string, variants: number): Scenario => ({
  id,
  title,
  kind: 'size',
  run: (seed, rule) => {
    const prng = createPrng(seed)
    const horizon = HORIZON_SPECS['7d']
    const historySessions = 2 * 365
    const grid = Array.from({ length: variants }, (_, index) => index)
    let best = Number.NEGATIVE_INFINITY
    let bestVariant = 0
    for (const variant of grid) {
      const history = stylizedRounds({
        prng,
        kind: 'gaussian',
        horizon,
        sessions: historySessions,
        instruments: 3,
        correlation: 0.6,
        spread: 0.05,
        originMs: ORIGIN_MS - (historySessions + 30) * DAY_MS,
        minimumEffect: DELTA,
      })
      const mean = history.reduce((sum, round) => sum + round.scoreDifference, 0) / history.length
      if (mean > best) {
        best = mean
        bestVariant = variant
      }
    }
    const preregistration = simulatedRegistration({
      rule,
      horizon,
      slot: 1,
      challengerCount: 1,
      modelId: `sim.selected.${bestVariant}`,
      session: 0,
      searchSpace: { variant: grid },
    })
    const rounds = stylizedRounds({
      prng,
      kind: 'gaussian',
      horizon,
      sessions: lifetimeSessions(preregistration, horizon),
      instruments: 3,
      correlation: 0.6,
      spread: 0.05,
      originMs: ORIGIN_MS,
      minimumEffect: DELTA,
    })
    return result([
      {
        label: `best of ${variants}`,
        preregistration,
        promoted: replayRegistration(preregistration, withinBudget(preregistration, rounds))
          .promoted,
      },
    ])
  },
})

const CATALOG_MODELS = [
  { label: 'm1', scale: 0.8 },
  { label: 'm2', scale: 0.88 },
  { label: 'm3', scale: 0.95 },
  { label: 'm4', scale: 1.05 },
  { label: 'm5', scale: 1.12 },
  { label: 'm6', scale: 1.25 },
  { label: 'm7', scale: 1.4 },
]
const CRYPTO = [
  HORIZON_SPECS['7d'],
  HORIZON_SPECS['30d'],
  HORIZON_SPECS['90d'],
  HORIZON_SPECS['365d'],
]

export const SCENARIOS: readonly Scenario[] = [
  // Per-test size at a common α = 0.05: the superseded look test against the anytime-valid one.
  singleStylized(
    't05_7d_gaussian',
    '7d, Gaussian shocks, α = 0.05',
    'gaussian',
    HORIZON_SPECS['7d'],
    { testAlpha: 0.05 }
  ),
  singleStylized(
    't05_30d_gaussian',
    '30d, Gaussian shocks, α = 0.05',
    'gaussian',
    HORIZON_SPECS['30d'],
    { testAlpha: 0.05 }
  ),
  singleStylized(
    't05_21s_gaussian',
    '21 sessions (equity calendar), Gaussian, α = 0.05',
    'gaussian',
    HORIZON_SPECS['21s'],
    { testAlpha: 0.05 }
  ),
  singleStylized('t05_7d_t3', '7d, Student t3 shocks, α = 0.05', 't3', HORIZON_SPECS['7d'], {
    testAlpha: 0.05,
  }),
  singleStylized(
    't05_7d_garch',
    '7d, GARCH-clustered shocks, α = 0.05',
    'garch',
    HORIZON_SPECS['7d'],
    { testAlpha: 0.05 }
  ),
  singleStylized(
    't05_7d_left_skew',
    '7d, left-skewed shocks, α = 0.05',
    'left_skew',
    HORIZON_SPECS['7d'],
    { testAlpha: 0.05 }
  ),
  singleStylized(
    't05_7d_rare_loss',
    '7d, rare large loss ("steamroller"), α = 0.05',
    'rare_loss',
    HORIZON_SPECS['7d'],
    { testAlpha: 0.05 }
  ),
  singleStructural(
    't05_7d_narrow',
    '7d structural, model 15 % narrower than M0, α = 0.05',
    HORIZON_SPECS['7d'],
    { kind: 'scale', scale: 0.85 },
    { testAlpha: 0.05 }
  ),
  singleStructural(
    't05_30d_narrow',
    '30d structural, model 15 % narrower, α = 0.05',
    HORIZON_SPECS['30d'],
    { kind: 'scale', scale: 0.85 },
    { testAlpha: 0.05 }
  ),
  singleStructural(
    't05_21s_wide_equity',
    '21s structural, 8 instruments ρ = 0.8, model 20 % wider, α = 0.05',
    HORIZON_SPECS['21s'],
    { kind: 'scale', scale: 1.2 },
    { testAlpha: 0.05, market: { instruments: 8, correlation: 0.8 } }
  ),
  // Per-test size at a small level (what a family-wise budget hands out).
  singleStylized(
    't005_7d_gaussian',
    '7d, Gaussian shocks, α = 0.005',
    'gaussian',
    HORIZON_SPECS['7d'],
    { testAlpha: 0.005 }
  ),
  singleStylized(
    't005_7d_left_skew',
    '7d, left-skewed shocks, α = 0.005',
    'left_skew',
    HORIZON_SPECS['7d'],
    { testAlpha: 0.005 }
  ),
  singleStructural(
    't005_7d_narrow',
    '7d structural, model 15 % narrower, α = 0.005',
    HORIZON_SPECS['7d'],
    { kind: 'scale', scale: 0.85 },
    { testAlpha: 0.005 }
  ),
  // Production rules.
  singleStructural(
    'interior_7d',
    '7d structural, interior null (model 15 % narrower, E[d] < δ), production rules',
    HORIZON_SPECS['7d'],
    { kind: 'scale', scale: 0.85 },
    { mode: 'raw', challengerCount: 5 }
  ),
  familyStructural(
    'horizons_one_model',
    'One model registered at 7d, 30d, 90d, 365d on one market',
    [{ label: 'm', scale: 0.88 }],
    CRYPTO,
    5
  ),
  familyStructural(
    'catalog_families',
    'Seven models × four crypto horizons registered together (28)',
    CATALOG_MODELS,
    CRYPTO,
    7
  ),
  learningLoop(
    'learning_loop_20y',
    'Learning loop on one segment for 20 years, re-proposing after each REJECT',
    20,
    29,
    7
  ),
  amendmentScenario,
  selectionScenario(
    'selection_best_of_20',
    'Research selection: best of 20 variants on 2 years of history',
    20
  ),
  selectionScenario(
    'overfit_best_of_200',
    'Overfit challenger: best of 200 variants on 2 years of history',
    200
  ),
]

/** Power scenarios: the model is truly better (raw processes, no re-centring). */
export const POWER_SCENARIOS: readonly Scenario[] = [0.8, 0.65, 0.5].flatMap(bias =>
  (['7d', '30d'] as const).flatMap(label =>
    [1, 8, 28].map(slot =>
      singleStructural(
        `power_${label}_bias${bias}_slot${slot}`,
        `${label}: reference spread ×${bias}, oracle model; ledger slot ${slot} (legacy: α = 0.01)`,
        HORIZON_SPECS[label],
        { kind: 'oracle' },
        { mode: 'raw', referenceBias: bias, slot, challengerCount: 5, kind: 'power' }
      )
    )
  )
)

/** Mean score difference of a raw structural process (for power tables), by long simulation. */
export const meanStructuralDifference = (input: {
  readonly horizon: HorizonSpec
  readonly model: SpreadModel
  readonly referenceBias: number
  readonly seed: number
  readonly sessions: number
}): number => {
  const market: SimulatedMarket = simulateMarket(
    createPrng(input.seed),
    DEFAULT_MARKET,
    input.sessions
  )
  const rounds = structuralRounds({
    market,
    horizon: input.horizon,
    model: input.model,
    referenceBias: input.referenceBias,
    fromSession: 0,
    toSession: input.sessions,
    originMs: ORIGIN_MS,
    mode: 'raw',
    minimumEffect: DELTA,
  })
  return rounds.reduce((sum, round) => sum + round.scoreDifference, 0) / rounds.length
}
