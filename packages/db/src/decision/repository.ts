import { and, desc, eq, sql } from 'drizzle-orm'
import {
  canonicalJson,
  contentHash,
  normalizeOptionalDecimal,
  sha256Hex,
} from '../ledger/canonical'
import type { LedgerDb } from '../ledger/repository'
import {
  decisionEpisode,
  decisionNarrative,
  decisionRecommendation,
  flashEvent,
  flashEventTransition,
  householdProfileVersion,
  jobQueue,
  notificationOutbox,
  ownerResponse,
  policyVersion,
  regRegisterCheck,
  regRegisterEntry,
  regRegisterSnapshot,
  regRule,
  regRuleVerification,
  stateChangeEvent,
  venue,
  type DecisionAction,
  type FlashClass,
  type FlashState,
  type NotificationChannel,
  type OwnerResponseKind,
  type PolicyDefinition,
  type RegisterName,
  type RuleDomain,
  type RuleStatus,
  type StateChangeKind,
  type VenueKind,
} from '../schema/decision'

const ts = (date: Date) => sql`${date.toISOString()}::timestamptz`

/** `date` columns arrive as text or Date depending on the driver parser. */
const toDateText = (value: string | Date) =>
  typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10)

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export type RuleInput = {
  ruleKey: string
  jurisdiction: string
  domain: RuleDomain
  value: unknown
  applicability?: Record<string, unknown> | null
  validFrom: string
  validTo?: string | null
  timeAxis: string
  adoptedAt?: string | null
  effectiveAt?: string | null
  status: RuleStatus
  stage?: 'deposited' | 'committee' | 'voted' | 'promulgated' | null
  probability?: number | null
  sourceUrl: string
  verbatimQuote?: string | null
  publishedAt?: string | null
  retrievedAt: Date
  verifiedAt: Date
  ttlDays: number
  approvedBy: 'seed' | 'owner' | 'llm_proposed'
}

export type RuleRow = typeof regRule.$inferSelect

export type RegisterEntryInput = {
  entityName: string
  lei?: string | null
  nationalId?: string | null
  country?: string | null
  status?: string | null
  services?: string[] | null
  tokenName?: string | null
  tokenSymbol?: string | null
  raw: Record<string, unknown>
}

export type VenueInput = {
  id: string
  name: string
  kind: VenueKind
  country?: string | null
  lei?: string | null
  registerMatchers: Array<{
    register: RegisterName
    nameIncludes?: string
    lei?: string
    nationalId?: string
  }>
  requiresCryptoAuthorization?: boolean
}

export type DecisionEpisodeInput = {
  id: string
  kind: 'cycle' | 'flash' | 'replay'
  trigger: Record<string, unknown>
  decidedAt: Date
  knowledgeWatermark: Date
  engineVersion: string
  codeCommit?: string | null
  policyVersionId?: number | null
  householdProfileVersionId?: number | null
  rules: Array<{ ruleKey: string; version: number }>
  graphSnapshotId?: string | null
  inputs: Record<string, unknown>
  candidates: unknown[]
  decision: Record<string, unknown>
  riskGate: Record<string, unknown>
  graphResults?: Record<string, unknown> | null
  dataQuality: Record<string, unknown>
  recommendations: Array<{
    id: string
    book: 'core' | 'satellite'
    action: DecisionAction
    wrapper?: string | null
    accountId?: string | null
    instrumentId?: string | null
    amountEur?: string | null
    priority: number
    payload: Record<string, unknown>
    reviewAt?: string | null
    expiresAt?: Date | null
  }>
}

/** Canonical normalization: numbers and booleans in the stored JSON stay as given. */
const episodeMaterial = (input: DecisionEpisodeInput, prevHash: string | null) => ({
  prevHash,
  id: input.id,
  kind: input.kind,
  trigger: input.trigger,
  decidedAt: input.decidedAt.toISOString(),
  knowledgeWatermark: input.knowledgeWatermark.toISOString(),
  engineVersion: input.engineVersion,
  codeCommit: input.codeCommit ?? null,
  policyVersionId: input.policyVersionId ?? null,
  householdProfileVersionId: input.householdProfileVersionId ?? null,
  rules: input.rules,
  graphSnapshotId: input.graphSnapshotId ?? null,
  inputs: input.inputs,
  candidates: input.candidates,
  decision: input.decision,
  riskGate: input.riskGate,
  graphResults: input.graphResults ?? null,
  dataQuality: input.dataQuality,
  recommendations: input.recommendations.map(recommendation => ({
    ...recommendation,
    // Stored as numeric: hash the canonical decimal so a re-read verifies.
    amountEur: normalizeOptionalDecimal(recommendation.amountEur),
    wrapper: recommendation.wrapper ?? null,
    accountId: recommendation.accountId ?? null,
    instrumentId: recommendation.instrumentId ?? null,
    reviewAt: recommendation.reviewAt ?? null,
    expiresAt: recommendation.expiresAt ? recommendation.expiresAt.toISOString() : null,
  })),
})

