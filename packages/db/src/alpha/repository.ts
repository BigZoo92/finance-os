import { and, desc, eq, sql } from 'drizzle-orm'
import type { LedgerDb } from '../ledger/repository'
import {
  counterfactualRun,
  experimentRegistration,
  experimentVerdict,
  regimeState,
  shadowDecision,
  shadowDecisionOutcome,
  type ExperimentVerdict,
} from '../schema/alpha'
import { forecast } from '../schema/research'

/**
 * Persistence of the alpha laboratory: pre-registrations and gate verdicts,
 * regime states, shadow decisions and outcomes, counterfactual runs, and the
 * latest market forecasts known at an instant (the decision cycle's input).
 */

const ts = (date: Date) => sql`${date.toISOString()}::timestamptz`

/** A stored return distribution's levels and quantiles, or null when either is missing or malformed. */
const quantilesOf = (levels: unknown, quantiles: unknown) =>
  Array.isArray(levels) &&
  Array.isArray(quantiles) &&
  levels.length >= 2 &&
  levels.length === quantiles.length &&
  [...levels, ...quantiles].every(value => typeof value === 'number' && Number.isFinite(value))
    ? { levels: levels as number[], quantiles: quantiles as number[] }
    : null

export const createAlphaRepository = (db: LedgerDb) => {
  /** Registers a sealed pre-registration; registering the same hash twice is a no-op. */
  const registerExperiment = async (input: {
    modelId: string
    modelVersion: string
    kind: 'forecast' | 'strategy'
    preregistration: Record<string, unknown>
    hash: string
    registeredAt: Date
  }) => {
    const rows = await db
      .insert(experimentRegistration)
      .values(input)
      .onConflictDoNothing({ target: experimentRegistration.hash })
      .returning({ id: experimentRegistration.id })
    return { created: rows.length > 0 }
  }

  const listRegistrations = async () =>
    db.select().from(experimentRegistration).orderBy(experimentRegistration.registeredAt)

  const recordVerdict = async (input: {
    registrationHash: string
    evaluatedAt: Date
    verdict: ExperimentVerdict
    checks: unknown[]
    evidence: Record<string, unknown>
    evidenceKind: 'prospective' | 'backtest'
  }) => {
    await db.insert(experimentVerdict).values(input)
  }

  const latestVerdicts = async () => {
    const rows = await db.execute(sql`
      select distinct on (registration_hash) registration_hash, evaluated_at, verdict, evidence_kind, checks
      from experiment_verdict
      order by registration_hash, evaluated_at desc, id desc
    `)
    return [...rows].map(row => ({
      registrationHash: row.registration_hash as string,
      evaluatedAt: new Date(row.evaluated_at as string),
      verdict: row.verdict as ExperimentVerdict,
      evidenceKind: row.evidence_kind as 'prospective' | 'backtest',
      checks: row.checks as unknown[],
    }))
  }

  /** Every evaluation ever run: the N of deflated statistics (failed ones included). */
  const trialCount = async () => {
    const rows = await db.execute(sql`
      select (select count(*) from experiment_verdict)::int as verdicts,
             (select count(*) from trial_registry)::int as trials
    `)
    const [row] = [...rows]
    return { verdicts: Number(row?.verdicts ?? 0), trials: Number(row?.trials ?? 0) }
  }

  const recordRegimeState = async (input: {
    asOf: string
    knowledgeCutoff: Date
    modelVersion: string
    mostLikely: string
    outOfDistribution: boolean
    state: Record<string, unknown>
  }) => {
    await db
      .insert(regimeState)
      .values({ ...input, outOfDistribution: input.outOfDistribution ? 1 : 0 })
      .onConflictDoNothing()
  }

  const latestRegimeState = async (knownAt: Date) => {
    const [row] = await db
      .select()
      .from(regimeState)
      .where(
        sql`${regimeState.knowledgeCutoff} <= ${ts(knownAt)} and ${regimeState.recordedAt} <= ${ts(knownAt)}`
      )
      .orderBy(desc(regimeState.knowledgeCutoff))
      .limit(1)
    return row ?? null
  }

  const recordShadowDecisions = async (
    inputs: ReadonlyArray<typeof shadowDecision.$inferInsert>
  ) => {
    if (inputs.length === 0) return { created: 0 }
    const rows = await db
      .insert(shadowDecision)
      .values([...inputs])
      .onConflictDoNothing({ target: shadowDecision.id })
      .returning({ id: shadowDecision.id })
    return { created: rows.length }
  }

  /** Shadow decisions old enough to be scored at `horizon`, not scored yet. */
  const shadowDecisionsDue = async (input: {
    horizon: string
    decidedBefore: Date
    limit: number
  }) => {
    const rows = await db.execute(sql`
      select s.* from shadow_decision s
      left join shadow_decision_outcome o on o.shadow_decision_id = s.id and o.horizon = ${input.horizon}
      where o.id is null and s.decided_at <= ${ts(input.decidedBefore)}
      order by s.decided_at, s.id
      limit ${input.limit}
    `)
    return [...rows]
  }

  const recordShadowOutcome = async (input: typeof shadowDecisionOutcome.$inferInsert) => {
    await db.insert(shadowDecisionOutcome).values(input).onConflictDoNothing()
  }

  const shadowSummary = async () => {
    const rows = await db.execute(sql`
      select s.kind, s.origin, count(*)::int as decisions, count(o.id)::int as scored
      from shadow_decision s left join shadow_decision_outcome o on o.shadow_decision_id = s.id
      group by s.kind, s.origin order by s.kind, s.origin
    `)
    return [...rows].map(row => ({
      kind: row.kind as string,
      origin: row.origin as string,
      decisions: Number(row.decisions),
      scored: Number(row.scored),
    }))
  }

  /** Scored shadow decisions at one horizon, oldest first (feeds the shadow scoreboard). */
  const shadowOutcomes = async (input: { horizon: string }) => {
    const rows = await db.execute(sql`
      select o.shadow_decision_id, o.evaluated_at, s.kind, s.origin,
             o.outcome->>'verdict' as verdict,
             (o.outcome->>'realisedDifferenceEur')::float8 as realised_difference_eur,
             (o.outcome->>'exAnteMarginEur')::float8 as ex_ante_margin_eur
      from shadow_decision_outcome o join shadow_decision s on s.id = o.shadow_decision_id
      where o.horizon = ${input.horizon}
      order by s.decided_at, s.id
    `)
    return [...rows].map(row => ({
      shadowDecisionId: row.shadow_decision_id as string,
      evaluatedAt: new Date(row.evaluated_at as string),
      kind: row.kind as string,
      origin: row.origin as string,
      verdict: row.verdict as 'selection_confirmed' | 'shadow_better' | 'tie',
      realisedDifferenceEur: Number(row.realised_difference_eur),
      exAnteMarginEur: row.ex_ante_margin_eur === null ? null : Number(row.ex_ante_margin_eur),
    }))
  }

  const recordCounterfactualRun = async (input: typeof counterfactualRun.$inferInsert) => {
    await db
      .insert(counterfactualRun)
      .values(input)
      .onConflictDoNothing({ target: counterfactualRun.id })
  }

  const latestCounterfactualRuns = async () => {
    const rows = await db.execute(sql`
      select distinct on (arm) * from counterfactual_run order by arm, computed_at desc
    `)
    return [...rows]
  }

  /**
   * Latest issued market forecast per (instrument, horizon, model) known at
   * `knownAt`: what the decision cycle reads, so each episode can cite the
   * exact forecast ids it used.
   */
  const latestMarketForecasts = async (input: {
    instrumentIds: readonly string[]
    knownAt: Date
  }) => {
    if (input.instrumentIds.length === 0) return []
    return db.execute(sql`
      select distinct on (f.target->>'instrumentId', f.horizon_days, f.model_id) f.*
      from forecast f
      where f.family = 'market_returns'
        and f.status = 'issued'
        and f.issued_at <= ${ts(input.knownAt)}
        and f.recorded_at <= ${ts(input.knownAt)}
        and f.target->>'instrumentId' in ${[...input.instrumentIds]}
      order by f.target->>'instrumentId', f.horizon_days, f.model_id, f.issued_at desc
    `)
  }

  /**
   * Resolved forecasts of a model paired with the reference's on the same
   * target (instrument, horizon, origin session): the rounds of its gate.
   */
  const resolvedMarketPairs = async (input: {
    modelId: string
    referenceModelId: string
    horizon: string
  }) => {
    const rows = await db.execute(sql`
      select m.issued_at, greatest(rm.resolved_at, rr.resolved_at) as resolved_at,
             m.target->>'instrumentId' as instrument_id,
             (rm.scores->>'crps')::float8 as crps_model, (rr.scores->>'crps')::float8 as crps_reference,
             (r.distribution->>'stdev')::float8 as reference_stdev,
             (m.distribution->>'probPositive')::float8 as probability_model,
             (r.distribution->>'probPositive')::float8 as probability_reference,
             (rr.outcome->>'value')::float8 > 0 as positive,
             m.distribution->'levels' as model_levels, m.distribution->'quantiles' as model_quantiles,
             r.distribution->'levels' as reference_levels, r.distribution->'quantiles' as reference_quantiles
      from forecast m
      join forecast_resolution rm on rm.forecast_id = m.id
      join forecast r on r.family = 'market_returns' and r.model_id = ${input.referenceModelId}
        and r.target->>'instrumentId' = m.target->>'instrumentId'
        and r.target->>'horizon' = m.target->>'horizon'
        and r.target->>'originSession' = m.target->>'originSession'
      join forecast_resolution rr on rr.forecast_id = r.id
      where m.family = 'market_returns' and m.model_id = ${input.modelId} and m.target->>'horizon' = ${input.horizon}
      order by m.issued_at, instrument_id
    `)
    return [...rows].map(row => ({
      issuedAt: new Date(row.issued_at as string).toISOString(),
      resolvedAt: new Date(row.resolved_at as string).toISOString(),
      instrumentId: row.instrument_id as string,
      crpsModel: Number(row.crps_model),
      crpsReference: Number(row.crps_reference),
      referenceStdev: Number(row.reference_stdev),
      probabilityModel: Number(row.probability_model),
      probabilityReference: Number(row.probability_reference),
      positive: Boolean(row.positive),
      // Both forecasts as issued: the gate's predictable loss bound of the pair.
      modelDistribution: quantilesOf(row.model_levels, row.model_quantiles),
      referenceDistribution: quantilesOf(row.reference_levels, row.reference_quantiles),
    }))
  }

  const toNumber = (value: unknown) =>
    value === null || value === undefined ? null : Number(value)

  /** Issued and abstained market forecasts per model, version and horizon (canaries excluded). */
  const marketForecastCounts = async () => {
    const rows = await db.execute(sql`
      select model_id, model_version, target->>'horizon' as horizon, status,
             count(*)::int as count, min(issued_at) as first_issued_at
      from forecast
      where family = 'market_returns' and not is_canary
      group by model_id, model_version, target->>'horizon', status
      order by model_id, model_version, horizon, status
    `)
    return [...rows].map(row => ({
      modelId: row.model_id as string,
      modelVersion: row.model_version as string,
      horizon: (row.horizon as string | null) ?? 'unknown',
      status: row.status as 'issued' | 'abstained',
      count: Number(row.count),
      firstIssuedAt: new Date(row.first_issued_at as string),
    }))
  }

  /**
   * Market forecasts resolved since `since`, with their scores and the inputs of calibration
   * (stated P(r > 0), realised return, outcome window), oldest issue first.
   */
  const resolvedMarketScores = async (input: { since: Date }) => {
    const rows = await db.execute(sql`
      select f.model_id, f.model_version, f.target->>'horizon' as horizon,
             f.issued_at, f.resolves_at,
             (r.scores->>'crps')::float8 as crps,
             (r.scores->>'brierPositive')::float8 as brier_positive,
             (r.scores->>'pit')::float8 as pit,
             (r.scores->>'inside90')::float8 as inside90,
             (f.distribution->>'probPositive')::float8 as prob_positive,
             (r.outcome->>'value')::float8 as outcome
      from forecast f
      join forecast_resolution r on r.forecast_id = f.id
      where f.family = 'market_returns' and not f.is_canary
        and r.resolved_at >= ${ts(input.since)}
      order by f.issued_at, f.id
    `)
    return [...rows].map(row => ({
      modelId: row.model_id as string,
      modelVersion: row.model_version as string,
      horizon: (row.horizon as string | null) ?? 'unknown',
      issuedAt: new Date(row.issued_at as string),
      resolvesAt: new Date(row.resolves_at as string),
      crps: toNumber(row.crps),
      brierPositive: toNumber(row.brier_positive),
      pit: toNumber(row.pit),
      inside90: toNumber(row.inside90),
      probPositive: toNumber(row.prob_positive),
      outcome: toNumber(row.outcome),
    }))
  }

  /** Research ledger counts: trials by kind, gate evaluations by registration and verdict. */
  const researchCounts = async () => {
    const [trials, verdicts] = await Promise.all([
      db.execute(sql`
        select kind, count(*)::int as count from trial_registry group by kind order by kind
      `),
      db.execute(sql`
        select registration_hash, verdict, count(*)::int as count
        from experiment_verdict group by registration_hash, verdict
        order by registration_hash, verdict
      `),
    ])
    return {
      trialsByKind: [...trials].map(row => ({
        kind: row.kind as string,
        count: Number(row.count),
      })),
      verdicts: [...verdicts].map(row => ({
        registrationHash: row.registration_hash as string,
        verdict: row.verdict as ExperimentVerdict,
        count: Number(row.count),
      })),
    }
  }

  /** Resolved forecasts of one model with the asset class of their instrument (the learning loop's input). */
  const resolvedForecastsOfModel = async (input: { modelId: string }) => {
    const rows = await db.execute(sql`
      select f.target->>'instrumentId' as instrument_id, p.asset_class, f.target->>'horizon' as horizon,
             f.issued_at, r.resolved_at, f.distribution, (r.outcome->>'value')::float8 as realised_return,
             (r.scores->>'pit')::float8 as pit
      from forecast f
      join forecast_resolution r on r.forecast_id = f.id
      join market_instrument_profile p on p.instrument_id = f.target->>'instrumentId'
      where f.family = 'market_returns' and f.model_id = ${input.modelId} and f.status = 'issued'
      order by f.issued_at, instrument_id
    `)
    return [...rows].map(row => {
      const distribution = row.distribution as { levels: number[]; quantiles: number[] }
      return {
        instrumentId: row.instrument_id as string,
        assetClass: row.asset_class as string,
        horizon: row.horizon as string,
        issuedAt: new Date(row.issued_at as string).toISOString(),
        resolvedAt: new Date(row.resolved_at as string).toISOString(),
        distribution: { levels: distribution.levels, quantiles: distribution.quantiles },
        realisedReturn: Number(row.realised_return),
        pit: Number(row.pit),
      }
    })
  }

  const forecastsOfModel = async (input: { modelId: string; since: Date }) =>
    db
      .select()
      .from(forecast)
      .where(
        and(eq(forecast.modelId, input.modelId), sql`${forecast.issuedAt} >= ${ts(input.since)}`)
      )

  return {
    registerExperiment,
    listRegistrations,
    recordVerdict,
    latestVerdicts,
    trialCount,
    recordRegimeState,
    latestRegimeState,
    recordShadowDecisions,
    shadowDecisionsDue,
    recordShadowOutcome,
    shadowSummary,
    shadowOutcomes,
    recordCounterfactualRun,
    latestCounterfactualRuns,
    latestMarketForecasts,
    resolvedMarketPairs,
    resolvedForecastsOfModel,
    forecastsOfModel,
    marketForecastCounts,
    resolvedMarketScores,
    researchCounts,
  }
}

export type AlphaRepository = ReturnType<typeof createAlphaRepository>
