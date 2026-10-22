import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { PROPAGATION_PREDICATES } from '../graph-projection/paths'
import { canonicalJson, sha256Hex } from '../ledger/canonical'
import type { LedgerDb } from '../ledger/repository'
import {
  execApproval,
  execIntent,
  execIntentEvent,
  execKillSwitchEvent,
  execSimFill,
  type IntentState,
} from '../schema/execution'
import {
  graphAssertion,
  graphEpisode,
  graphSnapshot,
  type EpistemicStatus,
  type GraphAssertionMethod,
  type GraphPartition,
} from '../schema/graph'
import {
  forecast,
  forecastResolution,
  labHypothesis,
  labOpportunity,
  labThesis,
  modelRegistry,
  modelStatusEvent,
  trialRegistry,
  type ForecastDistribution,
  type ForecastFamily,
  type ForecastResolutionRule,
  type LabOrigin,
  type ModelStatus,
  type ThesisStatus,
} from '../schema/research'

const ts = (date: Date) => sql`${date.toISOString()}::timestamptz`

// ---------------------------------------------------------------------------
// Forecast registry, models and trials
// ---------------------------------------------------------------------------

export type ForecastInput = {
  id: string
  family: ForecastFamily
  target: Record<string, unknown>
  horizonDays: number
  issuedAt: Date
  knowledgeWatermark: Date
  resolvesAt: Date
  distribution: ForecastDistribution
  baselineForecastId?: string | null
  modelId: string
  modelVersion: string
  resolutionRule: ForecastResolutionRule
  status: 'issued' | 'abstained'
  abstentionCode?: string | null
  isCanary?: boolean
}

export const forecastHash = (input: ForecastInput) =>
  sha256Hex(
    canonicalJson({
      ...input,
      issuedAt: input.issuedAt.toISOString(),
      knowledgeWatermark: input.knowledgeWatermark.toISOString(),
      resolvesAt: input.resolvesAt.toISOString(),
      baselineForecastId: input.baselineForecastId ?? null,
      abstentionCode: input.abstentionCode ?? null,
      isCanary: input.isCanary ?? false,
    })
  )

