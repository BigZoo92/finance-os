import {
  assessIndependence,
  primaryFingerprint,
  type IndependenceSource,
  type SourceFingerprint,
} from './independence'
import {
  AUTHORITATIVE_METHODS,
  PREDICATES,
  type AssertionMethod,
  type GraphPartitionName,
} from './ontology'

/**
 * Claim life cycle: capture → raw episode → extraction → resolution → claim
 * (research) → contradiction detection → verification → promotion or
 * retraction → projection. These rules are deterministic and pure; the
 * repository applies their verdicts as new assertion versions, so history is
 * never rewritten.
 */

export type ClaimStatus =
  | 'AUTHORITATIVE_FACT'
  | 'VERIFIED_FACT'
  | 'REPORTED_CLAIM'
  | 'HYPOTHESIS'
  | 'RETRACTED'
  | 'OUTDATED'

export type ClaimView = {
  readonly assertionKey: string
  readonly version: number
  readonly subject: string
  readonly predicate: string
  readonly object: string | null
  readonly value: number | null
  readonly validFrom: string | null
  readonly validTo: string | null
  readonly status: ClaimStatus
  readonly partition: GraphPartitionName
  readonly method: AssertionMethod
  /** Independence group of the source episode (same group = same cluster). */
  readonly independenceGroup: string
  /** The source episode: claims read in one episode are one source. */
  readonly episodeId: string
  /** Kind of the source episode (`news`, `document`, `register`, ...). */
  readonly sourceKind: string
  /**
   * Independence fingerprint of the source episode (`independence.ts`). A news source without
   * one is unassessed and never counts as independent; another kind falls back to its group.
   */
  readonly independence: SourceFingerprint | null
  readonly extractorVersion: string | null
}

/** The source of a claim as independence clustering reads it. */
export const independenceSourceOf = (claim: ClaimView): IndependenceSource => ({
  id: claim.episodeId,
  group: claim.independenceGroup,
  fingerprint:
    claim.independence ??
    (claim.sourceKind === 'news'
      ? null
      : primaryFingerprint(claim.independenceGroup, {
          secFiling: claim.independenceGroup.startsWith('sec:'),
        })),
})

export type Contradiction = {
  readonly left: string
  readonly right: string
  readonly predicate: string
  readonly subject: string
  readonly rule: 'functional_conflict' | 'measure_conflict'
  readonly detail: string
}

const overlaps = (a: ClaimView, b: ClaimView) =>
  (a.validTo === null || b.validFrom === null || b.validFrom < a.validTo) &&
  (b.validTo === null || a.validFrom === null || a.validFrom < b.validTo)

const alive = (claim: ClaimView) => claim.status !== 'RETRACTED' && claim.status !== 'OUTDATED'

/**
 * Contradictions among live statements: a functional predicate with two
 * different objects over overlapping validity, or the same measured relation
 * whose values differ by more than `relativeTolerance`.
 */
export const detectContradictions = (
  claims: readonly ClaimView[],
  relativeTolerance = 0.2
): Contradiction[] => {
  const result: Contradiction[] = []
  const bySubjectPredicate = new Map<string, ClaimView[]>()
  for (const claim of claims.filter(alive)) {
    const key = `${claim.subject}|${claim.predicate}`
    bySubjectPredicate.set(key, [...(bySubjectPredicate.get(key) ?? []), claim])
  }
  for (const group of bySubjectPredicate.values()) {
    const spec = PREDICATES[group[0]?.predicate ?? '']
    if (!spec) continue
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const a = group[i] as ClaimView
        const b = group[j] as ClaimView
        if (!overlaps(a, b)) continue
        if (spec.functional && a.object !== b.object) {
          result.push({
            left: a.assertionKey,
            right: b.assertionKey,
            predicate: a.predicate,
            subject: a.subject,
            rule: 'functional_conflict',
            detail: `${a.object} ≠ ${b.object}`,
          })
        } else if (spec.measure && a.object === b.object && a.value !== null && b.value !== null) {
          const scale = Math.max(Math.abs(a.value), Math.abs(b.value), 1e-12)
          if (Math.abs(a.value - b.value) / scale > relativeTolerance) {
            result.push({
              left: a.assertionKey,
              right: b.assertionKey,
              predicate: a.predicate,
              subject: a.subject,
              rule: 'measure_conflict',
              detail: `${spec.measure} ${a.value} vs ${b.value}`,
            })
          }
        }
      }
    }
  }
  return result
}

/** Measured precision of an extractor on a predicate (gold set), required before any promotion. */
export type ExtractorQuality = {
  readonly extractorVersion: string
  readonly predicate: string
  readonly precision: number
  readonly sampleSize: number
}

export type PromotionPolicy = {
  readonly minIndependentGroups: number
  readonly minExtractorPrecision: number
  readonly minGoldSamples: number
}

export const DEFAULT_PROMOTION_POLICY: PromotionPolicy = {
  minIndependentGroups: 2,
  minExtractorPrecision: 0.9,
  minGoldSamples: 30,
}

export type PromotionVerdict =
  | { action: 'promote'; status: 'VERIFIED_FACT'; reason: string }
  | { action: 'retract'; reason: string }
  | { action: 'keep'; reason: string }

