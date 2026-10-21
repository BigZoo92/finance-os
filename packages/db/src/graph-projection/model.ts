import type { EpistemicStatus, GraphPartition, graphAssertion } from '../schema/graph'

/*
 * The graph as projected: one edge per assertion version, bitemporal.
 * - Transaction time: `recordedFrom` is when the journal recorded the version, `recordedTo` when
 *   the next version of the same statement replaced it (open while it is the latest).
 * - Valid time: `validFrom`/`validTo` (calendar days, end exclusive) as the statement says.
 * A question "as known at T" keeps the versions known at T and valid on T's UTC day; a RETRACTED
 * statement is never valid. The same rules run in Cypher (the serving graph) and here (the
 * in-memory reference used by the demo and by the projection parity tests).
 */

export type JournalAssertionRow = typeof graphAssertion.$inferSelect

export type GraphEntityRef = { type: string; id: string }

export type GraphEdgeVersion = {
  assertionId: number
  assertionKey: string
  version: number
  predicate: string
  subject: GraphEntityRef
  object: GraphEntityRef
  status: EpistemicStatus
  partition: GraphPartition
  episodeId: string
  method: string
  confidence: number | null
  validFrom: string | null
  validTo: string | null
  recordedFrom: string
  recordedTo: string | null
  properties: Record<string, unknown> | null
}

export const entityKey = (ref: GraphEntityRef) => `${ref.type}:${ref.id}`

/** Plain code-point order, the order Cypher's ORDER BY uses for strings (not locale rules). */
export const byCodePoint = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0

/** Relationship types are code-controlled predicates; anything else is refused before Cypher. */
export const PREDICATE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/

/** Edge versions of journal rows, each closed by the next version of the same statement. */
export const toEdgeVersions = (rows: readonly JournalAssertionRow[]): GraphEdgeVersion[] => {
  const nextRecordedAt = new Map<string, Date>()
  const byKey = new Map<string, JournalAssertionRow[]>()
  for (const row of rows) byKey.set(row.assertionKey, [...(byKey.get(row.assertionKey) ?? []), row])
  for (const versions of byKey.values()) {
    const ordered = versions.toSorted((left, right) => left.version - right.version)
    for (const [index, row] of ordered.entries()) {
      const next = ordered[index + 1]
      if (next) nextRecordedAt.set(`${row.assertionKey}#${row.version}`, next.recordedAt)
    }
  }
  return rows
    .filter(row => row.objectId !== null)
    .map(row => ({
      assertionId: row.id,
      assertionKey: row.assertionKey,
      version: row.version,
      predicate: row.predicate,
      subject: { type: row.subjectType, id: row.subjectId },
      object: { type: row.objectType, id: row.objectId ?? '' },
      status: row.status,
      partition: row.partition,
      episodeId: row.episodeId,
      method: row.method,
      confidence: row.confidence === null ? null : Number(row.confidence),
      validFrom: row.validFrom,
      validTo: row.validTo,
      recordedFrom: row.recordedAt.toISOString(),
      recordedTo: nextRecordedAt.get(`${row.assertionKey}#${row.version}`)?.toISOString() ?? null,
      properties: row.properties,
    }))
    .toSorted((left, right) => left.assertionId - right.assertionId)
}

export const utcDay = (instant: Date) => instant.toISOString().slice(0, 10)

export const isKnownAt = (edge: GraphEdgeVersion, knownAt: Date) =>
  Date.parse(edge.recordedFrom) <= knownAt.getTime() &&
  (edge.recordedTo === null || Date.parse(edge.recordedTo) > knownAt.getTime())

export const isValidOn = (edge: GraphEdgeVersion, day: string) =>
  edge.status !== 'RETRACTED' &&
  (edge.validFrom === null || edge.validFrom <= day) &&
  (edge.validTo === null || edge.validTo > day)

/**
 * A version as it looked at `knownAt`: a replacement recorded later did not exist yet, so its
 * closing instant is not shown (it would reveal what was learnt after `knownAt`).
 */
export const asKnownAt = (edge: GraphEdgeVersion, knownAt: Date): GraphEdgeVersion =>
  edge.recordedTo !== null && Date.parse(edge.recordedTo) > knownAt.getTime()
    ? { ...edge, recordedTo: null }
    : edge