export const createResearchRepository = (db: LedgerDb) => {
  /** Registers a forecast before its outcome exists; refuses issuing after the resolution date. */
  const issueForecast = async (input: ForecastInput) => {
    if (input.issuedAt.getTime() >= input.resolvesAt.getTime()) {
      throw new Error('a forecast must be issued before it resolves')
    }
    if (input.knowledgeWatermark.getTime() > input.issuedAt.getTime()) {
      throw new Error('the knowledge watermark cannot be later than the issue time')
    }
    const hash = forecastHash(input)
    const inserted = await db
      .insert(forecast)
      .values({
        id: input.id,
        family: input.family,
        target: input.target,
        horizonDays: input.horizonDays,
        issuedAt: input.issuedAt,
        knowledgeWatermark: input.knowledgeWatermark,
        resolvesAt: input.resolvesAt,
        distribution: input.distribution,
        baselineForecastId: input.baselineForecastId ?? null,
        modelId: input.modelId,
        modelVersion: input.modelVersion,
        resolutionRule: input.resolutionRule,
        status: input.status,
        abstentionCode: input.abstentionCode ?? null,
        isCanary: input.isCanary ?? false,
        hash,
      })
      .onConflictDoNothing({ target: forecast.id })
      .returning({ id: forecast.id })
    return { id: input.id, hash, created: inserted.length > 0 }
  }

  const dueForResolution = async (input: { now: Date; limit: number; family?: ForecastFamily }) => {
    const familyFilter = input.family ? sql`and f.family = ${input.family}` : sql``
    const rows = await db.execute<{ id: string }>(sql`
      select f.id from forecast f
      left join forecast_resolution r on r.forecast_id = f.id
      where r.id is null and f.resolves_at <= ${ts(input.now)} ${familyFilter}
      order by f.resolves_at, f.id
      limit ${input.limit}
    `)
    const ids = [...rows].map(row => row.id)
    if (ids.length === 0) return []
    return db
      .select()
      .from(forecast)
      .where(
        sql`${forecast.id} in (${sql.join(
          ids.map(id => sql`${id}`),
          sql`, `
        )})`
      )
  }

  const recordResolution = async (input: {
    forecastId: string
    resolvedAt: Date
    outcome: { value: number } | { occurred: boolean }
    scores: Record<string, number>
    resolverVersion: string
  }) => {
    const inserted = await db
      .insert(forecastResolution)
      .values(input)
      .onConflictDoNothing({ target: forecastResolution.forecastId })
      .returning({ id: forecastResolution.id })
    return { created: inserted.length > 0 }
  }

  /** Resolved forecasts with their scores, oldest first, for sequential evaluation. */
  const resolvedForecasts = async (input: {
    family: ForecastFamily
    modelId?: string
    since?: Date
  }) => {
    const rows = await db
      .select({
        id: forecast.id,
        modelId: forecast.modelId,
        modelVersion: forecast.modelVersion,
        issuedAt: forecast.issuedAt,
        target: forecast.target,
        baselineForecastId: forecast.baselineForecastId,
        isCanary: forecast.isCanary,
        status: forecast.status,
        resolvedAt: forecastResolution.resolvedAt,
        outcome: forecastResolution.outcome,
        scores: forecastResolution.scores,
      })
      .from(forecast)
      .innerJoin(forecastResolution, eq(forecastResolution.forecastId, forecast.id))
      .where(
        and(
          eq(forecast.family, input.family),
          input.modelId ? eq(forecast.modelId, input.modelId) : undefined,
          input.since ? sql`${forecast.issuedAt} >= ${ts(input.since)}` : undefined
        )
      )
      .orderBy(forecastResolution.resolvedAt, forecast.id)
    return rows
  }

  /** Every forecast of a family (issued or abstained), oldest first. */
  const listForecasts = async (input: { family: ForecastFamily }) =>
    db
      .select({
        id: forecast.id,
        modelId: forecast.modelId,
        modelVersion: forecast.modelVersion,
        status: forecast.status,
        target: forecast.target,
        distribution: forecast.distribution,
        baselineForecastId: forecast.baselineForecastId,
        issuedAt: forecast.issuedAt,
        resolvesAt: forecast.resolvesAt,
        isCanary: forecast.isCanary,
      })
      .from(forecast)
      .where(eq(forecast.family, input.family))
      .orderBy(forecast.issuedAt, forecast.id)

  const registerModel = async (
    input: typeof modelRegistry.$inferInsert & { initialStatus: ModelStatus }
  ) => {
    const { initialStatus, ...model } = input
    const inserted = await db
      .insert(modelRegistry)
      .values(model)
      .onConflictDoNothing()
      .returning({ id: modelRegistry.id })
    if (inserted.length > 0) {
      await db.insert(modelStatusEvent).values({
        modelId: model.modelId,
        version: model.version,
        fromStatus: null,
        toStatus: initialStatus,
        evidence: { preRegistration: model.preRegistration },
        reason: 'registered',
        decidedAt: model.registeredAt,
      })
    }
    return { created: inserted.length > 0 }
  }

  const modelStatus = async (input: { modelId: string; version: string }) => {
    const [latest] = await db
      .select({ status: modelStatusEvent.toStatus, decidedAt: modelStatusEvent.decidedAt })
      .from(modelStatusEvent)
      .where(
        and(
          eq(modelStatusEvent.modelId, input.modelId),
          eq(modelStatusEvent.version, input.version)
        )
      )
      .orderBy(desc(modelStatusEvent.decidedAt), desc(modelStatusEvent.id))
      .limit(1)
    return latest ?? null
  }

  const recordModelStatus = async (input: {
    modelId: string
    version: string
    toStatus: ModelStatus
    evidence: Record<string, unknown>
    reason: string
    decidedAt: Date
  }) => {
    const current = await modelStatus(input)
    await db.insert(modelStatusEvent).values({
      modelId: input.modelId,
      version: input.version,
      fromStatus: current?.status ?? null,
      toStatus: input.toStatus,
      evidence: input.evidence,
      reason: input.reason,
      decidedAt: input.decidedAt,
    })
  }

  /** Models with their current status, latest event first. */
  const listModels = async () => {
    const models = await db
      .select()
      .from(modelRegistry)
      .orderBy(modelRegistry.modelId, modelRegistry.version)
    const events = await db
      .select()
      .from(modelStatusEvent)
      .orderBy(modelStatusEvent.decidedAt, modelStatusEvent.id)
    return models.map(model => {
      const history = events.filter(
        event => event.modelId === model.modelId && event.version === model.version
      )
      return { ...model, status: history.at(-1)?.toStatus ?? null, history }
    })
  }

  const recordTrial = async (input: typeof trialRegistry.$inferInsert) => {
    const [row] = await db.insert(trialRegistry).values(input).returning({ id: trialRegistry.id })
    return row?.id ?? null
  }

  /** N of the deflated Sharpe ratio: every recorded trial for the model family. */
  const countTrials = async (modelIdPrefix: string) => {
    const rows = await db.execute<{ count: number }>(sql`
      select count(*)::int as count from trial_registry where model_id like ${`${modelIdPrefix}%`}
    `)
    return [...rows][0]?.count ?? 0
  }

  // -------------------------------------------------------------------------
  // Shadow lab
  // -------------------------------------------------------------------------

  const nextVersion = async (
    table: 'lab_hypothesis' | 'lab_thesis',
    idColumn: string,
    id: string
  ) => {
    const rows = await db.execute<{ version: number | null }>(sql`
      select max(version) as version from ${sql.raw(table)} where ${sql.raw(idColumn)} = ${id}
    `)
    return ([...rows][0]?.version ?? 0) + 1
  }

  const recordHypothesis = async (input: {
    hypothesisId: string
    title: string
    statement: string
    falsification: string
    horizonDays: number
    origin: LabOrigin
    status: 'open' | 'testing' | 'supported' | 'refuted' | 'abandoned'
    evidence: Record<string, unknown>
  }) => {
    const version = await nextVersion('lab_hypothesis', 'hypothesis_id', input.hypothesisId)
    await db.insert(labHypothesis).values({ ...input, version })
    return version
  }

  const recordThesis = async (input: {
    thesisId: string
    book: 'core' | 'satellite' | 'research'
    subject: Record<string, unknown>
    claim: string
    assumptions: string[]
    invalidation: Array<Record<string, unknown>>
    catalysts: Array<{ date: string; label: string }>
    evidenceFor: unknown[]
    evidenceAgainst: unknown[]
    status: ThesisStatus
    reviewBy: string
    origin: LabOrigin
  }) => {
    const version = await nextVersion('lab_thesis', 'thesis_id', input.thesisId)
    await db.insert(labThesis).values({ ...input, version })
    return version
  }

  /** Latest version of every thesis recorded by `knownAt`. */
  const thesesAsOf = async (input: { knownAt: Date; book?: 'core' | 'satellite' | 'research' }) => {
    const bookFilter = input.book ? sql`and t.book = ${input.book}` : sql``
    const rows = await db.execute<{ id: number }>(sql`
      select distinct on (t.thesis_id) t.id
      from lab_thesis t
      where t.recorded_at <= ${ts(input.knownAt)} ${bookFilter}
      order by t.thesis_id, t.version desc
    `)
    const ids = [...rows].map(row => row.id)
    if (ids.length === 0) return []
    return db
      .select()
      .from(labThesis)
      .where(
        sql`${labThesis.id} in (${sql.join(
          ids.map(id => sql`${id}`),
          sql`, `
        )})`
      )
      .orderBy(labThesis.thesisId)
  }

  const listHypotheses = async () => {
    const rows = await db.execute<{ id: number }>(sql`
      select distinct on (h.hypothesis_id) h.id
      from lab_hypothesis h
      order by h.hypothesis_id, h.version desc
    `)
    const ids = [...rows].map(row => row.id)
    if (ids.length === 0) return []
    return db
      .select()
      .from(labHypothesis)
      .where(
        sql`${labHypothesis.id} in (${sql.join(
          ids.map(id => sql`${id}`),
          sql`, `
        )})`
      )
  }

  const recordOpportunity = async (input: typeof labOpportunity.$inferInsert) => {
    const inserted = await db
      .insert(labOpportunity)
      .values(input)
      .onConflictDoNothing({ target: labOpportunity.id })
      .returning({ id: labOpportunity.id })
    return { created: inserted.length > 0 }
  }

  const listOpportunities = async (input: { since: Date; limit: number }) =>
    db
      .select()
      .from(labOpportunity)
      .where(sql`${labOpportunity.detectedAt} >= ${ts(input.since)}`)
      .orderBy(desc(labOpportunity.detectedAt))
      .limit(input.limit)

  return {
    issueForecast,
    listForecasts,
    dueForResolution,
    recordResolution,
    resolvedForecasts,
    registerModel,
    modelStatus,
    recordModelStatus,
    listModels,
    recordTrial,
    countTrials,
    recordHypothesis,
    recordThesis,
    thesesAsOf,
    listHypotheses,
    recordOpportunity,
    listOpportunities,
  }
}