/**
 * Decides the fate of a research claim. A claim is promoted to `world` only if
 * it is corroborated by independent sources, uncontradicted, and its
 * extractor has a measured precision on this predicate; it is retracted when
 * an authoritative live statement contradicts it. Otherwise it stays in
 * quarantine.
 */
export const decidePromotion = ({
  claim,
  corroborating,
  contradictions,
  authoritative,
  quality,
  policy = DEFAULT_PROMOTION_POLICY,
}: {
  readonly claim: ClaimView
  /** Live claims with the same subject, predicate and object (any partition). */
  readonly corroborating: readonly ClaimView[]
  readonly contradictions: readonly Contradiction[]
  /** Live authoritative statements on the same subject and predicate. */
  readonly authoritative: readonly ClaimView[]
  readonly quality: readonly ExtractorQuality[]
  readonly policy?: PromotionPolicy
}): PromotionVerdict => {
  if (!alive(claim)) return { action: 'keep', reason: 'claim is not live' }
  if (claim.partition !== 'research') return { action: 'keep', reason: 'not a research claim' }
  const spec = PREDICATES[claim.predicate]
  const overruled = authoritative.find(
    statement =>
      AUTHORITATIVE_METHODS.includes(statement.method) &&
      overlaps(statement, claim) &&
      spec?.functional === true &&
      statement.object !== claim.object
  )
  if (overruled) {
    return {
      action: 'retract',
      reason: `contredit par une source faisant foi (${overruled.method})`,
    }
  }
  const open = contradictions.filter(
    item => item.left === claim.assertionKey || item.right === claim.assertionKey
  )
  if (open.length > 0)
    return { action: 'keep', reason: `${open.length} contradiction(s) ouverte(s)` }
  // Independent clusters, not domains: syndicated, near-duplicate and attributed copies of one
  // story are one source; unassessed news and unresolved aggregator items count for nothing.
  const independence = assessIndependence(
    [claim, ...corroborating.filter(alive)].map(independenceSourceOf)
  )
  if (independence.clusters < policy.minIndependentGroups) {
    const notes = [
      independence.links.length > 0 ? 'reprises fusionnées' : null,
      independence.excluded.length > 0 ? 'sources non évaluables écartées' : null,
    ].filter(Boolean)
    return {
      action: 'keep',
      reason: `${independence.clusters} source(s) indépendante(s), ${policy.minIndependentGroups} requises${notes.length > 0 ? ` (${notes.join(', ')})` : ''}`,
    }
  }
  if (claim.method === 'llm_extraction') {
    const measured = quality.find(
      item => item.extractorVersion === claim.extractorVersion && item.predicate === claim.predicate
    )
    if (!measured || measured.sampleSize < policy.minGoldSamples) {
      return { action: 'keep', reason: 'précision de l’extracteur non mesurée sur ce prédicat' }
    }
    if (measured.precision < policy.minExtractorPrecision) {
      return {
        action: 'keep',
        reason: `précision ${measured.precision.toFixed(2)} < ${policy.minExtractorPrecision}`,
      }
    }
  }
  return {
    action: 'promote',
    status: 'VERIFIED_FACT',
    reason: `${independence.clusters} sources indépendantes, aucune contradiction`,
  }
}

export type Dependency = {
  readonly dependentKind:
    | 'thesis'
    | 'assumption'
    | 'forecast'
    | 'decision_episode'
    | 'analysis'
    | 'assertion'
  readonly dependentId: string
  readonly assertionKey: string
}

export type Invalidation = {
  readonly dependentKind: Dependency['dependentKind']
  readonly dependentId: string
  readonly causeAssertionKey: string
  /** Chain of keys from the retracted statement to this dependent. */
  readonly path: readonly string[]
}

/**
 * Everything that transitively depends on retracted statements. Dependents of
 * kind `assertion` propagate further (a derived statement depends on its
 * premises); decision episodes are flagged, never edited.
 */
export const retractionCascade = (
  retractedKeys: readonly string[],
  dependencies: readonly Dependency[]
): Invalidation[] => {
  const byAssertion = new Map<string, Dependency[]>()
  for (const dependency of dependencies) {
    byAssertion.set(dependency.assertionKey, [
      ...(byAssertion.get(dependency.assertionKey) ?? []),
      dependency,
    ])
  }
  const result: Invalidation[] = []
  const seen = new Set<string>()
  const queue = retractedKeys.map(key => ({ key, cause: key, path: [key] }))
  while (queue.length > 0) {
    const { key, cause, path } = queue.shift() as { key: string; cause: string; path: string[] }
    for (const dependency of byAssertion.get(key) ?? []) {
      const id = `${dependency.dependentKind}:${dependency.dependentId}`
      if (seen.has(id)) continue
      seen.add(id)
      const dependentPath = [...path, id]
      result.push({
        dependentKind: dependency.dependentKind,
        dependentId: dependency.dependentId,
        causeAssertionKey: cause,
        path: dependentPath,
      })
      if (dependency.dependentKind === 'assertion') {
        queue.push({ key: dependency.dependentId, cause, path: dependentPath })
      }
    }
  }
  return result
}