/** The statements that hold "as known at" an instant, on that instant's UTC day. */
export const edgesAsKnownAt = (edges: readonly GraphEdgeVersion[], knownAt: Date) => {
  const day = utcDay(knownAt)
  return edges.filter(edge => isKnownAt(edge, knownAt) && isValidOn(edge, day))
}

// ---------------------------------------------------------------------------
// Household exposure
// ---------------------------------------------------------------------------

export type HouseholdExposure = {
  knownAt: string
  day: string
  accounts: Array<{
    id: string
    name: string | null
    wrapper: string | null
    venue: {
      id: string
      name: string | null
      authorization: string | null
      evidenceStatus: EpistemicStatus | null
    } | null
    holdings: Array<{
      instrumentId: string
      name: string | null
      quantity: string | null
      assetClass: string | null
      classificationStatus: EpistemicStatus | null
    }>
  }>
  /** Venues not known to be authorised, with the accounts and holdings that depend on them. */
  venuesAtRisk: VenueAtRisk[]
  /** Held instruments whose class is missing or still a hypothesis. */
  unclassifiedInstrumentIds: string[]
  statementCount: number
}

export type VenueAtRisk = {
  venueId: string
  authorization: string
  accountIds: string[]
  instrumentIds: string[]
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : null)

const sortedUnique = (values: Iterable<string>) => [...new Set(values)].toSorted()

/**
 * Venues whose authorisation is anything but `authorized`, reached through custody and holdings. A
 * venue with no authorisation statement counts as `unknown`: never presumed authorised.
 */
export const venuesAtRiskOf = (edges: readonly GraphEdgeVersion[]): VenueAtRisk[] => {
  const authorization = new Map<string, string>()
  for (const edge of edges) {
    if (edge.predicate === 'HAS_AUTHORIZATION') authorization.set(edge.subject.id, edge.object.id)
  }
  const byVenue = new Map<string, { accounts: Set<string>; instruments: Set<string> }>()
  for (const custody of edges.filter(edge => edge.predicate === 'CUSTODIED_AT')) {
    const status = authorization.get(custody.object.id) ?? 'unknown'
    if (status === 'authorized') continue
    const entry = byVenue.get(custody.object.id) ?? { accounts: new Set(), instruments: new Set() }
    entry.accounts.add(custody.subject.id)
    for (const holding of edges) {
      if (holding.predicate === 'HOLDS' && holding.subject.id === custody.subject.id) {
        entry.instruments.add(holding.object.id)
      }
    }
    byVenue.set(custody.object.id, entry)
  }
  return [...byVenue.entries()]
    .map(([venueId, entry]) => ({
      venueId,
      authorization: authorization.get(venueId) ?? 'unknown',
      accountIds: sortedUnique(entry.accounts),
      instrumentIds: sortedUnique(entry.instruments),
    }))
    .toSorted((left, right) => byCodePoint(left.venueId, right.venueId))
}

/** Arranges the household statements that hold at an instant; `venuesAtRisk` may come from Cypher. */
export const assembleExposure = (input: {
  knownAt: Date
  edges: readonly GraphEdgeVersion[]
  venuesAtRisk?: VenueAtRisk[]
}): HouseholdExposure => {
  const edges = input.edges.filter(edge => edge.partition === 'household')
  const of = (predicate: string) => edges.filter(edge => edge.predicate === predicate)
  const wrapper = new Map(of('IS_WRAPPER').map(edge => [edge.subject.id, edge]))
  const custody = new Map(of('CUSTODIED_AT').map(edge => [edge.subject.id, edge]))
  const authorization = new Map(of('HAS_AUTHORIZATION').map(edge => [edge.subject.id, edge]))
  const assetClass = new Map(of('HAS_ASSET_CLASS').map(edge => [edge.subject.id, edge]))
  const holdings = of('HOLDS')
  const accountIds = sortedUnique([
    ...wrapper.keys(),
    ...custody.keys(),
    ...holdings.map(edge => edge.subject.id),
  ])

  const accounts = accountIds.map(id => {
    const venueEdge = custody.get(id)
    const venueAuthorization = venueEdge ? authorization.get(venueEdge.object.id) : undefined
    return {
      id,
      name: textOf(wrapper.get(id)?.properties?.name),
      wrapper: wrapper.get(id)?.object.id ?? null,
      venue: venueEdge
        ? {
            id: venueEdge.object.id,
            name: textOf(venueAuthorization?.properties?.name),
            authorization: venueAuthorization?.object.id ?? null,
            evidenceStatus: venueAuthorization?.status ?? null,
          }
        : null,
      holdings: holdings
        .filter(edge => edge.subject.id === id)
        .map(edge => {
          const classEdge = assetClass.get(edge.object.id)
          return {
            instrumentId: edge.object.id,
            name: textOf(classEdge?.properties?.name),
            quantity: textOf(edge.properties?.quantity),
            assetClass: classEdge?.object.id ?? null,
            classificationStatus: classEdge?.status ?? null,
          }
        })
        .toSorted((left, right) => byCodePoint(left.instrumentId, right.instrumentId)),
    }
  })

  const held = sortedUnique(holdings.map(edge => edge.object.id))
  return {
    knownAt: input.knownAt.toISOString(),
    day: utcDay(input.knownAt),
    accounts,
    venuesAtRisk: input.venuesAtRisk ?? venuesAtRiskOf(edges),
    unclassifiedInstrumentIds: held.filter(id => {
      const classEdge = assetClass.get(id)
      return !classEdge || classEdge.status === 'HYPOTHESIS'
    }),
    statementCount: edges.length,
  }
}

