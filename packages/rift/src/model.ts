/**
 * Normalized RIFT//OS domain model. Built from Riot Match-V5 and Timeline payloads
 * (or from the synthetic showcase through the same normalizer). Persisted rows
 * and transport DTOs are distinct types (packages/db schema, ./dto).
 */
import type { Role } from './static/champions'
import type { RankTier } from './static/index'

export type TeamId = 100 | 200

export type RiftParticipant = {
  participantId: number
  puuid: string
  /** `gameName#tagLine` when Riot provides it. */
  riotId: string | null
  teamId: TeamId
  championId: number
  championName: string
  role: Role | null
  win: boolean
  kills: number
  deaths: number
  assists: number
  goldEarned: number
  /** Lane minions plus jungle monsters. */
  cs: number
  visionScore: number
  wardsPlaced: number
  controlWardsPlaced: number
  damageToChampions: number
  damageTaken: number
  damageToObjectives: number
  damageToBuildings: number
  turretKills: number
  champLevel: number
  /** Non-empty slots item0 to item5 (trinket excluded). */
  items: number[]
  keystone: number | null
  primaryStyle: number | null
  subStyle: number | null
  firstBloodKill: boolean
  pentaKills: number
  /** Casts of Q, W, E and R; absent when Riot did not report all four. */
  abilityCasts?: [number, number, number, number]
}

export type RiftTeam = {
  teamId: TeamId
  win: boolean
  bans: number[]
  dragons: number
  barons: number
  heralds: number
  towers: number
}

export type RiftMatch = {
  matchId: string
  platformId: string
  queueId: number
  gameVersion: string
  /** `major.minor`, e.g. `16.21`. */
  patch: string
  /** UTC ISO-8601 with `Z`. */
  startedAt: string
  durationS: number
  participants: RiftParticipant[]
  teams: RiftTeam[]
}

export type RiftParticipantFrame = {
  participantId: number
  x: number
  y: number
  totalGold: number
  xp: number
  level: number
  cs: number
}

export type RiftFrame = {
  /** Minute index, frame timestamp rounded to the frame interval. */
  minute: number
  timestampMs: number
  participants: RiftParticipantFrame[]
}

export type RiftEventType =
  | 'CHAMPION_KILL'
  | 'ELITE_MONSTER_KILL'
  | 'BUILDING_KILL'
  | 'ITEM_PURCHASED'
  | 'WARD_PLACED'

export type RiftEvent = {
  /** Stable evidence id: `<matchId>:e<index>`. */
  id: string
  type: RiftEventType
  timestampMs: number
  participantId: number | null
  killerId: number | null
  victimId: number | null
  assistIds: number[]
  x: number | null
  y: number | null
  teamId: TeamId | null
  monsterType: string | null
  buildingType: string | null
  itemId: number | null
}

export type RiftTimeline = {
  matchId: string
  frameIntervalMs: number
  frames: RiftFrame[]
  events: RiftEvent[]
}

export type RiftRank = {
  queueType: string
  tier: RankTier
  division: string
  leaguePoints: number
  wins: number
  losses: number
}

export type RiftAccount = {
  puuid: string
  gameName: string
  tagLine: string
}

export type RiftMastery = {
  championId: number
  championLevel: number
  championPoints: number
  lastPlayTime: string
}

/**
 * One participant's game reduced to the analysis unit used by every analytics
 * module. Series are per minute, index 0 = minute 0, until the last frame.
 */
export type ParticipantGame = {
  matchId: string
  puuid: string
  patch: string
  startedAt: string
  durationMin: number
  rankTier: RankTier | null
  win: boolean
  role: Role
  teamId: TeamId
  championId: number
  opponentChampionId: number | null
  /** Same-team champion in the paired role (BOTTOM with UTILITY, others none). */
  partnerChampionId: number | null
  kills: number
  deaths: number
  assists: number
  cs: number
  gold: number
  visionScore: number
  damageToChampions: number
  damageTaken: number
  /** Share of the team's champion damage, 0..1. */
  damageShare: number
  /** (kills + assists) / team kills, 0..1. */
  killParticipation: number
  /** Share of team damage taken, 0..1. */
  damageTakenShare: number
  /** Share of team elite monsters secured while the player took part in the fight window. */
  objectiveParticipation: number | null
  turretKills: number
  items: number[]
  keystone: number | null
  /** Lane gold difference against the opponent in the same role, per minute. */
  goldDiff: number[]
  xpDiff: number[]
  csDiff: number[]
  /** Team gold difference (own team minus enemy), per minute. */
  teamGoldDiff: number[]
  /** Cumulative own kills per minute. */
  killsSeries: number[]
  /** Cumulative own deaths per minute. */
  deathsSeries: number[]
  /** Session grouping: games separated by less than 60 minutes. Null for population rows. */
  sessionIndex: number | null
  sessionId: string | null
}
