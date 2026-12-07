import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { canonicalJson, sha256Hex } from '../ledger/canonical'
import type { LedgerDb } from '../ledger/repository'
import { graphEpisode, type GraphPartition } from '../schema/graph'
import {
  extractionCache,
  extractionCall,
  kgContradiction,
  kgDependency,
  kgEntity,
  kgEntityAlias,
  kgEvidence,
  kgInvalidation,
  kgMention,
  type ExtractionTier,
  type KgDependentKind,
  type KgMentionResolution,
} from '../schema/knowledge'

/**
 * Persistence of the world knowledge graph pipeline: raw episodes
 * (content-addressed), entities and aliases, evidence spans, contradictions,
 * dependencies and invalidations, and the model router's extraction cache.
 * Statements themselves go through the graph journal (`assert`).
 */

export type EpisodeCapture = {
  sourceKind: 'register' | 'document' | 'news' | 'owner' | 'rule' | 'ledger' | 'curated'
  sourceRef: string
  title: string
  url?: string | null
  publishedAt?: Date | null
  availableAt: Date
  firstSeenAt: Date
  rawArtifactSha256?: string | null
  /** Same publisher or wire = same group: corroboration needs different groups. */
  independenceGroup: string
  reliability?: { source: string; grade?: string } | null
  /** Independence fingerprint (finance-engine `knowledge/independence.ts`), opaque here. */
  independence?: Record<string, unknown> | null
  partition: GraphPartition
}

/** Episode id derived from its source and raw content: capturing twice is a no-op. */
export const episodeIdOf = (
  input: Pick<EpisodeCapture, 'sourceKind' | 'sourceRef' | 'rawArtifactSha256'>
) =>
  `ep:${sha256Hex(canonicalJson([input.sourceKind, input.sourceRef, input.rawArtifactSha256 ?? null])).slice(0, 32)}`

export type EntityInput = {
  id: string
  type: string
  name: string
  attributes?: Record<string, unknown> | null
  source: string
}

export type AliasInput = {
  entityId: string
  scheme: string
  value: string
  validFrom?: string | null
  validTo?: string | null
  source: string
}

export type LiveStatement = {
  assertionKey: string
  version: number
  subjectType: string
  subjectId: string
  predicate: string
  objectType: string
  objectId: string | null
  objectValue: unknown
  properties: Record<string, unknown> | null
  validFrom: string | null
  validTo: string | null
  status: string
  partition: GraphPartition
  method: string
  extractorVersion: string | null
  confidenceMethod: string | null
  evidenceId: string | null
  independenceGroup: string
  episodeId: string
  /** Kind of the source episode (`news`, `document`, `register`, ...). */
  sourceKind: string
  /** Independence fingerprint of the source episode, if one was recorded. */
  independence: Record<string, unknown> | null
  /** When the version became public (its own `available_at`, else its episode's). */
  publicFrom: Date
  recordedAt: Date
}

/** A `date` column as `YYYY-MM-DD` (postgres.js returns a string or a Date). */
const dateText = (value: unknown) =>
  value === null || value === undefined
    ? null
    : value instanceof Date
      ? value.toISOString().slice(0, 10)
      : (value as string).slice(0, 10)

export type MentionResolutionInput = {
  episodeId: string
  evidenceId?: string | null
  mentionType: string
  mentionName: string
  identifiers: ReadonlyArray<{ scheme: string; value: string }>
  resolution: KgMentionResolution
  entityId?: string | null
  candidates: ReadonlyArray<{ entityId: string; score: number }>
  reason?: string | null
  extractorVersion: string
  resolverVersion: string
}

/** Identity of a mention and its outcome: the same outcome twice is one row. */
export const mentionKeyOf = (input: MentionResolutionInput) =>
  sha256Hex(
    canonicalJson([
      input.episodeId,
      input.evidenceId ?? null,
      input.mentionType,
      input.mentionName,
      input.identifiers,
      input.extractorVersion,
      input.resolverVersion,
      input.resolution,
      input.entityId ?? null,
      input.candidates,
    ])
  )

export const extractionCacheKey = (input: {
  documentSha256: string
  task: string
  extractorVersion: string
  schemaVersion: string
  modelId: string
}) => sha256Hex(canonicalJson(input))

