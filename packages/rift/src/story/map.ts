/** Where the player's fights happen, and the lane gold lead over time. */
import type { RiftStoryDto, RiftStoryEventKind, RiftStoryZone } from '../contracts/story'
import { type StoryGame, sumBy } from './records'

/** Deaths before this instant are the early ones. */
const EARLY_DEATH_MS = 14 * 60_000

const GOLD_MINUTES = 31
const GOLD_MIN_GAMES = 8
/** A game feeds the gold curves and lane comparisons once its timeline reaches this minute. */
export const LANE_MINUTE = 10

/**
 * Zone of a map position, in Riot units, from the point of view of the player's side.
 * The red side is mirrored across the river, so the own base is always bottom left and
 * the lanes keep their place.
 */
export const zoneOf = (x: number, y: number, redSide: boolean): RiftStoryZone => {
  const ownX = redSide ? 14850 - y : x
  const ownY = redSide ? 14850 - x : y
  const sum = ownX + ownY
  if (sum < 6200) return 'base'
  if (sum > 23600) return 'enemy-base'
  if ((ownX < 2600 && ownY > 4200) || (ownY > 12200 && ownX < 10600)) return 'top-lane'
  if ((ownY < 2600 && ownX > 4200) || (ownX > 12200 && ownY < 10600)) return 'bottom-lane'
  if (Math.abs(ownX - ownY) < 1500) return 'middle-lane'
  if (Math.abs(sum - 14850) < 2300) return 'river'
  return sum < 14850 ? 'jungle' : 'enemy-jungle'
}

export const buildMap = (games: readonly StoryGame[]): RiftStoryDto['map'] => {
  const events: RiftStoryDto['map']['events'] = {
    x: [],
    y: [],
    second: [],
    kind: [],
    championId: [],
  }
  const zones = new Map<RiftStoryZone, number>()
  let timelines = 0
  for (const { timeline, player } of games) {
    if (!timeline) continue
    timelines += 1
    const id = player.participantId
    for (const event of timeline.events) {
      if (event.type !== 'CHAMPION_KILL' || event.x === null || event.y === null) continue
      const kind: RiftStoryEventKind | null =
        event.killerId === id
          ? 'kill'
          : event.victimId === id
            ? 'death'
            : event.assistIds.includes(id)
              ? 'assist'
              : null
      if (kind === null) continue
      events.x.push(event.x)
      events.y.push(event.y)
      events.second.push(Math.floor(event.timestampMs / 1000))
      events.kind.push(kind)
      events.championId.push(player.championId)
      if (kind === 'death' && event.timestampMs < EARLY_DEATH_MS) {
        const zone = zoneOf(event.x, event.y, player.teamId === 200)
        zones.set(zone, (zones.get(zone) ?? 0) + 1)
      }
    }
  }
  const counted = [...zones]
    .map(([zone, count]) => ({ zone, count }))
    .sort((left, right) => right.count - left.count)
  return {
    timelines,
    events,
    earlyDeaths: { total: sumBy(counted, item => item.count), zones: counted },
  }
}

/** Games with a lane opponent and a timeline reaching the lane minute. */
export const laneGames = (games: readonly StoryGame[]) =>
  games.filter(({ game }) => game.opponentChampionId !== null && game.goldDiff.length > LANE_MINUTE)

export const buildGold = (games: readonly StoryGame[]): RiftStoryDto['gold'] => {
  const lanes = laneGames(games)
  const wins = lanes.filter(entry => entry.game.win)
  const losses = lanes.filter(entry => !entry.game.win)
  const curve = (list: readonly StoryGame[]) =>
    Array.from({ length: GOLD_MINUTES }, (_, minute) => {
      const values = list.flatMap(({ game }) => {
        const value = game.goldDiff[minute]
        return value === undefined ? [] : [value]
      })
      return values.length >= GOLD_MIN_GAMES
        ? Math.round(sumBy(values, value => value) / values.length)
        : null
    })
  return {
    wins: curve(wins),
    losses: curve(losses),
    winGames: wins.length,
    lossGames: losses.length,
  }
}
