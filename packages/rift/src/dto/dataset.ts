/**
 * A RIFT//OS dataset: either the synthetic showcase or the owner's collected data.
 * Both expose the same shape so every analysis and DTO builder works on either.
 */
import { assignSessions, toParticipantGames } from '../analytics/participant-games'
import type {
  ParticipantGame,
  RiftAccount,
  RiftMastery,
  RiftMatch,
  RiftRank,
  RiftTimeline,
} from '../model'
import type { ShowcaseDataset } from '../showcase/dataset'
import type { RankTier } from '../static/index'
import { isCoopVsAiQueue } from '../static/queues'

export type DatasetSource = 'showcase' | 'owner'

export type RiftDataset = {
  source: DatasetSource
  account: RiftAccount
  ranks: RiftRank[]
  masteries: RiftMastery[]
  matches: RiftMatch[]
  timelines: ReadonlyMap<string, RiftTimeline>
  playerGames: ParticipantGame[]
  /** Reference population (synthetic cohort, or all participants of collected matches). */
  population: ParticipantGame[]
  populationBans: { matchId: string; patch: string; rankTier: RankTier; championIds: number[] }[]
  consentedDuoPuuids: string[]
  /** Labels for consented duo partners (never another player's identity). */
  duoLabels: Record<string, string>
  patches: string[]
  /** Collected games against the AI, dropped before any computation. */
  excludedAiGames: number
  /** Data Dragon champion names (id to name) of the owner dataset; the showcase uses the static list. */
  championNames?: ReadonlyMap<number, string>
}

export const datasetFromShowcase = (showcase: ShowcaseDataset): RiftDataset => ({
  source: 'showcase',
  account: showcase.account,
  ranks: showcase.ranks,
  masteries: showcase.masteries,
  matches: showcase.matches,
  timelines: showcase.timelines,
  playerGames: showcase.playerGames,
  population: showcase.population,
  populationBans: showcase.populationBans,
  consentedDuoPuuids: showcase.consentedDuoPuuids,
  duoLabels: Object.fromEntries(
    showcase.consentedDuoPuuids.map(puuid => [puuid, 'Comète (duo fictif)'])
  ),
  patches: [...new Set(showcase.playerGames.map(game => game.patch))].sort(comparePatch),
  excludedAiGames: 0,
})

export const comparePatch = (left: string, right: string) => {
  const [leftMajor = 0, leftMinor = 0] = left.split('.').map(Number)
  const [rightMajor = 0, rightMinor = 0] = right.split('.').map(Number)
  return leftMajor - rightMajor || leftMinor - rightMinor
}

/**
 * Owner dataset from persisted normalized records. The population is every
 * participant of the owner's collected matches (lawfully collected, aggregated,
 * never exposed by identity), with an unknown rank tier.
 */
export const datasetFromRecords = (input: {
  account: RiftAccount
  ranks: RiftRank[]
  masteries: RiftMastery[]
  matches: RiftMatch[]
  timelines: ReadonlyMap<string, RiftTimeline>
  consentedDuoPuuids: string[]
  duoLabels?: Record<string, string>
  championNames?: ReadonlyMap<number, string>
}): RiftDataset => {
  const soloTier = input.ranks.find(rank => rank.queueType === 'RANKED_SOLO_5x5')?.tier ?? null
  const matches = input.matches.filter(match => !isCoopVsAiQueue(match.queueId))
  const keptIds = new Set(matches.map(match => match.matchId))
  const timelines = new Map([...input.timelines].filter(([matchId]) => keptIds.has(matchId)))
  const playerGames = assignSessions(
    matches.flatMap(match =>
      toParticipantGames(match, timelines.get(match.matchId) ?? null, {
        puuid: input.account.puuid,
        rankTier: soloTier,
      })
    )
  )
  const population = matches.flatMap(match =>
    toParticipantGames(match, timelines.get(match.matchId) ?? null).filter(
      row => row.puuid !== input.account.puuid
    )
  )
  return {
    source: 'owner',
    account: input.account,
    ranks: input.ranks,
    masteries: input.masteries,
    matches,
    timelines,
    playerGames,
    population,
    populationBans: [],
    consentedDuoPuuids: input.consentedDuoPuuids,
    duoLabels: input.duoLabels ?? {},
    patches: [...new Set(playerGames.map(game => game.patch))].sort(comparePatch),
    excludedAiGames: input.matches.length - matches.length,
    ...(input.championNames ? { championNames: input.championNames } : {}),
  }
}