export const computeEpisodeHash = (input: DecisionEpisodeInput, prevHash: string | null) =>
  sha256Hex(canonicalJson(episodeMaterial(input, prevHash)))

type EpisodeRow = typeof decisionEpisode.$inferSelect
type RecommendationRow = typeof decisionRecommendation.$inferSelect

/**
 * Recomputes every episode hash from its stored content and checks the links,
 * in recording order. Pure: callers pass rows read from the database.
 */
export const verifyEpisodeRows = (episodes: EpisodeRow[], recommendations: RecommendationRow[]) => {
  const problems: Array<{ episodeId: string; problem: 'hash_mismatch' | 'broken_link' }> = []
  let expectedPrev: string | null = null
  for (const episode of episodes) {
    const input: DecisionEpisodeInput = {
      id: episode.id,
      kind: episode.kind,
      trigger: episode.trigger,
      decidedAt: episode.decidedAt,
      knowledgeWatermark: episode.knowledgeWatermark,
      engineVersion: episode.engineVersion,
      codeCommit: episode.codeCommit,
      policyVersionId: episode.policyVersionId,
      householdProfileVersionId: episode.householdProfileVersionId,
      rules: episode.rules,
      graphSnapshotId: episode.graphSnapshotId,
      inputs: episode.inputs,
      candidates: episode.candidates,
      decision: episode.decision,
      riskGate: episode.riskGate,
      graphResults: episode.graphResults,
      dataQuality: episode.dataQuality,
      recommendations: recommendations
        .filter(recommendation => recommendation.episodeId === episode.id)
        .map(recommendation => ({
          id: recommendation.id,
          book: recommendation.book,
          action: recommendation.action,
          wrapper: recommendation.wrapper,
          accountId: recommendation.accountId,
          instrumentId: recommendation.instrumentId,
          amountEur: recommendation.amountEur,
          priority: recommendation.priority,
          payload: recommendation.payload,
          reviewAt: recommendation.reviewAt,
          expiresAt: recommendation.expiresAt,
        })),
    }
    if (episode.prevHash !== expectedPrev) {
      problems.push({ episodeId: episode.id, problem: 'broken_link' })
    }
    if (computeEpisodeHash(input, episode.prevHash) !== episode.hash) {
      problems.push({ episodeId: episode.id, problem: 'hash_mismatch' })
    }
    expectedPrev = episode.hash
  }
  return { checked: episodes.length, problems, head: expectedPrev }
}

const EPISODE_CHAIN_LOCK = 70_419_001

const backoffSeconds = (attempts: number) => Math.min(3600, 30 * 2 ** Math.max(0, attempts - 1))

