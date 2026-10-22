import {
  createMemoryGraphReader,
  toEdgeVersions,
  type JournalAssertionRow,
} from '@finance-os/db/graph-projection'
import { canonicalJson } from '@finance-os/db/ledger'
import { assertionKeyOf, type GraphAssertionInput } from '@finance-os/db/research'
import type { DecisionInput, Recommendation } from '@finance-os/finance-engine/decision'
import { createGraphExplorer } from './graph-explorer'
import {
  buildHouseholdAssertions,
  householdFactsFromDecision,
  openManagedStatements,
} from './graph-journal'

/**
 * The demo graph: the fictional decisions of the demo go through the same household statement
 * builder as a real cycle, into an in-memory journal that versions statements like the
 * PostgreSQL one (an identical restatement is a no-op, a change is the next version). No database.
 */

const materialOf = (input: {
  properties?: Record<string, unknown> | null
  objectValue?: unknown
  validTo?: string | null
  status: string
  partition: string
  method: string
  confidence?: number | null
  reviewBy?: string | null
}) =>
  canonicalJson({
    properties: input.properties ?? null,
    objectValue: input.objectValue ?? null,
    validTo: input.validTo ?? null,
    status: input.status,
    partition: input.partition,
    method: input.method,
    confidence: input.confidence ?? null,
    reviewBy: input.reviewBy ?? null,
  })

export const createDemoGraphJournal = () => {
  const rows: JournalAssertionRow[] = []
  const sources: Array<{
    id: string
    sourceKind: string
    title: string
    url: null
    availableAt: Date
  }> = []

  const latestByKey = () => {
    const latest = new Map<string, JournalAssertionRow>()
    for (const row of rows) latest.set(row.assertionKey, row)
    return [...latest.values()]
  }

  const assert = (input: GraphAssertionInput, recordedAt: Date) => {
    const key = assertionKeyOf(input)
    const latest = rows.findLast(row => row.assertionKey === key)
    if (
      latest &&
      materialOf({
        ...latest,
        confidence: latest.confidence === null ? null : Number(latest.confidence),
      }) === materialOf(input)
    ) {
      return
    }
    rows.push({
      id: rows.length + 1,
      assertionKey: key,
      version: (latest?.version ?? 0) + 1,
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
      // The demo household states no provenance beyond its episode.
      availableAt: null,
      extractorVersion: null,
      confidenceMethod: null,
      evidenceId: null,
      // One millisecond apart, in statement order, like successive inserts.
      recordedAt: new Date(recordedAt.getTime() + rows.length),
    })
  }

  /** One decision of the demo, stated like `syncGraphJournal` states a real one. */
  const recordDecision = (input: {
    episodeId: string
    at: Date
    decision: DecisionInput
    recommendations: Recommendation[]
  }) => {
    sources.push({
      id: `decision:${input.episodeId}`,
      sourceKind: 'ledger',
      title: `Décision du ${input.decision.asOf}`,
      url: null,
      availableAt: input.at,
    })
    const assertions = buildHouseholdAssertions(
      householdFactsFromDecision({
        decision: input.decision,
        episodeId: input.episodeId,
        recommendations: input.recommendations.map(recommendation => ({
          id: recommendation.id,
          action: recommendation.action,
          instrumentId: recommendation.instrument?.id ?? null,
          accountId: recommendation.accountId,
        })),
        openStatements: openManagedStatements(
          latestByKey().filter(row => row.partition === 'household')
        ),
      })
    )
    for (const assertion of assertions) assert(assertion, input.at)
  }

  return { recordDecision, rows: () => [...rows], sources: () => [...sources] }
}

export const createDemoGraphExplorer = (input: {
  rows: JournalAssertionRow[]
  sources: Array<{ id: string; sourceKind: string; title: string; url: null; availableAt: Date }>
  now: Date
}) => {
  const edges = toEdgeVersions(input.rows)
  const head = input.rows.at(-1)?.id ?? 0
  return createGraphExplorer({
    mode: 'demo',
    engine: 'memory',
    reader: createMemoryGraphReader({ edges }),
    sources: async ids => input.sources.filter(source => ids.includes(source.id)),
    projectionStatus: async () => ({
      lastAssertionId: head,
      journalHeadId: head,
      lag: 0,
      rebuildRequired: false,
    }),
    latestSnapshot: async () => null,
    now: () => input.now,
  })
}
