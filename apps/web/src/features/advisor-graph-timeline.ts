import type { AdvisorGraph } from './advisor-graph-data'

const DAY_MS = 24 * 60 * 60 * 1000

/** Fewer observation days than this is not a history worth scrubbing. */
export const MIN_TIMELINE_DAYS = 3

const dayOf = (observedAt: string | undefined): number | null => {
  if (observedAt === undefined) return null
  const time = Date.parse(observedAt)
  return Number.isFinite(time) ? Math.floor(time / DAY_MS) * DAY_MS : null
}

/** Distinct UTC observation days of nodes and links, oldest first. */
export const advisorGraphTimeline = (graph: AdvisorGraph): number[] => {
  const days = new Set<number>()
  for (const item of [...graph.nodes, ...graph.links]) {
    const day = dayOf(item.observedAt)
    if (day !== null) days.add(day)
  }
  return [...days].sort((left, right) => left - right)
}

/**
 * The memory as it stood at the end of `day`: nodes and links observed later are hidden,
 * undated ones are timeless and stay. `null` means "now" and returns the graph as is.
 */
export const advisorGraphAsOf = (graph: AdvisorGraph, day: number | null): AdvisorGraph => {
  if (day === null) return graph
  const known = (observedAt: string | undefined) => {
    const observed = dayOf(observedAt)
    return observed === null || observed <= day
  }
  const nodes = graph.nodes.filter(node => known(node.observedAt))
  const nodeIds = new Set(nodes.map(node => node.id))
  const links = graph.links.filter(
    link => known(link.observedAt) && nodeIds.has(link.source) && nodeIds.has(link.target)
  )
  return { nodes, links, meta: { ...graph.meta, nodeCount: nodes.length, linkCount: links.length } }
}

/**
 * The cursor actually applied: a stored day survives only while it is still one of the days and
 * the timeline is shown, so a vanished control can never keep part of the memory hidden.
 */
export const resolveAsOfDay = (days: readonly number[], day: number | null): number | null =>
  day !== null && days.length >= MIN_TIMELINE_DAYS && days.includes(day) ? day : null