export const createKnowledgeRepository = (db: LedgerDb) => {
  const captureEpisode = async (input: EpisodeCapture) => {
    const id = episodeIdOf(input)
    const inserted = await db
      .insert(graphEpisode)
      .values({
        id,
        sourceKind: input.sourceKind,
        sourceRef: input.sourceRef,
        title: input.title,
        url: input.url ?? null,
        publishedAt: input.publishedAt ?? null,
        availableAt: input.availableAt,
        firstSeenAt: input.firstSeenAt,
        rawArtifactSha256: input.rawArtifactSha256 ?? null,
        independenceGroup: input.independenceGroup,
        reliability: input.reliability ?? null,
        independence: input.independence ?? null,
        partition: input.partition,
      })
      .onConflictDoNothing({ target: graphEpisode.id })
      .returning({ id: graphEpisode.id })
    // Episodes are append-only: one captured before fingerprints existed stays without one, and
    // its claims are never counted as independent corroboration (fail closed).
    return { id, created: inserted.length > 0 }
  }

  const upsertEntities = async (inputs: readonly EntityInput[]) => {
    let created = 0
    for (let index = 0; index < inputs.length; index += 1000) {
      const batch = inputs.slice(index, index + 1000)
      if (batch.length === 0) continue
      const rows = await db
        .insert(kgEntity)
        .values(batch.map(row => ({ ...row, attributes: row.attributes ?? null })))
        .onConflictDoNothing({ target: kgEntity.id })
        .returning({ id: kgEntity.id })
      created += rows.length
    }
    return { created }
  }

  /**
   * Adds aliases that are not recorded yet. The unique index cannot see a repeat on its own: its
   * `valid_from` is usually null, and nulls are distinct, so an identical alias is filtered here
   * (the table is append-only: duplicates recorded before this check stay, and are read once).
   */
  const addAliases = async (inputs: readonly AliasInput[]) => {
    const identity = (row: {
      entityId: string
      scheme: string
      value: string
      validFrom?: string | null
      validTo?: string | null
    }) =>
      canonicalJson([
        row.entityId,
        row.scheme,
        row.value,
        row.validFrom ?? null,
        row.validTo ?? null,
      ])
    let created = 0
    for (let index = 0; index < inputs.length; index += 1000) {
      const batch = inputs.slice(index, index + 1000)
      if (batch.length === 0) continue
      const existing = await db
        .select({
          entityId: kgEntityAlias.entityId,
          scheme: kgEntityAlias.scheme,
          value: kgEntityAlias.value,
          validFrom: kgEntityAlias.validFrom,
          validTo: kgEntityAlias.validTo,
        })
        .from(kgEntityAlias)
        .where(inArray(kgEntityAlias.entityId, [...new Set(batch.map(row => row.entityId))]))
      const known = new Set(
        existing.map(row =>
          identity({ ...row, validFrom: dateText(row.validFrom), validTo: dateText(row.validTo) })
        )
      )
      const fresh = batch.filter(row => {
        const key = identity(row)
        if (known.has(key)) return false
        known.add(key)
        return true
      })
      if (fresh.length === 0) continue
      const rows = await db
        .insert(kgEntityAlias)
        .values(
          fresh.map(row => ({
            entityId: row.entityId,
            scheme: row.scheme,
            value: row.value,
            validFrom: row.validFrom ?? null,
            validTo: row.validTo ?? null,
            source: row.source,
          }))
        )
        .onConflictDoNothing()
        .returning({ id: kgEntityAlias.id })
      created += rows.length
    }
    return { created }
  }

  /** Entities of a type with their names and identifiers, for resolution. */
  const entitiesForResolution = async (type: string) => {
    const entities = await db.select().from(kgEntity).where(eq(kgEntity.type, type))
    if (entities.length === 0) return []
    const aliases = await db
      .select()
      .from(kgEntityAlias)
      .where(
        inArray(
          kgEntityAlias.entityId,
          entities.map(row => row.id)
        )
      )
    const byEntity = new Map<string, typeof aliases>()
    for (const alias of aliases)
      byEntity.set(alias.entityId, [...(byEntity.get(alias.entityId) ?? []), alias])
    return entities.map(entity => {
      const own = byEntity.get(entity.id) ?? []
      return {
        id: entity.id,
        type: entity.type,
        names: [
          ...new Set([
            entity.name,
            ...own.filter(alias => alias.scheme === 'NAME').map(alias => alias.value),
          ]),
        ],
        identifiers: [
          ...new Map(
            own
              .filter(alias => alias.scheme !== 'NAME')
              .map(alias => [
                `${alias.scheme}\u0000${alias.value}`,
                { scheme: alias.scheme, value: alias.value },
              ])
          ).values(),
        ],
      }
    })
  }

  const recordEvidence = async (input: {
    episodeId: string
    locator?: string | null
    spanStart?: number | null
    spanEnd?: number | null
    quote?: string | null
  }) => {
    const quote = input.quote ?? null
    const quoteSha256 = quote === null ? null : sha256Hex(quote)
    const id = `ev:${sha256Hex(canonicalJson([input.episodeId, input.locator ?? null, input.spanStart ?? null, input.spanEnd ?? null, quoteSha256])).slice(0, 32)}`
    await db
      .insert(kgEvidence)
      .values({
        id,
        episodeId: input.episodeId,
        locator: input.locator ?? null,
        spanStart: input.spanStart ?? null,
        spanEnd: input.spanEnd ?? null,
        // Quotes stay short: provenance, not a copy of the document.
        quote: quote === null ? null : quote.slice(0, 500),
        quoteSha256,
      })
      .onConflictDoNothing({ target: kgEvidence.id })
    return id
  }

  /** Latest version of every statement matching the filter, with its source group. */
  const liveStatements = async (filter: {
    subjects?: ReadonlyArray<{ type: string; id: string }>
    predicates?: readonly string[]
    partition?: GraphPartition
    assertionKeys?: readonly string[]
    /** Statuses of the latest version (e.g. `RETRACTED`). */
    statuses?: readonly string[]
  }) => {
    const conditions = [sql`true`]
    if (filter.subjects && filter.subjects.length > 0) {
      conditions.push(
        sql`(${sql.join(
          filter.subjects.map(
            subject => sql`(a.subject_type = ${subject.type} and a.subject_id = ${subject.id})`
          ),
          sql` or `
        )})`
      )
    }
    if (filter.predicates && filter.predicates.length > 0) {
      conditions.push(sql`a.predicate in ${[...filter.predicates]}`)
    }
    if (filter.assertionKeys && filter.assertionKeys.length > 0) {
      conditions.push(sql`a.assertion_key in ${[...filter.assertionKeys]}`)
    }
    // Partition and status are the latest version's: a promoted claim is in `world`, not in `research`.
    const latestConditions = [sql`true`]
    if (filter.partition) latestConditions.push(sql`latest.partition = ${filter.partition}`)
    if (filter.statuses && filter.statuses.length > 0) {
      latestConditions.push(sql`latest.status in ${[...filter.statuses]}`)
    }
    const partitionFilter = sql`where ${sql.join(latestConditions, sql` and `)}`
    const rows = await db.execute(sql`
      select * from (
        select distinct on (a.assertion_key)
          a.assertion_key, a.version, a.subject_type, a.subject_id, a.predicate, a.object_type, a.object_id,
          a.object_value, a.properties, a.valid_from, a.valid_to, a.status, a.partition, a.method,
          a.extractor_version, a.confidence_method, a.evidence_id, e.independence_group, a.episode_id,
          e.source_kind, e.independence,
          coalesce(a.available_at, e.available_at) as public_from, a.recorded_at
        from graph_assertion a join graph_episode e on e.id = a.episode_id
        where ${sql.join(conditions, sql` and `)}
        order by a.assertion_key, a.version desc
      ) latest
      ${partitionFilter}
    `)
    return [...rows].map((row): LiveStatement => ({
      assertionKey: String(row.assertion_key),
      version: Number(row.version),
      subjectType: String(row.subject_type),
      subjectId: String(row.subject_id),
      predicate: String(row.predicate),
      objectType: String(row.object_type),
      objectId: row.object_id as string | null,
      objectValue: row.object_value,
      properties: row.properties as Record<string, unknown> | null,
      validFrom: dateText(row.valid_from),
      validTo: dateText(row.valid_to),
      status: String(row.status),
      partition: row.partition as GraphPartition,
      method: String(row.method),
      extractorVersion: row.extractor_version as string | null,
      confidenceMethod: row.confidence_method as string | null,
      evidenceId: row.evidence_id as string | null,
      independenceGroup: String(row.independence_group),
      episodeId: String(row.episode_id),
      sourceKind: String(row.source_kind),
      independence: (row.independence as Record<string, unknown> | null) ?? null,
      publicFrom: new Date(row.public_from as string),
      recordedAt: new Date(row.recorded_at as string),
    }))
  }

  const recordContradictions = async (
    inputs: ReadonlyArray<{
      leftKey: string
      rightKey: string
      subject: string
      predicate: string
      rule: 'functional_conflict' | 'measure_conflict'
      detail: string
      state: 'open' | 'resolved'
      resolution?: string | null
    }>,
    detectedAt: Date
  ) => {
    if (inputs.length === 0) return { recorded: 0 }
    // Only state changes are new rows.
    const current = await openContradictions()
    const openPairs = new Set(current.map(row => `${row.leftKey}|${row.rightKey}`))
    const fresh = inputs.filter(input =>
      input.state === 'open'
        ? !openPairs.has(`${input.leftKey}|${input.rightKey}`)
        : openPairs.has(`${input.leftKey}|${input.rightKey}`)
    )
    if (fresh.length === 0) return { recorded: 0 }
    await db
      .insert(kgContradiction)
      .values(fresh.map(input => ({ ...input, resolution: input.resolution ?? null, detectedAt })))
    return { recorded: fresh.length }
  }

  /** Contradictions whose latest state is open. */
  const openContradictions = async () => {
    const rows = await db.execute(sql`
      select * from (
        select distinct on (left_key, right_key) *
        from kg_contradiction
        order by left_key, right_key, recorded_at desc, id desc
      ) latest
      where state = 'open'
    `)
    return [...rows].map(row => ({
      leftKey: String(row.left_key),
      rightKey: String(row.right_key),
      subject: String(row.subject),
      predicate: String(row.predicate),
      rule: row.rule as 'functional_conflict' | 'measure_conflict',
      detail: String(row.detail),
    }))
  }

  const recordDependencies = async (
    inputs: ReadonlyArray<{
      dependentKind: KgDependentKind
      dependentId: string
      assertionKey: string
    }>
  ) => {
    if (inputs.length === 0) return { created: 0 }
    const rows = await db
      .insert(kgDependency)
      .values([...inputs])
      .onConflictDoNothing()
      .returning({ id: kgDependency.id })
    return { created: rows.length }
  }

  const dependencies = async () =>
    db
      .select({
        dependentKind: kgDependency.dependentKind,
        dependentId: kgDependency.dependentId,
        assertionKey: kgDependency.assertionKey,
      })
      .from(kgDependency)

  const recordInvalidations = async (
    inputs: ReadonlyArray<{
      dependentKind: KgDependentKind
      dependentId: string
      causeAssertionKey: string
      causeVersion: number
      path: readonly string[]
      reason: string
    }>,
    invalidatedAt: Date
  ) => {
    if (inputs.length === 0) return { created: 0 }
    const rows = await db
      .insert(kgInvalidation)
      .values(inputs.map(input => ({ ...input, path: [...input.path], invalidatedAt })))
      .onConflictDoNothing()
      .returning({ id: kgInvalidation.id })
    return { created: rows.length }
  }

  const invalidationsOf = async (dependentKind: KgDependentKind, dependentId: string) =>
    db
      .select()
      .from(kgInvalidation)
      .where(
        and(
          eq(kgInvalidation.dependentKind, dependentKind),
          eq(kgInvalidation.dependentId, dependentId)
        )
      )
      .orderBy(desc(kgInvalidation.invalidatedAt))

  const cachedExtraction = async (cacheKey: string) => {
    const [row] = await db
      .select()
      .from(extractionCache)
      .where(eq(extractionCache.cacheKey, cacheKey))
      .limit(1)
    return row ?? null
  }

  const storeExtraction = async (input: {
    documentSha256: string
    task: string
    extractorVersion: string
    schemaVersion: string
    modelId: string
    tier: ExtractionTier
    output: unknown
    status: 'ok' | 'invalid' | 'refused'
  }) => {
    // The key covers the document, task, versions and model only (never the output).
    const cacheKey = extractionCacheKey({
      documentSha256: input.documentSha256,
      task: input.task,
      extractorVersion: input.extractorVersion,
      schemaVersion: input.schemaVersion,
      modelId: input.modelId,
    })
    await db
      .insert(extractionCache)
      .values({ ...input, cacheKey })
      .onConflictDoNothing({ target: extractionCache.cacheKey })
    return cacheKey
  }

  const logExtractionCall = async (input: typeof extractionCall.$inferInsert) => {
    await db.insert(extractionCall).values(input)
  }

  /**
   * Records how mentions were resolved. A row is a state: recording the same
   * mention with the same outcome again is a no-op; a changed outcome (an
   * ambiguous mention matched after a new alias) is a new row.
   */
  const recordMentionResolutions = async (inputs: readonly MentionResolutionInput[]) => {
    if (inputs.length === 0) return { created: 0 }
    const rows = await db
      .insert(kgMention)
      .values(
        inputs.map(input => ({
          mentionKey: mentionKeyOf(input),
          episodeId: input.episodeId,
          evidenceId: input.evidenceId ?? null,
          mentionType: input.mentionType,
          mentionName: input.mentionName,
          identifiers: [...input.identifiers],
          resolution: input.resolution,
          entityId: input.entityId ?? null,
          candidates: [...input.candidates],
          reason: input.reason ?? null,
          extractorVersion: input.extractorVersion,
          resolverVersion: input.resolverVersion,
        }))
      )
      .onConflictDoNothing({ target: kgMention.mentionKey })
      .returning({ id: kgMention.id })
    return { created: rows.length }
  }

  /** Latest resolution of every mention still in quarantine (ambiguous or conflict). */
  const quarantinedMentions = async (limit = 500) =>
    [
      ...(await db.execute(sql`
        select * from (
          select distinct on (episode_id, mention_type, mention_name, identifiers, extractor_version)
            episode_id, evidence_id, mention_type, mention_name, identifiers, resolution, candidates,
            reason, extractor_version, recorded_at
          from kg_mention
          order by episode_id, mention_type, mention_name, identifiers, extractor_version, recorded_at desc, id desc
        ) latest
        where resolution in ('ambiguous', 'conflict')
        order by recorded_at
        limit ${limit}
      `)),
    ].map(row => ({
      episodeId: String(row.episode_id),
      evidenceId: row.evidence_id as string | null,
      mentionType: String(row.mention_type),
      mentionName: String(row.mention_name),
      identifiers: row.identifiers as Array<{ scheme: string; value: string }>,
      resolution: row.resolution as KgMentionResolution,
      candidates: row.candidates as Array<{ entityId: string; score: number }>,
      reason: row.reason as string | null,
      extractorVersion: String(row.extractor_version),
    }))

  /** Calls, tokens, cost and cache hit rate per task and tier since an instant. */
  const extractionCostSummary = async (since: Date) =>
    [
      ...(await db.execute(sql`
        select task, tier, model_id, count(*)::int as calls,
               sum(case when cache_hit then 1 else 0 end)::int as cache_hits,
               sum(input_tokens)::bigint as input_tokens, sum(output_tokens)::bigint as output_tokens,
               sum(cost_usd)::text as cost_usd, percentile_cont(0.5) within group (order by latency_ms) as p50_latency_ms
        from extraction_call
        where recorded_at >= ${since.toISOString()}::timestamptz
        group by task, tier, model_id
        order by task, tier, model_id
      `)),
    ].map(row => ({
      task: String(row.task),
      tier: row.tier as ExtractionTier,
      modelId: String(row.model_id),
      calls: Number(row.calls),
      cacheHits: Number(row.cache_hits),
      inputTokens: Number(row.input_tokens),
      outputTokens: Number(row.output_tokens),
      costUsd: Number(row.cost_usd),
      p50LatencyMs: Number(row.p50_latency_ms),
    }))

  return {
    captureEpisode,
    upsertEntities,
    addAliases,
    entitiesForResolution,
    recordEvidence,
    liveStatements,
    recordContradictions,
    openContradictions,
    recordDependencies,
    dependencies,
    recordInvalidations,
    invalidationsOf,
    cachedExtraction,
    storeExtraction,
    logExtractionCall,
    extractionCostSummary,
    recordMentionResolutions,
    quarantinedMentions,
  }
}

export type KnowledgeRepository = ReturnType<typeof createKnowledgeRepository>
