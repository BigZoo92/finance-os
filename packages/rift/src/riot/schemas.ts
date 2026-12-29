/**
 * Zod schemas for the Riot payloads RIFT//OS reads. Unknown keys are stripped
 * (z.object default), which also minimizes what reaches the domain model.
 * References:
 * - Match-V5 MatchDto / MatchTimelineDto: https://developer.riotgames.com/apis#match-v5
 * - Account-V1 AccountDto: https://developer.riotgames.com/apis#account-v1
 * - League-V4 LeagueEntryDTO: https://developer.riotgames.com/apis#league-v4
 * - Champion-Mastery-V4 ChampionMasteryDto: https://developer.riotgames.com/apis#champion-mastery-v4
 */
import { z } from 'zod'

const int = z.number().int()
const num = z.number()

export const riotPerkStyleSchema = z.object({
  description: z.string(),
  style: int,
  selections: z.array(z.object({ perk: int })),
})

export const riotParticipantSchema = z.object({
  puuid: z.string().min(1),
  riotIdGameName: z.string().optional(),
  riotIdTagline: z.string().optional(),
  participantId: int,
  teamId: z.union([z.literal(100), z.literal(200)]),
  championId: int,
  championName: z.string(),
  teamPosition: z.string(),
  individualPosition: z.string().optional(),
  win: z.boolean(),
  kills: int,
  deaths: int,
  assists: int,
  goldEarned: int,
  totalMinionsKilled: int,
  neutralMinionsKilled: int,
  visionScore: int,
  wardsPlaced: int,
  detectorWardsPlaced: int.optional(),
  totalDamageDealtToChampions: int,
  totalDamageTaken: int,
  damageDealtToObjectives: int,
  damageDealtToBuildings: int.optional(),
  turretKills: int,
  champLevel: int,
  item0: int,
  item1: int,
  item2: int,
  item3: int,
  item4: int,
  item5: int,
  item6: int,
  perks: z.object({ styles: z.array(riotPerkStyleSchema) }),
  firstBloodKill: z.boolean(),
  pentaKills: int.optional(),
  spell1Casts: int.optional(),
  spell2Casts: int.optional(),
  spell3Casts: int.optional(),
  spell4Casts: int.optional(),
})

export const riotTeamSchema = z.object({
  teamId: z.union([z.literal(100), z.literal(200)]),
  win: z.boolean(),
  bans: z.array(z.object({ championId: int, pickTurn: int })),
  objectives: z.object({
    baron: z.object({ first: z.boolean(), kills: int }),
    dragon: z.object({ first: z.boolean(), kills: int }),
    riftHerald: z.object({ first: z.boolean(), kills: int }),
    tower: z.object({ first: z.boolean(), kills: int }),
  }),
})

export const riotMatchSchema = z.object({
  metadata: z.object({
    dataVersion: z.string(),
    matchId: z.string().min(1),
    participants: z.array(z.string()),
  }),
  info: z.object({
    gameCreation: int,
    gameDuration: int,
    gameStartTimestamp: int,
    gameEndTimestamp: int.optional(),
    gameMode: z.string(),
    gameVersion: z.string(),
    mapId: int,
    platformId: z.string(),
    queueId: int,
    participants: z.array(riotParticipantSchema).length(10),
    teams: z.array(riotTeamSchema).length(2),
  }),
})
export type RiotMatchDto = z.infer<typeof riotMatchSchema>

const positionSchema = z.object({ x: num, y: num })

export const riotParticipantFrameSchema = z.object({
  participantId: int,
  position: positionSchema,
  currentGold: int,
  totalGold: int,
  xp: int,
  level: int,
  minionsKilled: int,
  jungleMinionsKilled: int,
})

export const riotTimelineEventSchema = z.object({
  type: z.string(),
  timestamp: int,
  participantId: int.optional(),
  killerId: int.optional(),
  victimId: int.optional(),
  assistingParticipantIds: z.array(int).optional(),
  position: positionSchema.optional(),
  killerTeamId: int.optional(),
  teamId: int.optional(),
  monsterType: z.string().optional(),
  monsterSubType: z.string().optional(),
  buildingType: z.string().optional(),
  itemId: int.optional(),
  wardType: z.string().optional(),
  creatorId: int.optional(),
})

export const riotTimelineSchema = z.object({
  metadata: z.object({
    dataVersion: z.string(),
    matchId: z.string().min(1),
    participants: z.array(z.string()),
  }),
  info: z.object({
    frameInterval: int,
    frames: z.array(
      z.object({
        timestamp: int,
        participantFrames: z.record(z.string(), riotParticipantFrameSchema),
        events: z.array(riotTimelineEventSchema),
      })
    ),
    participants: z.array(z.object({ participantId: int, puuid: z.string() })).optional(),
  }),
})
export type RiotTimelineDto = z.infer<typeof riotTimelineSchema>

export const riotAccountSchema = z.object({
  puuid: z.string().min(1),
  gameName: z.string(),
  tagLine: z.string(),
})

export const riotLeagueEntrySchema = z.object({
  queueType: z.string(),
  tier: z.enum([
    'IRON',
    'BRONZE',
    'SILVER',
    'GOLD',
    'PLATINUM',
    'EMERALD',
    'DIAMOND',
    'MASTER',
    'GRANDMASTER',
    'CHALLENGER',
  ]),
  rank: z.string(),
  leaguePoints: int,
  wins: int,
  losses: int,
})
export const riotLeagueEntriesSchema = z.array(riotLeagueEntrySchema)

export const riotMasterySchema = z.object({
  championId: int,
  championLevel: int,
  championPoints: int,
  lastPlayTime: int,
})
export const riotMasteriesSchema = z.array(riotMasterySchema)

/** Data Dragon `champion.json` (only the fields RIFT//OS reads). */
export const ddragonChampionListSchema = z.object({
  version: z.string(),
  data: z.record(
    z.string(),
    z.object({ id: z.string(), key: z.string(), name: z.string(), tags: z.array(z.string()) })
  ),
})
