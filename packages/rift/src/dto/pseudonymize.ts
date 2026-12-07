/**
 * Published RIFT//OS data never carries a real Riot match id: a match id is a
 * public Riot API key that re-identifies every participant of the game, which
 * would undo the pseudonymization of other players (contract §9). Before the
 * published views are built, every match id carrier (match, timeline, event id)
 * is rewritten with an opaque, stable id. The mapping function is supplied by
 * the server (a keyed hash whose secret never leaves it), so this module stays
 * pure and browser-safe. Routes receive the opaque id and resolve it against the
 * rewritten dataset, server-side. The showcase keeps its synthetic ids.
 */
import type { RiftMatch, RiftTimeline } from '../model'

type MatchRecords = {
  readonly matches: readonly RiftMatch[]
  readonly timelines: ReadonlyMap<string, RiftTimeline>
}

const EVENT_ID_SEPARATOR = ':e'

export const pseudonymizeMatchIds = <T extends MatchRecords>(
  records: T,
  toPublicId: (matchId: string) => string
): Omit<T, 'matches' | 'timelines'> & {
  matches: RiftMatch[]
  timelines: Map<string, RiftTimeline>
} => {
  const ids = new Map<string, string>()
  const publicId = (matchId: string) => {
    let mapped = ids.get(matchId)
    if (mapped === undefined) {
      mapped = toPublicId(matchId)
      ids.set(matchId, mapped)
    }
    return mapped
  }
  const timelines = new Map<string, RiftTimeline>()
  for (const [matchId, timeline] of records.timelines) {
    const id = publicId(matchId)
    const realPrefix = `${matchId}${EVENT_ID_SEPARATOR}`
    timelines.set(id, {
      ...timeline,
      matchId: id,
      // Event ids are `<matchId>:e<index>`: keep the index, never the real prefix.
      events: timeline.events.map((event, index) => ({
        ...event,
        id: `${id}${EVENT_ID_SEPARATOR}${event.id.startsWith(realPrefix) ? event.id.slice(realPrefix.length) : index}`,
      })),
    })
  }
  return {
    ...records,
    matches: records.matches.map(match => ({ ...match, matchId: publicId(match.matchId) })),
    timelines,
  }
}
