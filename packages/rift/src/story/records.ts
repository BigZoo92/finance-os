/** Figures of a set of the player's games: totals, means, duels and best game. */
import type { RiftStoryDuel, RiftStoryGame, RiftStoryRecord } from '../contracts/story'
import type { ParticipantGame, RiftMatch, RiftParticipant, RiftTimeline } from '../model'
import type { ChampionNamer } from '../static/champions'

/** One eligible game of the player, with the records it comes from. */
export type StoryGame = {
  game: ParticipantGame
  match: RiftMatch
  player: RiftParticipant
  timeline: RiftTimeline | null
}

const DUEL_MIN_GAMES = 3
const RECENT_GAMES = 30

export const round1 = (value: number) => Math.round(value * 10) / 10

export const sumBy = <T>(items: readonly T[], value: (item: T) => number) =>
  items.reduce((total, item) => total + value(item), 0)

export const tallyOf = (games: readonly StoryGame[]) => ({
  games: games.length,
  wins: games.filter(entry => entry.game.win).length,
})

export const groupBy = <K>(games: readonly StoryGame[], key: (entry: StoryGame) => K) => {
  const groups = new Map<K, StoryGame[]>()
  for (const entry of games) {
    const value = key(entry)
    const group = groups.get(value)
    if (group) group.push(entry)
    else groups.set(value, [entry])
  }
  return groups
}

/** (kills + assists) / max(1, deaths) over totals. */
export const kdaOf = (games: readonly StoryGame[]) => {
  const involved = sumBy(games, entry => entry.game.kills + entry.game.assists)
  const deaths = sumBy(games, entry => entry.game.deaths)
  return round1(involved / Math.max(1, deaths))
}

const toStoryGame = ({ game }: StoryGame, names: ChampionNamer): RiftStoryGame => ({
  matchId: game.matchId,
  startedAt: game.startedAt,
  win: game.win,
  kills: game.kills,
  deaths: game.deaths,
  assists: game.assists,
  opponent: game.opponentChampionId === null ? null : names(game.opponentChampionId),
})

const duelsOf = (games: readonly StoryGame[], names: ChampionNamer): RiftStoryDuel[] =>
  [...groupBy(games, entry => entry.game.opponentChampionId)]
    .flatMap(([championId, list]) =>
      championId === null || list.length < DUEL_MIN_GAMES
        ? []
        : [{ championId, name: names(championId), ...tallyOf(list) }]
    )
    .sort(
      (left, right) => right.wins / right.games - left.wins / left.games || right.games - left.games
    )

const bestScore = ({ game }: StoryGame) => game.kills + game.assists - 2 * game.deaths

const castsOf = (games: readonly StoryGame[]): RiftStoryRecord['abilityCasts'] => {
  const casts = games.flatMap(entry =>
    entry.player.abilityCasts ? [entry.player.abilityCasts] : []
  )
  if (casts.length === 0) return null
  const perGame = (index: 0 | 1 | 2 | 3) =>
    round1(sumBy(casts, value => value[index]) / casts.length)
  return [perGame(0), perGame(1), perGame(2), perGame(3)]
}

/** Null without any game. Games are expected oldest first. */
export const buildRecord = (
  games: readonly StoryGame[],
  names: ChampionNamer
): RiftStoryRecord | null => {
  const [first, ...others] = games
  if (!first) return null
  const seconds = sumBy(games, entry => entry.match.durationS)
  const minutes = seconds / 60
  const best = others.reduce(
    (top, entry) => (bestScore(entry) > bestScore(top) ? entry : top),
    first
  )
  return {
    ...tallyOf(games),
    hours: round1(seconds / 3600),
    kda: kdaOf(games),
    csPerMin: round1(sumBy(games, entry => entry.game.cs) / minutes),
    damagePerMin: Math.round(sumBy(games, entry => entry.game.damageToChampions) / minutes),
    abilityCasts: castsOf(games),
    recent: games.slice(-RECENT_GAMES).map(entry => toStoryGame(entry, names)),
    duels: duelsOf(games, names),
    best: toStoryGame(best, names),
  }
}
