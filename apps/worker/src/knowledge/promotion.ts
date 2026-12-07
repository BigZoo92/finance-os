import type { ContradictionVerdict, ModelRouter } from '@finance-os/ai/extraction'
import type { KnowledgeRepository, LiveStatement } from '@finance-os/db/knowledge'
import { sha256Hex } from '@finance-os/db/ledger'
import type { GraphJournalRepository } from '@finance-os/db/research'
import {
  AUTHORITATIVE_METHODS,
  decidePromotion,
  detectContradictions,
  readFingerprint,
  retractionCascade,
  validateAssertion,
  type AssertionMethod,
  type ClaimStatus,
  type ClaimView,
  type ExtractorQuality,
  type PromotionPolicy,
} from '@finance-os/finance-engine/knowledge'

/**
 * Resolution of the research quarantine by deterministic rules
 * (`decidePromotion`): a claim corroborated by independent sources (distinct
 * independence clusters: syndicated, edited or attributed copies of one story
 * are one source; see `independence.ts`), without an
 * open contradiction, from an extractor whose precision on the predicate was
 * measured on a gold set, is promoted; a claim an authoritative statement
 * contradicts is retracted; everything else stays in quarantine. Promotion and
 * retraction are new versions of the claim (history is never edited), and a
 * retraction cascades invalidations over `kg_dependency`.
 *
 * A model may flag a candidate contradiction between two research claims
 * (recorded as a research HYPOTHESIS); it never decides one.
 */

export const PROMOTION_RULE = 'promotion:corroboration-v2'

export type PromotionDeps = {
  knowledge: Pick<
    KnowledgeRepository,
    | 'liveStatements'
    | 'recordContradictions'
    | 'openContradictions'
    | 'recordDependencies'
    | 'dependencies'
    | 'recordInvalidations'
  >
  journal: Pick<GraphJournalRepository, 'assert'>
  now: () => Date
  qualities: readonly ExtractorQuality[]
  policy?: PromotionPolicy
  /** Optional model judge of contradictions between two research claims. */
  router?: Pick<ModelRouter, 'extract'> | null
  requestId?: string
}

const alive = (statement: { status: string }) =>
  statement.status !== 'RETRACTED' && statement.status !== 'OUTDATED'

