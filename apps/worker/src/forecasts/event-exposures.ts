import {
  edgesAsKnownAt,
  instrumentEventExposuresOf,
  toEdgeVersions,
  type InstrumentEventExposure,
} from '@finance-os/db/graph-projection'
import type { GraphJournalRepository } from '@finance-os/db/research'
import {
  EVENT_CONDITIONED_CONFIG,
  eventSeverityOf,
  type EventExposure,
} from '@finance-os/finance-engine/forecast-market'

/**
 * The event-conditioned challenger's input, read from the PostgreSQL journal
 * (the graph's source of truth, never the Neo4j projection): every instrument
 * a recent `world` event reaches through exposure statements, as Finance-OS
 * had recorded them at `now` (an event or a link recorded later is invisible,
 * whatever its publication date). Quarantined `research` claims never count.
 *
 * Paths whose weight is unknown are left out and counted: an unknown exposure
 * is never presumed. When one event reaches an instrument by several paths
 * (a fund holding a company directly and through an index it tracks), the
 * largest weight counts, not the sum, so one holding stated twice is not
 * counted twice; every path stays in the explanation.
 */

const DAY_MS = 86_400_000
const MAX_HOPS = 4

export type EventExposureSnapshot = {
  readonly exposures: EventExposure[]
  /** Paths by instrument, to store with the forecasts they explain. */
  readonly paths: ReadonlyMap<string, InstrumentEventExposure[]>
  readonly unknownWeightPaths: number
}

export const loadEventExposures = async (
  journal: Pick<GraphJournalRepository, 'propagationStatements'>,
  now: Date
): Promise<EventExposureSnapshot> => {
  const rows = await journal.propagationStatements({
    recordedUpTo: now,
    eventsSince: new Date(now.getTime() - EVENT_CONDITIONED_CONFIG.lookbackDays * DAY_MS),
  })
  const episodeAt = new Map(rows.map(row => [row.assertion.episodeId, row.episodeAvailableAt]))
  const edges = edgesAsKnownAt(
    toEdgeVersions(
      rows.map(row => row.assertion),
      { episodeAvailableAt: id => episodeAt.get(id) ?? null }
    ),
    now
  )
  const best = new Map<string, InstrumentEventExposure>()
  const paths = new Map<string, InstrumentEventExposure[]>()
  let unknownWeightPaths = 0
  for (const path of instrumentEventExposuresOf(edges, { maxHops: MAX_HOPS })) {
    if (path.weight === null) {
      unknownWeightPaths += 1
      continue
    }
    paths.set(path.instrumentId, [...(paths.get(path.instrumentId) ?? []), path])
    const key = `${path.eventId}|${path.instrumentId}`
    const current = best.get(key)
    if (!current || (current.weight ?? 0) < path.weight) best.set(key, path)
  }
  const exposures = [...best.values()].map(path => ({
    instrumentId: path.instrumentId,
    eventId: path.eventId,
    kind: path.eventType ?? 'unknown',
    severity: eventSeverityOf(path.eventType),
    availableAt: path.eventPublicAt,
    weight: path.weight ?? 0,
    path: path.path,
  }))
  return { exposures, paths, unknownWeightPaths }
}
