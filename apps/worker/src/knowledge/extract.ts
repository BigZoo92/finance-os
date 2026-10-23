import type {
  ExtractedClaim,
  ExtractedGuidanceChange,
  ExtractedMention,
  ExtractionOutcome,
  ModelRouter,
  Sec8kClassification,
} from '@finance-os/ai/extraction'
import { SEC_8K_EXTRACTOR_VERSION } from '@finance-os/ai/extraction'
import type { KnowledgeRepository } from '@finance-os/db/knowledge'
import { canonicalJson, sha256Hex } from '@finance-os/db/ledger'
import type { GraphAssertionInput, GraphJournalRepository } from '@finance-os/db/research'
import {
  normaliseName,
  PREDICATES,
  resolveMention,
  validateAssertion,
  type EntityRecord,
  type IdentifierScheme,
} from '@finance-os/finance-engine/knowledge'
import type { CapturedFiling, CapturedNews } from './capture'

/**
 * Extraction: deterministic first, models second.
 *
 * - SEC filings: the 8-K items metadata (and the form of periodic reports)
 *   become `Event -AFFECTS-> registrant` statements, method `parser`, straight
 *   into `world` (a primary source read without interpretation).
 * - News: model tasks (claims, supply-chain relations, guidance changes) run
 *   through the router; every mention is resolved against the entity registry
 *   (ambiguous or conflicting ones are quarantined and recorded), and each
 *   claim enters `research` as REPORTED_CLAIM with its evidence span. Without
 *   a configured model the tasks return `not_configured` and nothing is
 *   written.
 */

export const RESOLVER_VERSION = 'resolve-mention-v1'

export type ExtractionDeps = {
  router: Pick<ModelRouter, 'extract'>
  knowledge: Pick<
    KnowledgeRepository,
    | 'entitiesForResolution'
    | 'upsertEntities'
    | 'addAliases'
    | 'recordEvidence'
    | 'recordMentionResolutions'
  >
  journal: Pick<GraphJournalRepository, 'assert' | 'latestVersionOf'>
  requestId: string
}

const PERIODIC_REPORTS: Readonly<Record<string, { type: string; label: string }>> = {
  '10-K': { type: 'annual_report', label: 'Annual report (Form 10-K)' },
  '10-K/A': { type: 'annual_report', label: 'Annual report amendment (Form 10-K/A)' },
  '10-Q': { type: 'quarterly_report', label: 'Quarterly report (Form 10-Q)' },
  '10-Q/A': { type: 'quarterly_report', label: 'Quarterly report amendment (Form 10-Q/A)' },
}

/** Events of captured filings, written to `world` with method `parser`. */
export const extractFilingEvents = async (
  deps: ExtractionDeps,
  filings: readonly CapturedFiling[]
) => {
  let events = 0
  let created = 0
  let unknownItems = 0
  for (const captured of filings) {
    const { filing } = captured
    const outcome = await deps.router.extract<Sec8kClassification>(
      'sec_8k_events',
      {
        sha256: captured.sha256,
        kind: 'sec_filing',
        text: `${filing.form} items ${filing.items}`,
        fields: { form: filing.form, items: filing.items },
      },
      { requestId: deps.requestId }
    )
    const periodic = PERIODIC_REPORTS[filing.form]
    const found =
      outcome.status === 'ok' && outcome.output.currentReport
        ? outcome.output.events.map(event => ({
            id: `event:sec:${filing.accessionNumber}:${event.item}`,
            type: event.type,
            label: event.label,
            item: event.item as string | null,
            legacy: event.legacy,
          }))
        : periodic
          ? [
              {
                id: `event:sec:${filing.accessionNumber}`,
                type: periodic.type,
                label: periodic.label,
                item: null,
                legacy: false,
              },
            ]
          : []
    if (outcome.status === 'ok') unknownItems += outcome.output.unknownItems.length
    for (const event of found) {
      events += 1
      const statement = {
        subjectType: 'Event',
        subjectId: event.id,
        predicate: 'AFFECTS',
        objectType: 'LegalEntity',
        objectId: `cik:${filing.cik}`,
        properties: {
          name: `${event.label} (${filing.form} ${filing.filingDate})`,
          eventType: event.type,
          item: event.item,
          form: filing.form,
          accessionNumber: filing.accessionNumber,
          filingDate: filing.filingDate,
          reportDate: filing.reportDate,
          amendment: filing.form.endsWith('/A'),
          legacyItem: event.legacy,
        },
        // Valid from the date of the earliest event reported, else the filing date.
        validFrom: filing.reportDate ?? filing.filingDate,
        status: 'AUTHORITATIVE_FACT',
        partition: 'world',
        episodeId: captured.episodeId,
        method: 'parser',
        extractorVersion: SEC_8K_EXTRACTOR_VERSION,
        confidenceMethod: 'parser:sec-edgar-metadata',
      } satisfies GraphAssertionInput
      // A filing re-captured with a changed record (a corrected acceptance time) is a new
      // episode: the event is restated on it with its own public time, a new version, so the
      // correction reaches the graph (the earlier version stays in history). Once a version
      // carries a public time, later runs carry the same one.
      const current = await deps.journal.latestVersionOf(statement)
      const restate =
        current !== null &&
        (current.episodeId !== captured.episodeId || current.availableAt !== null)
      const result = await deps.journal.assert(
        restate ? { ...statement, availableAt: new Date(filing.availableAt) } : statement
      )
      if (result.created) created += 1
    }
  }
  return { filings: filings.length, events, created, unknownItems }
}