// ---------------------------------------------------------------------------
// Changes and history
// ---------------------------------------------------------------------------

export type GraphChangeKind = 'added' | 'ended' | 'retracted' | 'changed'

export const changeKindOf = (edge: GraphEdgeVersion): GraphChangeKind =>
  edge.version === 1
    ? 'added'
    : edge.status === 'OUTDATED'
      ? 'ended'
      : edge.status === 'RETRACTED'
        ? 'retracted'
        : 'changed'

/** Versions recorded in `(from, to]`, oldest first, as known at `to`. */
export const changesBetween = (
  edges: readonly GraphEdgeVersion[],
  window: { from: Date; to: Date }
) =>
  edges
    .filter(
      edge =>
        Date.parse(edge.recordedFrom) > window.from.getTime() &&
        Date.parse(edge.recordedFrom) <= window.to.getTime()
    )
    .map(edge => asKnownAt(edge, window.to))
    .toSorted(byRecordedThenId)

/** Every version of every statement touching an entity, oldest first. */
export const historyOf = (edges: readonly GraphEdgeVersion[], key: string) =>
  edges
    .filter(edge => entityKey(edge.subject) === key || entityKey(edge.object) === key)
    .toSorted(byRecordedThenId)

/** The versions touching an entity that were recorded by `knownAt`, as they looked then. */
export const historyAsKnownAt = (edges: readonly GraphEdgeVersion[], key: string, knownAt: Date) =>
  historyOf(edges, key)
    .filter(edge => Date.parse(edge.recordedFrom) <= knownAt.getTime())
    .map(edge => asKnownAt(edge, knownAt))

const byRecordedThenId = (left: GraphEdgeVersion, right: GraphEdgeVersion) =>
  byCodePoint(left.recordedFrom, right.recordedFrom) || left.assertionId - right.assertionId

export type ReachedEntity = { key: string; type: string; id: string; hops: number }

/** Entities linked to `key` within `maxHops` statements, in either direction, nearest first. */
export const reachOf = (
  edges: readonly GraphEdgeVersion[],
  key: string,
  maxHops: number
): ReachedEntity[] => {
  const neighbours = new Map<string, Map<string, GraphEntityRef>>()
  const link = (from: GraphEntityRef, to: GraphEntityRef) => {
    const entry = neighbours.get(entityKey(from)) ?? new Map<string, GraphEntityRef>()
    entry.set(entityKey(to), to)
    neighbours.set(entityKey(from), entry)
  }
  for (const edge of edges) {
    link(edge.subject, edge.object)
    link(edge.object, edge.subject)
  }
  const reached = new Map<string, ReachedEntity>()
  let frontier = [key]
  for (let hops = 1; hops <= maxHops && frontier.length > 0; hops += 1) {
    const next: string[] = []
    for (const current of frontier) {
      for (const [neighbourKey, ref] of neighbours.get(current) ?? []) {
        if (neighbourKey === key || reached.has(neighbourKey)) continue
        reached.set(neighbourKey, { key: neighbourKey, type: ref.type, id: ref.id, hops })
        next.push(neighbourKey)
      }
    }
    frontier = next
  }
  return [...reached.values()].toSorted(
    (left, right) => left.hops - right.hops || byCodePoint(left.key, right.key)
  )
}
