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
import type { ParticipantGame, RiftMatch, RiftTimeline } from '../model'
import type { RiftDataset } from './dataset'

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

/** UTC calendar day (`YYYY-MM-DD`) of an ISO instant. */
export const toUtcDay = (iso: string) => {
  const time = Date.parse(iso)
  return Number.isNaN(time) ? iso.slice(0, 10) : new Date(time).toISOString().slice(0, 10)
}

/**
 * Published data never pins a match in time: with the owner's public Riot ID, an exact
 * start time or a duration in seconds aligns an opaque id with the real Riot match and
 * undoes the pseudonymization of the other nine players (contract §9). Every absolute
 * timestamp becomes its UTC day and every match duration whole minutes, after sessions
 * were assigned from exact times. In-game relative timestamps (timeline frames and
 * events) are kept. Order is kept, so chronological order survives same-day ties.
 */
export const coarsenForPublication = (dataset: RiftDataset): RiftDataset => {
  const coarsenGame = (game: ParticipantGame): ParticipantGame => ({
    ...game,
    startedAt: toUtcDay(game.startedAt),
    durationMin: Math.max(1, Math.round(game.durationMin)),
  })
  return {
    ...dataset,
    masteries: dataset.masteries.map(mastery => ({
      ...mastery,
      lastPlayTime: toUtcDay(mastery.lastPlayTime),
    })),
    matches: dataset.matches.map(match => ({
      ...match,
      startedAt: toUtcDay(match.startedAt),
      durationS: Math.max(60, Math.round(match.durationS / 60) * 60),
    })),
    playerGames: dataset.playerGames.map(coarsenGame),
    population: dataset.population.map(coarsenGame),
  }
}
