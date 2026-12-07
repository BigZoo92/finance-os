import { byCodePoint, entityKey, type GraphEdgeVersion, type GraphEntityRef } from './model'

/*
 * Weighted multi-hop paths between the household and the world (ontology `world-1`): the
 * in-memory reference of the two Cypher questions of `queries.ts`. Both take the edges that hold
 * at the instant (`edgesAsKnownAt`) and enumerate simple paths (no entity visited twice).
 *
 * - Look-through: Account -HOLDS-> Instrument, then TRACKS / EXPOSED_TO / HOLDS outwards to the
 *   countries, industries, companies, commodities, currencies and chokepoints the holding is
 *   exposed to.
 * - Event propagation: Event -AFFECTS-> X, then backwards along EXPOSED_TO / TRACKS / HOLDS /
 *   TRANSITS / DEPENDS_ON to an Instrument the household holds.
 *
 * The weight of a path is the product of the measures of its exposure edges (TRACKS counts as 1:
 * a tracker is fully exposed to its index). It is null when an exposure edge has no measure:
 * a missing weight is unknown, never presumed. The household's own HOLDS edge (a quantity) and
 * AFFECTS (no measure) do not enter the product.
 */

export const MIN_PATH_HOPS = 2
export const MAX_PATH_HOPS = 4
export const MAX_PATH_RESULTS = 1000

export const LOOK_THROUGH_PREDICATES = ['TRACKS', 'EXPOSED_TO', 'HOLDS'] as const
export const LOOK_THROUGH_TARGET_TYPES = [
  'Country',
  'Industry',
  'LegalEntity',
  'Commodity',
  'Currency',
  'Chokepoint',
] as const
export const PROPAGATION_PREDICATES = [
  'EXPOSED_TO',
  'TRACKS',
  'HOLDS',
  'TRANSITS',
  'DEPENDS_ON',
] as const

export type PathStep = {
  assertionKey: string
  predicate: string
  status: GraphEdgeVersion['status']
  partition: GraphEdgeVersion['partition']
  measure: number | null
}

export type LookThroughPath = {
  accountId: string
  instrumentId: string
  target: GraphEntityRef
  /** Share of the holding attributable to the target; null when a weight is unknown. */
  weight: number | null
  hops: number
  /** Entity keys from the account to the target. */
  path: string[]
  steps: PathStep[]
}

export type PropagationPath = {
  eventId: string
  affected: GraphEntityRef
  accountId: string
  instrumentId: string
  /** Share of the holding exposed to what the event affects; null when a weight is unknown. */
  weight: number | null
  hops: number
  /** Entity keys from the event to the account. */
  path: string[]
  steps: PathStep[]
}

export const clampHops = (maxHops: number) =>
  Math.min(MAX_PATH_HOPS, Math.max(MIN_PATH_HOPS, Math.trunc(maxHops)))

const stepOf = (edge: GraphEdgeVersion): PathStep => ({
  assertionKey: edge.assertionKey,
  predicate: edge.predicate,
  status: edge.status,
  partition: edge.partition,
  measure: edge.measure,
})

/** Product of the exposure measures; TRACKS without a measure counts as full exposure. */
export const pathWeight = (steps: readonly Pick<PathStep, 'predicate' | 'measure'>[]) => {
  let weight = 1
  for (const step of steps) {
    if (step.predicate === 'AFFECTS') continue
    const measure = step.measure ?? (step.predicate === 'TRACKS' ? 1 : null)
    if (measure === null) return null
    weight *= measure
  }
  return weight
}

const isHouseholdHolding = (edge: GraphEdgeVersion) =>
  edge.predicate === 'HOLDS' &&
  edge.partition === 'household' &&
  edge.subject.type === 'Account' &&
  edge.object.type === 'Instrument'

const pathOrder = (left: { path: string[] }, right: { path: string[] }) =>
  byCodePoint(left.path.join('>'), right.path.join('>'))

