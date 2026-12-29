/**
 * Figures behind the immersive Rift page: the player's games between players on
 * Summoner's Rift. Nothing is invented: too few games means no figure.
 */
import { RIFT_STORY_CHAMPION_IDS, type RiftStoryDto } from '../contracts/story'
import type { RiftDataset } from '../dto/dataset'
import { type ChampionNamer, ROLE_LABEL } from '../static/champions'
import { isCoopVsAiQueue, isSummonersRiftQueue } from '../static/queues'
import { buildAdvice } from './advice'
import { buildGold, buildMap } from './map'
import { buildRecord, groupBy, kdaOf, type StoryGame, tallyOf } from './records'

/** Shorter games are remakes. */
const MIN_DURATION_S = 5 * 60
const TOP_CHAMPIONS = 8

const parisDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** Monday first. A published day is read as is, an instant in Europe/Paris. */
const weekdayOf = (startedAt: string) => {
  const day = startedAt.includes('T') ? parisDay.format(new Date(startedAt)) : startedAt
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7
}

/** Oldest first, as `playerGames` already is. */
const eligibleGames = (dataset: RiftDataset): StoryGame[] => {
  const matches = new Map(dataset.matches.map(match => [match.matchId, match]))
  return dataset.playerGames.flatMap(game => {
    const match = matches.get(game.matchId)
    const player = match?.participants.find(item => item.puuid === game.puuid)
    if (!match || !player) return []
    if (!isSummonersRiftQueue(match.queueId) || match.durationS < MIN_DURATION_S) return []
    return [{ game, match, player, timeline: dataset.timelines.get(game.matchId) ?? null }]
  })
}

/** Counted on matches: modes without lanes never become player games. */
const otherModeGames = (dataset: RiftDataset) =>
  dataset.matches.filter(
    match =>
      !isSummonersRiftQueue(match.queueId) &&
      !isCoopVsAiQueue(match.queueId) &&
      match.durationS >= MIN_DURATION_S &&
      match.participants.some(item => item.puuid === dataset.account.puuid)
  ).length

export const buildRiftStory = (
  dataset: RiftDataset,
  { names, notice }: { names: ChampionNamer; notice: string }
): Omit<RiftStoryDto, 'provenance'> => {
  const games = eligibleGames(dataset)
  const first = games[0]
  const last = games[games.length - 1]
  const map = buildMap(games)
  const byWeekday = groupBy(games, entry => weekdayOf(entry.game.startedAt))
  const byChampion = groupBy(games, entry => entry.game.championId)
  return {
    notice,
    span: first && last ? { from: first.game.startedAt, to: last.game.startedAt } : null,
    record: buildRecord(games, names),
    excluded: { aiGames: dataset.excludedAiGames, otherModes: otherModeGames(dataset) },
    weekdays: Array.from({ length: 7 }, (_, day) => tallyOf(byWeekday.get(day) ?? [])),
    roles: [...groupBy(games, entry => entry.game.role)]
      .map(([role, list]) => ({ role: ROLE_LABEL[role], ...tallyOf(list) }))
      .sort((left, right) => right.games - left.games),
    champions: [...byChampion]
      .sort(([, left], [, right]) => right.length - left.length)
      .slice(0, TOP_CHAMPIONS)
      .map(([championId, list]) => ({
        championId,
        name: names(championId),
        ...tallyOf(list),
        kda: kdaOf(list),
      })),
    signature: RIFT_STORY_CHAMPION_IDS.map(championId => ({
      championId,
      record: buildRecord(byChampion.get(championId) ?? [], names),
    })),
    map,
    gold: buildGold(games),
    advice: buildAdvice(games, map.earlyDeaths, names),
  }
}