const mentionEntityId = (mention: ExtractedMention) =>
  `mention:${mention.type}:${sha256Hex(normaliseName(mention.name)).slice(0, 16)}`

/**
 * Resolves model mentions against the entity registry. A strong identifier or
 * a clearly leading name matches; an unknown mention becomes a new registry
 * entry (proposed by the model, never merged into an existing one); an
 * ambiguous or conflicting mention is quarantined. Every outcome is recorded.
 */
export const createMentionResolver = (deps: Pick<ExtractionDeps, 'knowledge'>) => {
  const registry = new Map<string, EntityRecord[]>()
  const entitiesOf = async (type: string) => {
    const cached = registry.get(type)
    if (cached) return cached
    const loaded = (await deps.knowledge.entitiesForResolution(type)).map(entity => ({
      ...entity,
      identifiers: entity.identifiers.map(identifier => ({
        scheme: identifier.scheme as IdentifierScheme,
        value: identifier.value,
      })),
    }))
    registry.set(type, loaded)
    return loaded
  }

  return async (
    mention: ExtractedMention,
    context: { episodeId: string; evidenceId: string; extractorVersion: string }
  ) => {
    const entities = await entitiesOf(mention.type)
    const resolution = resolveMention(mention, entities)
    const base = {
      episodeId: context.episodeId,
      evidenceId: context.evidenceId,
      mentionType: mention.type,
      mentionName: mention.name,
      identifiers: mention.identifiers,
      extractorVersion: context.extractorVersion,
      resolverVersion: RESOLVER_VERSION,
    }
    if (resolution.kind === 'matched') {
      await deps.knowledge.recordMentionResolutions([
        {
          ...base,
          resolution: 'matched',
          entityId: resolution.entityId,
          candidates: [],
          reason: resolution.method,
        },
      ])
      return resolution.entityId
    }
    if (resolution.kind === 'new' && normaliseName(mention.name).length > 0) {
      const id = mentionEntityId(mention)
      const source = `llm_mention:${context.extractorVersion}`
      await deps.knowledge.upsertEntities([{ id, type: mention.type, name: mention.name, source }])
      await deps.knowledge.addAliases(
        mention.identifiers.map(identifier => ({ entityId: id, ...identifier, source }))
      )
      entities.push({
        id,
        type: mention.type,
        names: [mention.name],
        identifiers: [...mention.identifiers],
      })
      await deps.knowledge.recordMentionResolutions([
        { ...base, resolution: 'new', entityId: id, candidates: [], reason: resolution.reason },
      ])
      return id
    }
    await deps.knowledge.recordMentionResolutions([
      {
        ...base,
        resolution: resolution.kind === 'conflict' ? 'conflict' : 'ambiguous',
        candidates:
          resolution.kind === 'ambiguous'
            ? resolution.candidates
            : resolution.kind === 'conflict'
              ? resolution.candidates.map(entityId => ({ entityId, score: 1 }))
              : [],
        reason: resolution.reason,
      },
    ])
    return null
  }
}

export type NewsExtractionTask = 'claims' | 'supply_chain' | 'guidance_change'

export type ExtractionCounters = {
  calls: number
  ok: number
  notConfigured: number
  budgetBlocked: number
  failed: number
  invalid: number
  claimsWritten: number
  /** Claims left untouched because their statement was already promoted or retracted. */
  settled: number
  quarantined: number
  rejected: number
}

const emptyCounters = (): ExtractionCounters => ({
  calls: 0,
  ok: 0,
  notConfigured: 0,
  budgetBlocked: 0,
  failed: 0,
  invalid: 0,
  claimsWritten: 0,
  settled: 0,
  quarantined: 0,
  rejected: 0,
})