/** Look-through exposures of the household's holdings (simple paths of 2 to 4 statements). */
export const lookThroughOf = (
  edges: readonly GraphEdgeVersion[],
  input: { accountId?: string; maxHops: number }
): LookThroughPath[] => {
  const maxHops = clampHops(input.maxHops)
  const outgoing = new Map<string, GraphEdgeVersion[]>()
  for (const edge of edges) {
    if (!(LOOK_THROUGH_PREDICATES as readonly string[]).includes(edge.predicate)) continue
    if (isHouseholdHolding(edge)) continue
    const key = entityKey(edge.subject)
    outgoing.set(key, [...(outgoing.get(key) ?? []), edge])
  }
  const results: LookThroughPath[] = []
  for (const holding of edges.filter(isHouseholdHolding)) {
    if (input.accountId !== undefined && holding.subject.id !== input.accountId) continue
    const walk = (node: GraphEntityRef, path: string[], steps: PathStep[]) => {
      if (steps.length + 1 >= maxHops) return
      for (const edge of outgoing.get(entityKey(node)) ?? []) {
        const nextKey = entityKey(edge.object)
        if (path.includes(nextKey)) continue
        const nextPath = [...path, nextKey]
        const nextSteps = [...steps, stepOf(edge)]
        if ((LOOK_THROUGH_TARGET_TYPES as readonly string[]).includes(edge.object.type)) {
          results.push({
            accountId: holding.subject.id,
            instrumentId: holding.object.id,
            target: edge.object,
            weight: pathWeight(nextSteps),
            hops: nextSteps.length + 1,
            path: nextPath,
            steps: [stepOf(holding), ...nextSteps],
          })
        }
        walk(edge.object, nextPath, nextSteps)
      }
    }
    walk(holding.object, [entityKey(holding.subject), entityKey(holding.object)], [])
  }
  return results.toSorted(pathOrder).slice(0, MAX_PATH_RESULTS)
}

/** Household holdings an event reaches (simple paths of 2 to 4 statements). */
export const eventPropagationOf = (
  edges: readonly GraphEdgeVersion[],
  input: { eventKey: string; maxHops: number }
): PropagationPath[] => {
  const maxHops = clampHops(input.maxHops)
  const incoming = new Map<string, GraphEdgeVersion[]>()
  const holdersOf = new Map<string, GraphEdgeVersion[]>()
  for (const edge of edges) {
    if (isHouseholdHolding(edge)) {
      const key = entityKey(edge.object)
      holdersOf.set(key, [...(holdersOf.get(key) ?? []), edge])
      continue
    }
    if (!(PROPAGATION_PREDICATES as readonly string[]).includes(edge.predicate)) continue
    const key = entityKey(edge.object)
    incoming.set(key, [...(incoming.get(key) ?? []), edge])
  }
  const results: PropagationPath[] = []
  for (const affects of edges) {
    if (affects.predicate !== 'AFFECTS' || entityKey(affects.subject) !== input.eventKey) continue
    const emit = (node: GraphEntityRef, path: string[], steps: PathStep[]) => {
      if (node.type !== 'Instrument') return
      for (const holding of holdersOf.get(entityKey(node)) ?? []) {
        const accountKey = entityKey(holding.subject)
        if (path.includes(accountKey)) continue
        results.push({
          eventId: affects.subject.id,
          affected: affects.object,
          accountId: holding.subject.id,
          instrumentId: node.id,
          weight: pathWeight(steps),
          hops: steps.length + 1,
          path: [...path, accountKey],
          steps: [...steps, stepOf(holding)],
        })
      }
    }
    const walk = (node: GraphEntityRef, path: string[], steps: PathStep[]) => {
      emit(node, path, steps)
      // Room for one more backward edge and the household holding.
      if (steps.length + 2 > maxHops) return
      for (const edge of incoming.get(entityKey(node)) ?? []) {
        const previousKey = entityKey(edge.subject)
        if (path.includes(previousKey)) continue
        walk(edge.subject, [...path, previousKey], [...steps, stepOf(edge)])
      }
    }
    walk(affects.object, [input.eventKey, entityKey(affects.object)], [stepOf(affects)])
  }
  return results.toSorted(pathOrder).slice(0, MAX_PATH_RESULTS)
}