export type ResearchRepository = ReturnType<typeof createResearchRepository>

// ---------------------------------------------------------------------------
// Graph assertion journal
// ---------------------------------------------------------------------------

export type GraphAssertionInput = {
  subjectType: string
  subjectId: string
  predicate: string
  objectType: string
  objectId?: string | null
  objectValue?: unknown
  properties?: Record<string, unknown> | null
  validFrom?: string | null
  validTo?: string | null
  status: EpistemicStatus
  partition: GraphPartition
  episodeId: string
  method: GraphAssertionMethod
  confidence?: number | null
  reviewBy?: string | null
  /** When the statement became public; defaults to the episode's. */
  availableAt?: Date | null
  extractorVersion?: string | null
  /** How `confidence` was obtained; `promotion:<rule>` for a promoted claim. */
  confidenceMethod?: string | null
  evidenceId?: string | null
}

/**
 * Stable identity of a statement: the same triple across versions. A claim
 * extracted by a model is also identified by the episode it was read in: two
 * sources stating the same triple are two claims that corroborate each other,
 * not one statement restated (a promotion or retraction stays a version of the
 * claim, same episode).
 */
export const assertionKeyOf = (
  input: Pick<
    GraphAssertionInput,
    | 'subjectType'
    | 'subjectId'
    | 'predicate'
    | 'objectType'
    | 'objectId'
    | 'objectValue'
    | 'validFrom'
  > &
    Partial<Pick<GraphAssertionInput, 'method' | 'episodeId'>>
) =>
  sha256Hex(
    canonicalJson({
      subject: [input.subjectType, input.subjectId],
      predicate: input.predicate,
      object: [
        input.objectType,
        input.objectId ?? null,
        input.objectId ? null : (input.objectValue ?? null),
      ],
      validFrom: input.validFrom ?? null,
      // Only extracted claims carry their episode: every other key is unchanged.
      ...(input.method === 'llm_extraction' ? { claimEpisode: input.episodeId ?? null } : {}),
    })
  )