const measureOf = (properties: Record<string, unknown> | null) => {
  for (const name of ['weight', 'share', 'stake', 'correlation']) {
    const value = properties?.[name]
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return null
}

const entityOf = (type: string, id: string | null) => (id === null ? null : `${type}:${id}`)

export const toClaimView = (statement: LiveStatement): ClaimView => ({
  assertionKey: statement.assertionKey,
  version: statement.version,
  subject: `${statement.subjectType}:${statement.subjectId}`,
  predicate: statement.predicate,
  object: entityOf(statement.objectType, statement.objectId),
  value: measureOf(statement.properties),
  validFrom: statement.validFrom,
  validTo: statement.validTo,
  status: statement.status as ClaimStatus,
  partition: statement.partition,
  method: statement.method as AssertionMethod,
  independenceGroup: statement.independenceGroup,
  episodeId: statement.episodeId,
  sourceKind: statement.sourceKind,
  independence: readFingerprint(statement.independence),
  extractorVersion: statement.extractorVersion,
})

/** The claim restated as a new version (promotion or retraction keeps key and episode). */
const restate = (statement: LiveStatement) => ({
  subjectType: statement.subjectType,
  subjectId: statement.subjectId,
  predicate: statement.predicate,
  objectType: statement.objectType,
  objectId: statement.objectId,
  objectValue: statement.objectValue,
  properties: statement.properties,
  validFrom: statement.validFrom,
  validTo: statement.validTo,
  episodeId: statement.episodeId,
  method: 'llm_extraction' as const,
  extractorVersion: statement.extractorVersion,
  evidenceId: statement.evidenceId,
})

const sameTriple = (left: ClaimView, right: ClaimView) =>
  left.subject === right.subject &&
  left.predicate === right.predicate &&
  left.object === right.object

const pairKey = (left: string, right: string) =>
  left < right ? `${left}|${right}` : `${right}|${left}`

export const runPromotion = async (deps: PromotionDeps) => {
  const now = deps.now()
  const research = (await deps.knowledge.liveStatements({ partition: 'research' })).filter(alive)
  const summary = {
    researchClaims: research.length,
    promoted: 0,
    retracted: 0,
    kept: 0,
    keptReasons: {} as Record<string, number>,
    contradictionsOpened: 0,
    contradictionsResolved: 0,
    flaggedByModel: 0,
    invalidations: 0,
  }

  const subjects = [
    ...new Map(
      research.map(item => [
        `${item.subjectType}:${item.subjectId}`,
        { type: item.subjectType, id: item.subjectId },
      ])
    ).values(),
  ]
  const related =
    subjects.length === 0
      ? []
      : await deps.knowledge.liveStatements({
          subjects,
          predicates: [...new Set(research.map(item => item.predicate))],
        })
  const views = related.map(toClaimView)
  const byKey = new Map(related.map(statement => [statement.assertionKey, statement]))

  // Contradictions among live statements: new ones opened, vanished ones resolved.
  const contradictions = detectContradictions(views)
  const detected = new Set(contradictions.map(item => pairKey(item.left, item.right)))
  // An open contradiction is resolved once a side is no longer live (retracted, outdated), or
  // when both sides were re-examined here and no longer conflict.
  const relatedKeys = new Set(related.map(item => item.assertionKey))
  const open = await deps.knowledge.openContradictions()
  const openKeys = [...new Set(open.flatMap(item => [item.leftKey, item.rightKey]))]
  const liveOpenKeys = new Set(
    (openKeys.length === 0 ? [] : await deps.knowledge.liveStatements({ assertionKeys: openKeys }))
      .filter(alive)
      .map(item => item.assertionKey)
  )
  const resolved = open.filter(
    item =>
      !detected.has(pairKey(item.leftKey, item.rightKey)) &&
      (!liveOpenKeys.has(item.leftKey) ||
        !liveOpenKeys.has(item.rightKey) ||
        (relatedKeys.has(item.leftKey) && relatedKeys.has(item.rightKey)))
  )
  const opened = await deps.knowledge.recordContradictions(
    contradictions.map(item => ({
      leftKey: item.left,
      rightKey: item.right,
      subject: item.subject,
      predicate: item.predicate,
      rule: item.rule,
      detail: item.detail,
      state: 'open' as const,
    })),
    now
  )
  const closed = await deps.knowledge.recordContradictions(
    resolved.map(item => ({
      ...item,
      state: 'resolved' as const,
      resolution:
        liveOpenKeys.has(item.leftKey) && liveOpenKeys.has(item.rightKey)
          ? 'no longer in conflict'
          : 'a side is no longer live',
    })),
    now
  )
  summary.contradictionsOpened = opened.recorded
  summary.contradictionsResolved = closed.recorded

  for (const statement of research) {
    const claim = toClaimView(statement)
    const corroborating = views.filter(
      view => view.assertionKey !== claim.assertionKey && sameTriple(view, claim)
    )
    const authoritative = views.filter(
      view =>
        view.subject === claim.subject &&
        view.predicate === claim.predicate &&
        view.partition !== 'research' &&
        AUTHORITATIVE_METHODS.includes(view.method)
    )
    const verdict = decidePromotion({
      claim,
      corroborating,
      contradictions,
      authoritative,
      quality: deps.qualities,
      ...(deps.policy ? { policy: deps.policy } : {}),
    })
    if (verdict.action === 'retract') {
      await deps.journal.assert({
        ...restate(statement),
        partition: 'research',
        status: 'RETRACTED',
      })
      summary.retracted += 1
      continue
    }
    if (verdict.action === 'promote') {
      // One world statement per triple: the earliest public claim represents the corroborating set.
      const alreadyInWorld = corroborating.some(view => view.partition === 'world' && alive(view))
      const candidates = [
        statement,
        ...corroborating
          .filter(view => view.partition === 'research')
          .map(view => byKey.get(view.assertionKey)),
      ]
        .filter((item): item is LiveStatement => item !== undefined)
        .sort(
          (left, right) =>
            left.publicFrom.getTime() - right.publicFrom.getTime() ||
            (left.assertionKey < right.assertionKey ? -1 : 1)
        )
      if (!alreadyInWorld && candidates[0]?.assertionKey === statement.assertionKey) {
        await deps.journal.assert({
          ...restate(statement),
          partition: 'world',
          status: 'VERIFIED_FACT',
          confidenceMethod: PROMOTION_RULE,
        })
        await deps.knowledge.recordDependencies(
          corroborating
            .filter(view => view.partition === 'research')
            .map(view => ({
              dependentKind: 'assertion' as const,
              dependentId: statement.assertionKey,
              assertionKey: view.assertionKey,
            }))
        )
        summary.promoted += 1
        continue
      }
    }
    summary.kept += 1
    const reason =
      verdict.action === 'promote' ? 'corroborates an already promoted statement' : verdict.reason
    summary.keptReasons[reason] = (summary.keptReasons[reason] ?? 0) + 1
  }

  // A model may flag (never decide) a contradiction between two research claims.
  if (deps.router) {
    for (const item of contradictions) {
      const left = byKey.get(item.left)
      const right = byKey.get(item.right)
      if (!left || !right || left.partition !== 'research' || right.partition !== 'research')
        continue
      const text = [
        `Statement A: ${left.subjectType} ${left.subjectId} ${left.predicate} ${left.objectType} ${left.objectId}`,
        `Statement B: ${right.subjectType} ${right.subjectId} ${right.predicate} ${right.objectType} ${right.objectId}`,
        `Rule detail: ${item.detail}`,
      ].join('\n')
      const outcome = await deps.router.extract<ContradictionVerdict>(
        'contradiction',
        { sha256: sha256Hex(text), kind: 'claim_pair', text },
        { requestId: deps.requestId ?? 'knowledge-promotion' }
      )
      if (outcome.status !== 'ok' || outcome.output.verdict !== 'contradicts') continue
      const flag = {
        subjectType: 'Claim',
        subjectId: item.left,
        predicate: 'CONTRADICTS',
        objectType: 'Claim',
        objectId: item.right,
        properties: { rationale: outcome.output.rationale, model: outcome.modelId },
        status: 'HYPOTHESIS' as const,
        partition: 'research' as const,
        episodeId: left.episodeId,
        method: 'llm_extraction' as const,
        extractorVersion: outcome.extractorVersion,
        confidenceMethod: `extraction:${outcome.tier}`,
      }
      if (validateAssertion({ ...flag, objectType: 'Claim' }).length > 0) continue
      if ((await deps.journal.assert(flag)).created) summary.flaggedByModel += 1
    }
  }

  // Cascade every live retraction over the recorded dependencies (idempotent per cause version).
  const retracted = await deps.knowledge.liveStatements({ statuses: ['RETRACTED'] })
  const versionOf = new Map(retracted.map(item => [item.assertionKey, item.version]))
  const invalidations = retractionCascade(
    retracted.map(item => item.assertionKey),
    await deps.knowledge.dependencies()
  )
  const recorded = await deps.knowledge.recordInvalidations(
    invalidations.map(item => ({
      dependentKind: item.dependentKind,
      dependentId: item.dependentId,
      causeAssertionKey: item.causeAssertionKey,
      causeVersion: versionOf.get(item.causeAssertionKey) ?? 0,
      path: item.path,
      reason: 'a statement it depends on was retracted',
    })),
    now
  )
  summary.invalidations = recorded.created
  return summary
}