export const createDecisionRepository = (db: LedgerDb) => {
  // -------------------------------------------------------------------------
  // Rules
  // -------------------------------------------------------------------------

  /** Appends a new version when the material content changed; otherwise no-op. */
  const recordRule = async (input: RuleInput) => {
    const material = {
      jurisdiction: input.jurisdiction,
      domain: input.domain,
      value: input.value,
      applicability: input.applicability ?? null,
      validFrom: input.validFrom,
      validTo: input.validTo ?? null,
      timeAxis: input.timeAxis,
      adoptedAt: input.adoptedAt ?? null,
      effectiveAt: input.effectiveAt ?? null,
      status: input.status,
      stage: input.stage ?? null,
      probability: input.probability ?? null,
      sourceUrl: input.sourceUrl,
    }
    const hash = contentHash(material)
    const [latest] = await db
      .select({
        version: regRule.version,
        contentHash: regRule.contentHash,
        verifiedAt: regRule.verifiedAt,
      })
      .from(regRule)
      .where(eq(regRule.ruleKey, input.ruleKey))
      .orderBy(desc(regRule.version))
      .limit(1)
    if (latest?.contentHash === hash) {
      // Unchanged content checked again later: a verification fact, not a version.
      const [lastCheck] = await db
        .select({ verifiedAt: regRuleVerification.verifiedAt })
        .from(regRuleVerification)
        .where(
          and(
            eq(regRuleVerification.ruleKey, input.ruleKey),
            eq(regRuleVerification.version, latest.version)
          )
        )
        .orderBy(desc(regRuleVerification.verifiedAt))
        .limit(1)
      const lastVerifiedAt = Math.max(
        latest.verifiedAt.getTime(),
        lastCheck?.verifiedAt.getTime() ?? 0
      )
      if (input.verifiedAt.getTime() <= lastVerifiedAt) {
        return { version: latest.version, created: false, reverified: false }
      }
      await db.insert(regRuleVerification).values({
        ruleKey: input.ruleKey,
        version: latest.version,
        verifiedAt: input.verifiedAt,
        sourceUrl: input.sourceUrl,
        verifiedBy: input.approvedBy === 'owner' ? 'owner' : 'job',
      })
      return { version: latest.version, created: false, reverified: true }
    }
    const version = (latest?.version ?? 0) + 1
    await db.insert(regRule).values({
      ruleKey: input.ruleKey,
      version,
      jurisdiction: input.jurisdiction,
      domain: input.domain,
      value: input.value,
      applicability: input.applicability ?? null,
      validFrom: input.validFrom,
      validTo: input.validTo ?? null,
      timeAxis: input.timeAxis,
      adoptedAt: input.adoptedAt ?? null,
      effectiveAt: input.effectiveAt ?? null,
      status: input.status,
      stage: input.stage ?? null,
      probability:
        input.probability === null || input.probability === undefined
          ? null
          : String(input.probability),
      sourceUrl: input.sourceUrl,
      verbatimQuote: input.verbatimQuote ?? null,
      publishedAt: input.publishedAt ?? null,
      retrievedAt: input.retrievedAt,
      verifiedAt: input.verifiedAt,
      ttlDays: input.ttlDays,
      approvedBy: input.approvedBy,
      contentHash: hash,
    })
    return { version, created: true, reverified: false }
  }

  /**
   * Rules in force on `date` as known at `knownAt`: for each key, the latest
   * version recorded by then; kept when active (or proposed, if asked) and
   * valid on that date. Each row reports whether its verification is stale.
   */
  const rulesInForce = async (input: {
    date: string
    knownAt: Date
    includeProposed?: boolean
    keys?: string[]
  }) => {
    const keyFilter =
      input.keys && input.keys.length > 0
        ? sql`and r.rule_key in (${sql.join(
            input.keys.map(key => sql`${key}`),
            sql`, `
          )})`
        : sql``
    const statuses = input.includeProposed ? sql`('active', 'proposed')` : sql`('active')`
    const rows = await db.execute<{
      rule_key: string
      version: number
      domain: RuleDomain
      value: unknown
      status: RuleStatus
      valid_from: string | Date
      valid_to: string | Date | null
      probability: string | null
      stage: string | null
      source_url: string
      verified_at: string | Date
      last_verified_at: string | Date
      ttl_days: number
    }>(sql`
      select latest.*, greatest(
        latest.verified_at,
        (select max(v.verified_at) from reg_rule_verification v
          where v.rule_key = latest.rule_key and v.version = latest.version
            and v.recorded_at <= ${ts(input.knownAt)})
      ) as last_verified_at
      from (
        select distinct on (r.rule_key, r.valid_from) r.*
        from reg_rule r
        where r.recorded_at <= ${ts(input.knownAt)} ${keyFilter}
        order by r.rule_key, r.valid_from, r.version desc
      ) latest
      where latest.status in ${statuses}
        and latest.valid_from <= ${input.date}::date
        and (latest.valid_to is null or latest.valid_to >= ${input.date}::date)
      order by latest.rule_key, latest.valid_from desc
    `)
    const reference = new Date(`${input.date}T00:00:00Z`)
    return [...rows].map(row => {
      const verifiedAt = new Date(row.last_verified_at)
      const ttlDays = row.ttl_days
      return {
        ruleKey: row.rule_key,
        version: row.version,
        domain: row.domain,
        value: row.value,
        status: row.status,
        validFrom: toDateText(row.valid_from),
        validTo: row.valid_to === null ? null : toDateText(row.valid_to),
        probability: row.probability === null ? null : Number(row.probability),
        stage: row.stage,
        sourceUrl: row.source_url,
        verifiedAt,
        stale: reference.getTime() - verifiedAt.getTime() > ttlDays * 86_400_000,
      }
    })
  }

  // -------------------------------------------------------------------------
  // Registers and venues
  // -------------------------------------------------------------------------

  const normalizeEntityName = (name: string) =>
    name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()

  /** Records one retrieval; a content already known only adds a check row. */
  const recordRegisterSnapshot = async (input: {
    register: RegisterName
    sourceUrl: string
    retrievedAt: Date
    availableAt: Date
    entries: RegisterEntryInput[]
    parseErrors?: string[]
    rawArtifactSha256?: string | null
  }) => {
    const hash = contentHash(input.entries.map(entry => canonicalJson(entry.raw)).sort())
    return db.transaction(async tx => {
      const [created] = await tx
        .insert(regRegisterSnapshot)
        .values({
          register: input.register,
          sourceUrl: input.sourceUrl,
          retrievedAt: input.retrievedAt,
          availableAt: input.availableAt,
          contentHash: hash,
          entryCount: input.entries.length,
          parseErrors: input.parseErrors && input.parseErrors.length > 0 ? input.parseErrors : null,
          rawArtifactSha256: input.rawArtifactSha256 ?? null,
        })
        .onConflictDoNothing()
        .returning({ id: regRegisterSnapshot.id })

      let snapshotId = created?.id
      if (!snapshotId) {
        const [existing] = await tx
          .select({ id: regRegisterSnapshot.id })
          .from(regRegisterSnapshot)
          .where(
            and(
              eq(regRegisterSnapshot.register, input.register),
              eq(regRegisterSnapshot.contentHash, hash)
            )
          )
        snapshotId = existing?.id
      } else if (input.entries.length > 0) {
        await tx.insert(regRegisterEntry).values(
          input.entries.map(entry => ({
            snapshotId: snapshotId as number,
            entityName: entry.entityName,
            entityNameNormalized: normalizeEntityName(entry.entityName),
            lei: entry.lei ?? null,
            nationalId: entry.nationalId ?? null,
            country: entry.country ?? null,
            status: entry.status ?? null,
            services: entry.services ?? null,
            tokenName: entry.tokenName ?? null,
            tokenSymbol: entry.tokenSymbol?.toUpperCase() ?? null,
            raw: entry.raw,
          }))
        )
      }
      if (!snapshotId) throw new Error('register snapshot conflict without an existing row')
      await tx.insert(regRegisterCheck).values({
        register: input.register,
        checkedAt: input.retrievedAt,
        status: 'ok',
        snapshotId,
      })
      return { snapshotId, created: Boolean(created), contentHash: hash }
    })
  }

  const recordRegisterCheckFailure = async (input: {
    register: RegisterName
    checkedAt: Date
    errorCode: string
  }) => {
    await db.insert(regRegisterCheck).values({
      register: input.register,
      checkedAt: input.checkedAt,
      status: 'failed',
      errorCode: input.errorCode,
    })
  }

  /** The register content in force at `knownAt`, with the time of its last successful check. */
  const registerAsOf = async (input: { register: RegisterName; knownAt: Date }) => {
    const rows = await db.execute<{ snapshot_id: number; checked_at: Date }>(sql`
      select c.snapshot_id, c.checked_at
      from reg_register_check c
      where c.register = ${input.register}
        and c.status = 'ok'
        and c.recorded_at <= ${ts(input.knownAt)}
      order by c.checked_at desc, c.id desc
      limit 1
    `)
    const [check] = [...rows]
    if (!check) return null
    const entries = await db
      .select()
      .from(regRegisterEntry)
      .where(eq(regRegisterEntry.snapshotId, check.snapshot_id))
    return { snapshotId: check.snapshot_id, lastCheckedAt: new Date(check.checked_at), entries }
  }

  const upsertVenue = async (input: VenueInput) => {
    await db
      .insert(venue)
      .values({
        id: input.id,
        name: input.name,
        kind: input.kind,
        country: input.country ?? null,
        lei: input.lei ?? null,
        registerMatchers: input.registerMatchers,
        requiresCryptoAuthorization: input.requiresCryptoAuthorization ?? false,
      })
      .onConflictDoUpdate({
        target: venue.id,
        set: {
          name: input.name,
          kind: input.kind,
          country: input.country ?? null,
          lei: input.lei ?? null,
          registerMatchers: input.registerMatchers,
          requiresCryptoAuthorization: input.requiresCryptoAuthorization ?? false,
          updatedAt: new Date(),
        },
      })
  }

  const listVenues = () => db.select().from(venue)

  const recordStateChange = async (input: {
    kind: StateChangeKind
    subjectType: 'venue' | 'token' | 'instrument' | 'rule' | 'deadline' | 'register'
    subjectId: string
    before: Record<string, unknown> | null
    after: Record<string, unknown>
    detectedAt: Date
    sourceRef: string
    detector: 'sql' | 'graph'
    affected: { accountIds: string[]; instrumentIds: string[] }
    dedupeKey: string
  }) => {
    const inserted = await db
      .insert(stateChangeEvent)
      .values({ ...input })
      .onConflictDoNothing({ target: stateChangeEvent.dedupeKey })
      .returning({ id: stateChangeEvent.id })
    return { id: inserted[0]?.id ?? null, created: inserted.length > 0 }
  }

  const listOpenStateChanges = () =>
    db
      .select()
      .from(stateChangeEvent)
      .where(eq(stateChangeEvent.status, 'open'))
      .orderBy(desc(stateChangeEvent.detectedAt))

  const resolveStateChange = async (id: number, status: 'acknowledged' | 'resolved') => {
    await db
      .update(stateChangeEvent)
      .set({ status, resolvedAt: status === 'resolved' ? new Date() : null })
      .where(eq(stateChangeEvent.id, id))
  }

  // -------------------------------------------------------------------------
  // Household profile and policy
  // -------------------------------------------------------------------------

  const recordHouseholdProfile = async (
    input: Omit<typeof householdProfileVersion.$inferInsert, 'id' | 'recordedAt'>
  ) => {
    const [row] = await db
      .insert(householdProfileVersion)
      .values(input)
      .returning({ id: householdProfileVersion.id })
    if (!row) throw new Error('household profile insert returned no row')
    return row.id
  }

  const householdProfileAsOf = async (input: { date: string; knownAt: Date }) => {
    const rows = await db.execute<{ id: number }>(sql`
      select id from household_profile_version
      where effective_from <= ${input.date}::date and recorded_at <= ${ts(input.knownAt)}
      order by effective_from desc, recorded_at desc, id desc
      limit 1
    `)
    const [match] = [...rows]
    if (!match) return null
    const [profile] = await db
      .select()
      .from(householdProfileVersion)
      .where(eq(householdProfileVersion.id, match.id))
    return profile ?? null
  }

  const recordPolicy = async (input: {
    effectiveFrom: string
    definition: PolicyDefinition
    rationale: string
    approvedBy: 'owner' | 'seed'
  }) => {
    const [row] = await db.insert(policyVersion).values(input).returning({ id: policyVersion.id })
    if (!row) throw new Error('policy insert returned no row')
    return row.id
  }

  const policyAsOf = async (input: { date: string; knownAt: Date }) => {
    const rows = await db.execute<{ id: number }>(sql`
      select id from policy_version
      where effective_from <= ${input.date}::date and recorded_at <= ${ts(input.knownAt)}
      order by effective_from desc, recorded_at desc, id desc
      limit 1
    `)
    const [match] = [...rows]
    if (!match) return null
    const [policy] = await db.select().from(policyVersion).where(eq(policyVersion.id, match.id))
    return policy ?? null
  }

  // -------------------------------------------------------------------------
  // Decision episodes (hash-chained) and responses
  // -------------------------------------------------------------------------

  const appendEpisode = async (input: DecisionEpisodeInput) =>
    db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(${EPISODE_CHAIN_LOCK})`)
      const [previous] = await tx
        .select({ hash: decisionEpisode.hash })
        .from(decisionEpisode)
        .orderBy(desc(decisionEpisode.recordedAt), desc(decisionEpisode.id))
        .limit(1)
      const prevHash = previous?.hash ?? null
      const hash = computeEpisodeHash(input, prevHash)
      await tx.insert(decisionEpisode).values({
        id: input.id,
        kind: input.kind,
        trigger: input.trigger,
        decidedAt: input.decidedAt,
        knowledgeWatermark: input.knowledgeWatermark,
        engineVersion: input.engineVersion,
        codeCommit: input.codeCommit ?? null,
        policyVersionId: input.policyVersionId ?? null,
        householdProfileVersionId: input.householdProfileVersionId ?? null,
        rules: input.rules,
        graphSnapshotId: input.graphSnapshotId ?? null,
        inputs: input.inputs,
        candidates: input.candidates,
        decision: input.decision,
        riskGate: input.riskGate,
        graphResults: input.graphResults ?? null,
        dataQuality: input.dataQuality,
        prevHash,
        hash,
        // Taken after the chain lock: recording order is chain order even when
        // two transactions started in the opposite order.
        recordedAt: sql`clock_timestamp()`,
      })
      if (input.recommendations.length > 0) {
        await tx.insert(decisionRecommendation).values(
          input.recommendations.map(recommendation => ({
            id: recommendation.id,
            episodeId: input.id,
            book: recommendation.book,
            action: recommendation.action,
            wrapper: recommendation.wrapper ?? null,
            accountId: recommendation.accountId ?? null,
            instrumentId: recommendation.instrumentId ?? null,
            amountEur: normalizeOptionalDecimal(recommendation.amountEur),
            priority: recommendation.priority,
            payload: recommendation.payload,
            reviewAt: recommendation.reviewAt ?? null,
            expiresAt: recommendation.expiresAt ?? null,
          }))
        )
      }
      return { id: input.id, hash, prevHash }
    })

  /**
   * Recomputes every episode hash from its stored content and checks the
   * links. A tampered row or a broken link is reported with its id.
   */
  const verifyEpisodeChain = async () => {
    const episodes = await db
      .select()
      .from(decisionEpisode)
      .orderBy(decisionEpisode.recordedAt, decisionEpisode.id)
    const recommendations = await db.select().from(decisionRecommendation)
    return verifyEpisodeRows(episodes, recommendations)
  }

  const latestEpisode = async (kind?: 'cycle' | 'flash' | 'replay') => {
    const [episode] = await db
      .select()
      .from(decisionEpisode)
      .where(kind ? eq(decisionEpisode.kind, kind) : undefined)
      .orderBy(desc(decisionEpisode.decidedAt), desc(decisionEpisode.recordedAt))
      .limit(1)
    if (!episode) return null
    const recommendations = await db
      .select()
      .from(decisionRecommendation)
      .where(eq(decisionRecommendation.episodeId, episode.id))
      .orderBy(decisionRecommendation.priority)
    return { episode, recommendations }
  }

  const getEpisode = async (id: string) => {
    const [episode] = await db.select().from(decisionEpisode).where(eq(decisionEpisode.id, id))
    if (!episode) return null
    const recommendations = await db
      .select()
      .from(decisionRecommendation)
      .where(eq(decisionRecommendation.episodeId, id))
      .orderBy(decisionRecommendation.priority)
    const narratives = await db
      .select()
      .from(decisionNarrative)
      .where(eq(decisionNarrative.episodeId, id))
    const responses = await db
      .select({ response: ownerResponse })
      .from(ownerResponse)
      .innerJoin(
        decisionRecommendation,
        eq(decisionRecommendation.id, ownerResponse.recommendationId)
      )
      .where(eq(decisionRecommendation.episodeId, id))
      .orderBy(ownerResponse.recordedAt, ownerResponse.id)
    return { episode, recommendations, narratives, responses: responses.map(row => row.response) }
  }

  const getRecommendation = async (id: string) => {
    const [recommendation] = await db
      .select()
      .from(decisionRecommendation)
      .where(eq(decisionRecommendation.id, id))
    return recommendation ?? null
  }

  const listEpisodes = async (input: {
    limit: number
    before?: Date
    kind?: 'cycle' | 'flash' | 'replay'
  }) =>
    db
      .select({
        id: decisionEpisode.id,
        kind: decisionEpisode.kind,
        decidedAt: decisionEpisode.decidedAt,
        decision: decisionEpisode.decision,
        hash: decisionEpisode.hash,
        trigger: decisionEpisode.trigger,
      })
      .from(decisionEpisode)
      .where(
        and(
          input.before ? sql`${decisionEpisode.decidedAt} < ${ts(input.before)}` : undefined,
          input.kind ? eq(decisionEpisode.kind, input.kind) : undefined
        )
      )
      .orderBy(desc(decisionEpisode.decidedAt), desc(decisionEpisode.recordedAt))
      .limit(input.limit)

  /** How the owner answered the recommendations: the latest answer per recommendation. */
  const adherenceSummary = async () => {
    const [counts] = [
      ...(await db.execute<{ episodes: number; actionable: number }>(sql`
        select
          (select count(*)::int from decision_episode where kind = 'cycle') as episodes,
          (select count(*)::int from decision_recommendation
            where action not in ('ABSTAIN', 'HOLD')) as actionable
      `)),
    ]
    const responses = await db.execute<{ response: OwnerResponseKind; count: number }>(sql`
      select latest.response, count(*)::int as count from (
        select distinct on (recommendation_id) recommendation_id, response
        from owner_response
        order by recommendation_id, recorded_at desc, id desc
      ) latest
      group by latest.response
    `)
    return {
      episodes: counts?.episodes ?? 0,
      actionableRecommendations: counts?.actionable ?? 0,
      responses: Object.fromEntries(
        [...responses].map(row => [row.response, row.count])
      ) as Partial<Record<OwnerResponseKind, number>>,
    }
  }

  const recordNarrative = async (input: typeof decisionNarrative.$inferInsert) => {
    await db.insert(decisionNarrative).values(input)
  }

  const recordOwnerResponse = async (input: {
    recommendationId: string
    response: OwnerResponseKind
    executedAt?: Date | null
    quantity?: string | null
    unitPrice?: string | null
    amountEur?: string | null
    reasonCode?: 'disagree' | 'liquidity' | 'forgot' | 'other' | null
    note?: string | null
    source: 'owner' | 'reconciliation'
  }) => {
    const [row] = await db
      .insert(ownerResponse)
      .values({
        recommendationId: input.recommendationId,
        response: input.response,
        executedAt: input.executedAt ?? null,
        quantity: input.quantity ?? null,
        unitPrice: input.unitPrice ?? null,
        amountEur: input.amountEur ?? null,
        reasonCode: input.reasonCode ?? null,
        note: input.note ?? null,
        source: input.source,
      })
      .returning({ id: ownerResponse.id })
    return row?.id ?? null
  }

  // -------------------------------------------------------------------------
  // Flash events
  // -------------------------------------------------------------------------

  const recordFlash = async (input: {
    id: string
    episodeId: string | null
    flashClass: FlashClass
    dedupeKey: string
    severity: 'info' | 'important' | 'critical'
    state: FlashState
    suppressionReason?: string | null
    payload: Record<string, unknown>
    deadline?: Date | null
  }) =>
    db.transaction(async tx => {
      await tx.insert(flashEvent).values({
        id: input.id,
        episodeId: input.episodeId,
        flashClass: input.flashClass,
        dedupeKey: input.dedupeKey,
        severity: input.severity,
        state: input.state,
        suppressionReason: input.suppressionReason ?? null,
        payload: input.payload,
        deadline: input.deadline ?? null,
      })
      await tx.insert(flashEventTransition).values({
        flashId: input.id,
        fromState: null,
        toState: input.state,
        reason: input.suppressionReason ?? null,
      })
    })

  const transitionFlash = async (input: {
    id: string
    toState: FlashState
    reason?: string | null
  }) =>
    db.transaction(async tx => {
      const [current] = await tx
        .select({ state: flashEvent.state })
        .from(flashEvent)
        .where(eq(flashEvent.id, input.id))
        .for('update')
      if (!current) throw new Error(`unknown flash ${input.id}`)
      await tx
        .update(flashEvent)
        .set({ state: input.toState, updatedAt: new Date() })
        .where(eq(flashEvent.id, input.id))
      await tx.insert(flashEventTransition).values({
        flashId: input.id,
        fromState: current.state,
        toState: input.toState,
        reason: input.reason ?? null,
      })
    })

  /** Emitted Flash events since `since`, for budgets and deduplication. */
  const listFlashSince = async (since: Date) =>
    db
      .select()
      .from(flashEvent)
      .where(sql`${flashEvent.createdAt} >= ${ts(since)}`)
      .orderBy(desc(flashEvent.createdAt))

  // -------------------------------------------------------------------------
  // Notification outbox (at least once, idempotent by key)
  // -------------------------------------------------------------------------

  const enqueueNotification = async (input: {
    channel: NotificationChannel
    privacyLevel: 'P0' | 'P1' | 'P2'
    idempotencyKey: string
    payload: Record<string, unknown>
    status?: 'pending' | 'suppressed'
    /** Earliest delivery time (quiet hours); immediate when absent. */
    notBefore?: Date
  }) => {
    const inserted = await db
      .insert(notificationOutbox)
      .values({
        channel: input.channel,
        privacyLevel: input.privacyLevel,
        idempotencyKey: input.idempotencyKey,
        payload: input.payload,
        status: input.status ?? 'pending',
        ...(input.notBefore ? { nextAttemptAt: input.notBefore } : {}),
      })
      .onConflictDoNothing({ target: notificationOutbox.idempotencyKey })
      .returning({ id: notificationOutbox.id })
    return { id: inserted[0]?.id ?? null, created: inserted.length > 0 }
  }

  /** Claims due notifications with SKIP LOCKED so two relays never send one twice at once. */
  const claimDueNotifications = async (input: {
    limit: number
    now: Date
    /** Only these channels (the relay claims what it can deliver). */
    channels?: NotificationChannel[]
  }) =>
    db.transaction(async tx => {
      const channelFilter =
        input.channels === undefined
          ? sql``
          : input.channels.length === 0
            ? sql`and false`
            : sql`and channel in (${sql.join(
                input.channels.map(channel => sql`${channel}`),
                sql`, `
              )})`
      const rows = await tx.execute<{ id: number }>(sql`
        select id from notification_outbox
        where status in ('pending', 'failed') and next_attempt_at <= ${ts(input.now)}
          ${channelFilter}
        order by next_attempt_at, id
        limit ${input.limit}
        for update skip locked
      `)
      const ids = [...rows].map(row => row.id)
      if (ids.length === 0) return []
      return tx
        .update(notificationOutbox)
        .set({ status: 'sending', attempts: sql`${notificationOutbox.attempts} + 1` })
        .where(
          sql`${notificationOutbox.id} in (${sql.join(
            ids.map(id => sql`${id}`),
            sql`, `
          )})`
        )
        .returning()
    })

  const markNotificationSent = async (input: {
    id: number
    providerMessageId?: string | null
    now: Date
  }) => {
    await db
      .update(notificationOutbox)
      .set({
        status: 'sent',
        sentAt: input.now,
        providerMessageId: input.providerMessageId ?? null,
        lastErrorCode: null,
      })
      .where(eq(notificationOutbox.id, input.id))
  }

  /** Failed sends retry with exponential backoff; after `maxAttempts` they become dead letters. */
  const markNotificationFailed = async (input: {
    id: number
    errorCode: string
    now: Date
    retryAfterSeconds?: number | null
    maxAttempts?: number
  }) => {
    const [row] = await db
      .select({ attempts: notificationOutbox.attempts })
      .from(notificationOutbox)
      .where(eq(notificationOutbox.id, input.id))
    const attempts = row?.attempts ?? 1
    const dead = attempts >= (input.maxAttempts ?? 8)
    const delay = input.retryAfterSeconds ?? backoffSeconds(attempts)
    await db
      .update(notificationOutbox)
      .set({
        status: dead ? 'dead' : 'failed',
        lastErrorCode: input.errorCode,
        nextAttemptAt: new Date(input.now.getTime() + delay * 1000),
      })
      .where(eq(notificationOutbox.id, input.id))
    return { dead }
  }

  // -------------------------------------------------------------------------
  // Durable job queue (lease based)
  // -------------------------------------------------------------------------

  const enqueueJob = async (input: {
    queue: string
    payload: Record<string, unknown>
    runAt?: Date
    idempotencyKey?: string | null
    maxAttempts?: number
  }) => {
    const inserted = await db
      .insert(jobQueue)
      .values({
        queue: input.queue,
        payload: input.payload,
        runAt: input.runAt ?? new Date(),
        idempotencyKey: input.idempotencyKey ?? null,
        maxAttempts: input.maxAttempts ?? 5,
      })
      .onConflictDoNothing()
      .returning({ id: jobQueue.id })
    return { id: inserted[0]?.id ?? null, created: inserted.length > 0 }
  }

  /**
   * Claims the next due job of `queue` with a lease. A running job whose lease
   * expired (crashed worker) is claimable again, so no job is lost.
   */
  const claimJob = async (input: {
    queue: string
    workerId: string
    leaseSeconds: number
    now: Date
  }) =>
    db.transaction(async tx => {
      const rows = await tx.execute<{ id: number }>(sql`
        select id from job_queue
        where queue = ${input.queue}
          and (
            (status in ('queued', 'failed') and run_at <= ${ts(input.now)})
            or (status = 'running' and locked_until < ${ts(input.now)})
          )
        order by run_at, id
        limit 1
        for update skip locked
      `)
      const [candidate] = [...rows]
      if (!candidate) return null
      const [job] = await tx
        .update(jobQueue)
        .set({
          status: 'running',
          attempts: sql`${jobQueue.attempts} + 1`,
          lockedBy: input.workerId,
          lockedUntil: new Date(input.now.getTime() + input.leaseSeconds * 1000),
        })
        .where(eq(jobQueue.id, candidate.id))
        .returning()
      return job ?? null
    })

  const completeJob = async (input: { id: number; workerId: string; now: Date }) => {
    const updated = await db
      .update(jobQueue)
      .set({ status: 'succeeded', finishedAt: input.now, lockedBy: null, lockedUntil: null })
      .where(and(eq(jobQueue.id, input.id), eq(jobQueue.lockedBy, input.workerId)))
      .returning({ id: jobQueue.id })
    return updated.length > 0
  }

  const failJob = async (input: { id: number; workerId: string; errorCode: string; now: Date }) => {
    const [job] = await db.select().from(jobQueue).where(eq(jobQueue.id, input.id))
    if (!job || job.lockedBy !== input.workerId) return { dead: false, owned: false }
    const dead = job.attempts >= job.maxAttempts
    await db
      .update(jobQueue)
      .set({
        status: dead ? 'dead' : 'failed',
        lastErrorCode: input.errorCode,
        runAt: new Date(input.now.getTime() + backoffSeconds(job.attempts) * 1000),
        lockedBy: null,
        lockedUntil: null,
        finishedAt: dead ? input.now : null,
      })
      .where(eq(jobQueue.id, input.id))
    return { dead, owned: true }
  }

  const queueHealth = async (now: Date) => {
    const rows = await db.execute<{
      queue: string
      status: string
      count: number
      oldest: Date | null
    }>(sql`
      select queue, status, count(*)::int as count, min(run_at) as oldest
      from job_queue
      where status in ('queued', 'running', 'failed', 'dead')
      group by queue, status
      order by queue, status
    `)
    return [...rows].map(row => ({
      queue: row.queue,
      status: row.status,
      count: row.count,
      oldestAgeSeconds: row.oldest
        ? Math.round((now.getTime() - new Date(row.oldest).getTime()) / 1000)
        : null,
    }))
  }

  return {
    recordRule,
    rulesInForce,
    recordRegisterSnapshot,
    recordRegisterCheckFailure,
    registerAsOf,
    upsertVenue,
    listVenues,
    recordStateChange,
    listOpenStateChanges,
    resolveStateChange,
    recordHouseholdProfile,
    householdProfileAsOf,
    recordPolicy,
    policyAsOf,
    appendEpisode,
    verifyEpisodeChain,
    latestEpisode,
    getEpisode,
    getRecommendation,
    listEpisodes,
    adherenceSummary,
    recordNarrative,
    recordOwnerResponse,
    recordFlash,
    transitionFlash,
    listFlashSince,
    enqueueNotification,
    claimDueNotifications,
    markNotificationSent,
    markNotificationFailed,
    enqueueJob,
    claimJob,
    completeJob,
    failJob,
    queueHealth,
  }
}

export type DecisionRepository = ReturnType<typeof createDecisionRepository>