/** Model claims from news episodes, into the `research` quarantine only. */
export const extractNewsClaims = async (
  deps: ExtractionDeps & { tasks: readonly NewsExtractionTask[] },
  news: readonly CapturedNews[]
) => {
  const counters = emptyCounters()
  const resolve = createMentionResolver(deps)

  /**
   * A claim promoted to `world` or retracted is settled: reading its source again (news is
   * re-read for 48 hours) must not demote it back into the research quarantine.
   */
  const assertUnlessSettled = async (input: GraphAssertionInput) => {
    const current = await deps.journal.latestVersionOf(input)
    if (current && (current.partition !== 'research' || current.status === 'RETRACTED')) {
      counters.settled += 1
      return { created: false }
    }
    return deps.journal.assert(input)
  }

  const evidenceOf = (episodeId: string, span: { quote: string; start: number; end: number }) =>
    deps.knowledge.recordEvidence({
      episodeId,
      locator: `chars:${span.start}-${span.end}`,
      spanStart: span.start,
      spanEnd: span.end,
      quote: span.quote,
    })

  const writeClaim = async (
    claim: ExtractedClaim,
    context: { episodeId: string; extractorVersion: string; tier: string; modelId: string }
  ) => {
    const evidenceId = await evidenceOf(context.episodeId, claim.evidence)
    const resolutionContext = {
      episodeId: context.episodeId,
      evidenceId,
      extractorVersion: context.extractorVersion,
    }
    const subjectId = await resolve(claim.subject, resolutionContext)
    const objectId = await resolve(claim.object, resolutionContext)
    if (!subjectId || !objectId) {
      counters.quarantined += 1
      return
    }
    const violations = validateAssertion({
      subjectType: claim.subject.type,
      predicate: claim.predicate,
      objectType: claim.object.type,
      partition: 'research',
      method: 'llm_extraction',
      status: 'REPORTED_CLAIM',
    })
    if (violations.length > 0) {
      counters.rejected += 1
      return
    }
    const measure = PREDICATES[claim.predicate]?.measure
    const result = await assertUnlessSettled({
      subjectType: claim.subject.type,
      subjectId,
      predicate: claim.predicate,
      objectType: claim.object.type,
      objectId,
      properties: {
        ...(measure && claim.value !== null ? { [measure]: claim.value } : {}),
        subjectMention: claim.subject.name,
        objectMention: claim.object.name,
        model: context.modelId,
      },
      status: 'REPORTED_CLAIM',
      partition: 'research',
      episodeId: context.episodeId,
      method: 'llm_extraction',
      extractorVersion: context.extractorVersion,
      confidenceMethod: `extraction:${context.tier}`,
      evidenceId,
    })
    if (result.created) counters.claimsWritten += 1
  }

  const writeGuidance = async (
    change: ExtractedGuidanceChange,
    context: { episodeId: string; extractorVersion: string; tier: string; modelId: string }
  ) => {
    const evidenceId = await evidenceOf(context.episodeId, change.evidence)
    const entityId = await resolve(change.entity, {
      episodeId: context.episodeId,
      evidenceId,
      extractorVersion: context.extractorVersion,
    })
    if (!entityId) {
      counters.quarantined += 1
      return
    }
    if (
      validateAssertion({
        subjectType: 'Event',
        predicate: 'AFFECTS',
        objectType: change.entity.type,
        partition: 'research',
        method: 'llm_extraction',
        status: 'REPORTED_CLAIM',
      }).length > 0
    ) {
      counters.rejected += 1
      return
    }
    const eventId = `event:guidance:${sha256Hex(
      canonicalJson([context.episodeId, entityId, change.metric, change.direction, change.period])
    ).slice(0, 24)}`
    const result = await assertUnlessSettled({
      subjectType: 'Event',
      subjectId: eventId,
      predicate: 'AFFECTS',
      objectType: change.entity.type,
      objectId: entityId,
      properties: {
        name: `${change.metric} guidance ${change.direction}`,
        eventType: 'guidance_change',
        metric: change.metric,
        direction: change.direction,
        period: change.period,
        model: context.modelId,
      },
      status: 'REPORTED_CLAIM',
      partition: 'research',
      episodeId: context.episodeId,
      method: 'llm_extraction',
      extractorVersion: context.extractorVersion,
      confidenceMethod: `extraction:${context.tier}`,
      evidenceId,
    })
    if (result.created) counters.claimsWritten += 1
  }

  const count = (outcome: ExtractionOutcome<unknown>) => {
    counters.calls += 1
    if (outcome.status === 'ok') counters.ok += 1
    else if (outcome.status === 'not_configured') counters.notConfigured += 1
    else if (outcome.status === 'budget_blocked') counters.budgetBlocked += 1
    else if (outcome.status === 'failed') counters.failed += 1
    else counters.invalid += 1
  }

  for (const item of news) {
    const document = { sha256: item.sha256, kind: 'news' as const, text: item.text }
    for (const task of deps.tasks) {
      const outcome = await deps.router.extract<{
        claims?: ExtractedClaim[]
        relations?: ExtractedClaim[]
        changes?: ExtractedGuidanceChange[]
      }>(task, document, { requestId: deps.requestId })
      count(outcome)
      if (outcome.status !== 'ok') continue
      const context = {
        episodeId: item.episodeId,
        extractorVersion: outcome.extractorVersion,
        tier: outcome.tier,
        modelId: outcome.modelId,
      }
      counters.rejected += outcome.rejected.length
      for (const claim of [...(outcome.output.claims ?? []), ...(outcome.output.relations ?? [])]) {
        await writeClaim(claim, context)
      }
      for (const change of outcome.output.changes ?? []) await writeGuidance(change, context)
    }
  }
  return counters
}