export type InstrumentEventExposure = {
  eventId: string
  /** The event's type as its AFFECTS statement states it (e.g. an 8-K item type), if any. */
  eventType: string | null
  /** When the event became public: the AFFECTS statement's public time. */
  eventPublicAt: string
  affected: GraphEntityRef
  instrumentId: string
  /** Share of the instrument exposed to what the event affects; null when a weight is unknown. */
  weight: number | null
  hops: number
  /** Entity keys from the event to the instrument. */
  path: string[]
  steps: PathStep[]
}

/**
 * Every instrument an event reaches, held by the household or not (simple paths of 1 to 4
 * statements): the market forecaster's view of `eventPropagationOf`. The event itself may affect
 * an instrument directly (one statement).
 */
export const instrumentEventExposuresOf = (
  edges: readonly GraphEdgeVersion[],
  input: { maxHops: number }
): InstrumentEventExposure[] => {
  const maxHops = clampHops(input.maxHops)
  const incoming = new Map<string, GraphEdgeVersion[]>()
  for (const edge of edges) {
    if (isHouseholdHolding(edge)) continue
    if (!(PROPAGATION_PREDICATES as readonly string[]).includes(edge.predicate)) continue
    const key = entityKey(edge.object)
    incoming.set(key, [...(incoming.get(key) ?? []), edge])
  }
  const results: InstrumentEventExposure[] = []
  for (const affects of edges) {
    if (affects.predicate !== 'AFFECTS' || affects.subject.type !== 'Event') continue
    const eventKey = entityKey(affects.subject)
    const eventType = affects.properties?.eventType
    const walk = (node: GraphEntityRef, path: string[], steps: PathStep[]) => {
      if (node.type === 'Instrument') {
        results.push({
          eventId: affects.subject.id,
          eventType: typeof eventType === 'string' ? eventType : null,
          eventPublicAt: affects.availableFrom,
          affected: affects.object,
          instrumentId: node.id,
          weight: pathWeight(steps),
          hops: steps.length,
          path,
          steps,
        })
      }
      if (steps.length + 1 > maxHops) return
      for (const edge of incoming.get(entityKey(node)) ?? []) {
        const previousKey = entityKey(edge.subject)
        if (path.includes(previousKey)) continue
        walk(edge.subject, [...path, previousKey], [...steps, stepOf(edge)])
      }
    }
    walk(affects.object, [eventKey, entityKey(affects.object)], [stepOf(affects)])
  }
  return results.toSorted(pathOrder).slice(0, MAX_PATH_RESULTS)
}

/**
 * Exposure per target in money: each look-through path weighted by the value of the holding it
 * starts from. Paths with an unknown weight are counted apart, never as zero.
 */
export const aggregateLookThrough = (
  paths: readonly LookThroughPath[],
  holdingValue: (accountId: string, instrumentId: string) => number | null
) => {
  const byTarget = new Map<
    string,
    { target: GraphEntityRef; value: number; unknownPaths: number }
  >()
  for (const path of paths) {
    const key = entityKey(path.target)
    const entry = byTarget.get(key) ?? { target: path.target, value: 0, unknownPaths: 0 }
    const value = holdingValue(path.accountId, path.instrumentId)
    if (path.weight === null || value === null) entry.unknownPaths += 1
    else entry.value += path.weight * value
    byTarget.set(key, entry)
  }
  return [...byTarget.values()].toSorted(
    (left, right) =>
      right.value - left.value || byCodePoint(entityKey(left.target), entityKey(right.target))
  )
}