const assertionMaterial = (input: GraphAssertionInput) =>
  canonicalJson({
    properties: input.properties ?? null,
    objectValue: input.objectValue ?? null,
    validTo: input.validTo ?? null,
    status: input.status,
    partition: input.partition,
    method: input.method,
    confidence: input.confidence ?? null,
    reviewBy: input.reviewBy ?? null,
    // Provenance enters the material only when set, so legacy restatements stay no-ops.
    availableAt: input.availableAt?.toISOString() ?? undefined,
    extractorVersion: input.extractorVersion ?? undefined,
    confidenceMethod: input.confidenceMethod ?? undefined,
    evidenceId: input.evidenceId ?? undefined,
  })

export const createGraphJournalRepository = (db: LedgerDb) => {
  const recordEpisode = async (input: typeof graphEpisode.$inferInsert) => {
    const inserted = await db
      .insert(graphEpisode)
      .values(input)
      .onConflictDoNothing({ target: graphEpisode.id })
      .returning({ id: graphEpisode.id })
    return { created: inserted.length > 0 }
  }

  /**
   * Appends a statement; an identical restatement is a no-op, a changed
   * status or validity becomes the next version (promotion, retraction).
   */
  const assert = async (input: GraphAssertionInput) => {
    const key = assertionKeyOf(input)
    const [latest] = await db
      .select()
      .from(graphAssertion)
      .where(eq(graphAssertion.assertionKey, key))
      .orderBy(desc(graphAssertion.version))
      .limit(1)
    if (
      latest &&
      assertionMaterial({
        ...input,
        properties: latest.properties,
        objectValue: latest.objectValue,
        validTo: latest.validTo,
        status: latest.status,
        partition: latest.partition,
        method: latest.method,
        confidence: latest.confidence === null ? null : Number(latest.confidence),
        reviewBy: latest.reviewBy,
        availableAt: latest.availableAt,
        extractorVersion: latest.extractorVersion,
        confidenceMethod: latest.confidenceMethod,
        evidenceId: latest.evidenceId,
      }) === assertionMaterial(input)
    ) {
      return { key, version: latest.version, created: false }
    }
    const version = (latest?.version ?? 0) + 1
    await db.insert(graphAssertion).values({
      assertionKey: key,
      version,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      predicate: input.predicate,
      objectType: input.objectType,
      objectId: input.objectId ?? null,
      objectValue: input.objectValue ?? null,
      properties: input.properties ?? null,
      validFrom: input.validFrom ?? null,
      validTo: input.validTo ?? null,
      status: input.status,
      partition: input.partition,
      episodeId: input.episodeId,
      method: input.method,
      confidence:
        input.confidence === null || input.confidence === undefined
          ? null
          : String(input.confidence),
      reviewBy: input.reviewBy ?? null,
      availableAt: input.availableAt ?? null,
      extractorVersion: input.extractorVersion ?? null,
      confidenceMethod: input.confidenceMethod ?? null,
      evidenceId: input.evidenceId ?? null,
      supersedesId: latest?.id ?? null,
    })
    return { key, version, created: true }
  }

  /** Latest version of every statement recorded by `knownAt` (the projector's input). */
  const assertionsAsOf = async (input: { knownAt: Date; partition?: GraphPartition }) => {
    const partitionFilter = input.partition ? sql`and a.partition = ${input.partition}` : sql``
    const rows = await db.execute<{ id: number }>(sql`
      select distinct on (a.assertion_key) a.id
      from graph_assertion a
      where a.recorded_at <= ${ts(input.knownAt)} ${partitionFilter}
      order by a.assertion_key, a.version desc
    `)
    const ids = [...rows].map(row => row.id)
    if (ids.length === 0) return []
    const chunks: number[][] = []
    for (let index = 0; index < ids.length; index += 5_000)
      chunks.push(ids.slice(index, index + 5_000))
    const results = []
    for (const chunk of chunks) {
      results.push(
        ...(await db
          .select()
          .from(graphAssertion)
          .where(
            sql`${graphAssertion.id} in (${sql.join(
              chunk.map(id => sql`${id}`),
              sql`, `
            )})`
          ))
      )
    }
    return results.sort((left, right) => left.id - right.id)
  }

  /**
   * What an event can propagate along, as recorded by `recordedUpTo`: every version of the
   * exposure statements (EXPOSED_TO, TRACKS, HOLDS, TRANSITS, DEPENDS_ON) and of the AFFECTS
   * statements whose event became public since `eventsSince`, each with the public time of its
   * source episode (for statements that carry none of their own). Versions of both `world` and
   * `research` are returned: a promoted statement later superseded under the same key (re-read
   * into research, retracted) must be closed by its successor. Readers keep `world` only
   * (`edgesAsKnownAt` drops research versions).
   */
  const propagationStatements = async (input: { recordedUpTo: Date; eventsSince: Date }) =>
    db
      .select({ assertion: graphAssertion, episodeAvailableAt: graphEpisode.availableAt })
      .from(graphAssertion)
      .leftJoin(graphEpisode, eq(graphEpisode.id, graphAssertion.episodeId))
      .where(
        and(
          inArray(graphAssertion.partition, ['world', 'research']),
          sql`${graphAssertion.recordedAt} <= ${ts(input.recordedUpTo)}`,
          sql`(${inArray(graphAssertion.predicate, [...PROPAGATION_PREDICATES])} or (${graphAssertion.predicate} = 'AFFECTS' and coalesce(${graphAssertion.availableAt}, ${graphEpisode.availableAt}, ${graphAssertion.recordedAt}) >= ${ts(input.eventsSince)}))`
        )
      )
      .orderBy(graphAssertion.id)

  /** The latest version of a statement, if any (the same key `assert` would write). */
  const latestVersionOf = async (input: GraphAssertionInput) => {
    const [latest] = await db
      .select()
      .from(graphAssertion)
      .where(eq(graphAssertion.assertionKey, assertionKeyOf(input)))
      .orderBy(desc(graphAssertion.version))
      .limit(1)
    return latest ?? null
  }

  /** Engine-neutral changelog: every assertion version after `afterId`, in order. */
  const changelogSince = async (input: { afterId: number; limit: number }) =>
    db
      .select()
      .from(graphAssertion)
      .where(sql`${graphAssertion.id} > ${input.afterId}`)
      .orderBy(graphAssertion.id)
      .limit(input.limit)

  /** Id of the latest journal version (0 when empty): how far a projection has to go. */
  const headAssertionId = async () => {
    const [row] = await db
      .select({ id: sql<number | null>`max(${graphAssertion.id})` })
      .from(graphAssertion)
    return Number(row?.id ?? 0)
  }

  /** Source episodes of statements (provenance), by id. */
  const episodesByIds = async (ids: readonly string[]) =>
    ids.length === 0
      ? []
      : db
          .select()
          .from(graphEpisode)
          .where(inArray(graphEpisode.id, [...new Set(ids)]))

  const recordSnapshot = async (input: typeof graphSnapshot.$inferInsert) => {
    await db.insert(graphSnapshot).values(input)
  }

  const latestReadySnapshot = async () => {
    const [row] = await db
      .select()
      .from(graphSnapshot)
      .where(eq(graphSnapshot.status, 'ready'))
      .orderBy(desc(graphSnapshot.builtAt))
      .limit(1)
    return row ?? null
  }

  return {
    recordEpisode,
    assert,
    assertionsAsOf,
    changelogSince,
    latestVersionOf,
    propagationStatements,
    headAssertionId,
    episodesByIds,
    recordSnapshot,
    latestReadySnapshot,
  }
}

export type GraphJournalRepository = ReturnType<typeof createGraphJournalRepository>

// ---------------------------------------------------------------------------
// Simulation-only execution records
// ---------------------------------------------------------------------------

export const createExecutionRepository = (db: LedgerDb) => {
  const createIntent = async (
    input: Omit<typeof execIntent.$inferInsert, 'environment' | 'state'>
  ) =>
    db.transaction(async tx => {
      const inserted = await tx
        .insert(execIntent)
        .values({ ...input, environment: 'simulation', state: 'PROPOSED' })
        .onConflictDoNothing({ target: execIntent.canonicalHash })
        .returning({ id: execIntent.id })
      if (inserted.length === 0) return { created: false }
      await tx.insert(execIntentEvent).values({
        intentId: input.id,
        fromState: null,
        toState: 'PROPOSED',
        detail: {},
      })
      return { created: true }
    })

  /** Optimistic transition: applies only if the intent is still in `from`. */
  const transitionIntent = async (input: {
    id: string
    from: IntentState
    to: IntentState
    detail: Record<string, unknown>
  }) =>
    db.transaction(async tx => {
      const updated = await tx
        .update(execIntent)
        .set({ state: input.to, updatedAt: new Date() })
        .where(and(eq(execIntent.id, input.id), eq(execIntent.state, input.from)))
        .returning({ id: execIntent.id })
      if (updated.length === 0) return false
      await tx.insert(execIntentEvent).values({
        intentId: input.id,
        fromState: input.from,
        toState: input.to,
        detail: input.detail,
      })
      return true
    })

  const getIntent = async (id: string) => {
    const [intent] = await db.select().from(execIntent).where(eq(execIntent.id, id))
    if (!intent) return null
    const events = await db
      .select()
      .from(execIntentEvent)
      .where(eq(execIntentEvent.intentId, id))
      .orderBy(execIntentEvent.id)
    const fills = await db
      .select()
      .from(execSimFill)
      .where(eq(execSimFill.intentId, id))
      .orderBy(execSimFill.id)
    const [approval] = await db.select().from(execApproval).where(eq(execApproval.intentId, id))
    return { intent, events, fills, approval: approval ?? null }
  }

  const listIntents = async (input: { limit: number }) =>
    db.select().from(execIntent).orderBy(desc(execIntent.createdAt)).limit(input.limit)

  const recordApproval = async (input: typeof execApproval.$inferInsert) => {
    const inserted = await db
      .insert(execApproval)
      .values(input)
      .onConflictDoNothing({ target: execApproval.intentId })
      .returning({ id: execApproval.id })
    return { created: inserted.length > 0 }
  }

  const recordFill = async (input: typeof execSimFill.$inferInsert) => {
    await db.insert(execSimFill).values(input)
  }

  const killSwitchState = async () => {
    const [latest] = await db
      .select()
      .from(execKillSwitchEvent)
      .orderBy(desc(execKillSwitchEvent.recordedAt), desc(execKillSwitchEvent.id))
      .limit(1)
    return latest ?? null
  }

  const recordKillSwitch = async (input: {
    state: 'ARMED' | 'TRIPPED' | 'RECOVERY'
    reason: string
    actor: 'owner' | 'circuit_breaker' | 'system'
  }) => {
    await db.insert(execKillSwitchEvent).values(input)
  }

  const fillsSince = async (since: Date) =>
    db
      .select()
      .from(execSimFill)
      .where(sql`${execSimFill.filledAt} >= ${ts(since)}`)

  return {
    createIntent,
    transitionIntent,
    getIntent,
    listIntents,
    recordApproval,
    recordFill,
    killSwitchState,
    recordKillSwitch,
    fillsSince,
  }
}

export type ExecutionRepository = ReturnType<typeof createExecutionRepository>
