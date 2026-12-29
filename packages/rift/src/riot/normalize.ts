/**
 * Riot payload normalizers: validate with the Zod schemas, then map to the domain
 * model. Never throws on bad input: returns `{ ok: false, issues }` so the worker
 * can mark the raw document as rejected without crashing the batch.
 */
import type { z } from 'zod'
import type {
  RiftAccount,
  RiftEvent,
  RiftEventType,
  RiftFrame,
  RiftMastery,
  RiftMatch,
  RiftParticipant,
  RiftRank,
  RiftTimeline,
  TeamId,
} from '../model'
import { ROLES, type Role } from '../static/champions'
import {
  riotAccountSchema,
  riotLeagueEntriesSchema,
  riotMasteriesSchema,
  riotMatchSchema,
  riotTimelineSchema,
} from './schemas'

export type NormalizeResult<T> = { ok: true; value: T } | { ok: false; issues: string[] }

const toIssues = (error: z.ZodError) =>
  error.issues.slice(0, 10).map(issue => `${issue.path.join('.') || '(root)'}: ${issue.message}`)

/** `16.21.712.4005` → `16.21`. */
export const patchFromGameVersion = (gameVersion: string) => {
  const [major, minor] = gameVersion.split('.')
  return major && minor ? `${major}.${minor}` : gameVersion
}

const toRole = (value: string): Role | null =>
  (ROLES as readonly string[]).includes(value) ? (value as Role) : null

const toTeamId = (value: number | undefined): TeamId | null =>
  value === 100 || value === 200 ? value : null

export const normalizeMatch = (payload: unknown): NormalizeResult<RiftMatch> => {
  const parsed = riotMatchSchema.safeParse(payload)
  if (!parsed.success) return { ok: false, issues: toIssues(parsed.error) }
  const { metadata, info } = parsed.data

  const participants: RiftParticipant[] = info.participants.map(participant => {
    const primary = participant.perks.styles.find(style => style.description === 'primaryStyle')
    const sub = participant.perks.styles.find(style => style.description === 'subStyle')
    const items = [
      participant.item0,
      participant.item1,
      participant.item2,
      participant.item3,
      participant.item4,
      participant.item5,
    ].filter(item => item > 0)
    const { spell1Casts, spell2Casts, spell3Casts, spell4Casts } = participant
    const abilityCasts: RiftParticipant['abilityCasts'] =
      spell1Casts === undefined ||
      spell2Casts === undefined ||
      spell3Casts === undefined ||
      spell4Casts === undefined
        ? undefined
        : [spell1Casts, spell2Casts, spell3Casts, spell4Casts]
    return {
      participantId: participant.participantId,
      puuid: participant.puuid,
      riotId:
        participant.riotIdGameName && participant.riotIdTagline
          ? `${participant.riotIdGameName}#${participant.riotIdTagline}`
          : null,
      teamId: participant.teamId,
      championId: participant.championId,
      championName: participant.championName,
      role: toRole(participant.teamPosition),
      win: participant.win,
      kills: participant.kills,
      deaths: participant.deaths,
      assists: participant.assists,
      goldEarned: participant.goldEarned,
      cs: participant.totalMinionsKilled + participant.neutralMinionsKilled,
      visionScore: participant.visionScore,
      wardsPlaced: participant.wardsPlaced,
      controlWardsPlaced: participant.detectorWardsPlaced ?? 0,
      damageToChampions: participant.totalDamageDealtToChampions,
      damageTaken: participant.totalDamageTaken,
      damageToObjectives: participant.damageDealtToObjectives,
      damageToBuildings: participant.damageDealtToBuildings ?? 0,
      turretKills: participant.turretKills,
      champLevel: participant.champLevel,
      items,
      keystone: primary?.selections[0]?.perk ?? null,
      primaryStyle: primary?.style ?? null,
      subStyle: sub?.style ?? null,
      firstBloodKill: participant.firstBloodKill,
      pentaKills: participant.pentaKills ?? 0,
      ...(abilityCasts ? { abilityCasts } : {}),
    }
  })

  return {
    ok: true,
    value: {
      matchId: metadata.matchId,
      platformId: info.platformId,
      queueId: info.queueId,
      gameVersion: info.gameVersion,
      patch: patchFromGameVersion(info.gameVersion),
      startedAt: new Date(info.gameStartTimestamp).toISOString(),
      durationS: info.gameDuration,
      participants,
      teams: info.teams.map(team => ({
        teamId: team.teamId,
        win: team.win,
        bans: team.bans.map(ban => ban.championId).filter(id => id > 0),
        dragons: team.objectives.dragon.kills,
        barons: team.objectives.baron.kills,
        heralds: team.objectives.riftHerald.kills,
        towers: team.objectives.tower.kills,
      })),
    },
  }
}

const KEPT_EVENTS: ReadonlySet<string> = new Set<RiftEventType>([
  'CHAMPION_KILL',
  'ELITE_MONSTER_KILL',
  'BUILDING_KILL',
  'ITEM_PURCHASED',
  'WARD_PLACED',
])

export const normalizeTimeline = (payload: unknown): NormalizeResult<RiftTimeline> => {
  const parsed = riotTimelineSchema.safeParse(payload)
  if (!parsed.success) return { ok: false, issues: toIssues(parsed.error) }
  const { metadata, info } = parsed.data
  const interval = info.frameInterval > 0 ? info.frameInterval : 60_000

  const frames: RiftFrame[] = info.frames.map(frame => ({
    minute: Math.round(frame.timestamp / interval),
    timestampMs: frame.timestamp,
    participants: Object.values(frame.participantFrames)
      .map(participantFrame => ({
        participantId: participantFrame.participantId,
        x: participantFrame.position.x,
        y: participantFrame.position.y,
        totalGold: participantFrame.totalGold,
        xp: participantFrame.xp,
        level: participantFrame.level,
        cs: participantFrame.minionsKilled + participantFrame.jungleMinionsKilled,
      }))
      .sort((left, right) => left.participantId - right.participantId),
  }))

  const events: RiftEvent[] = []
  let index = 0
  for (const frame of info.frames) {
    for (const event of frame.events) {
      if (!KEPT_EVENTS.has(event.type)) continue
      const type = event.type as RiftEventType
      // BUILDING_KILL.teamId is the team that owned the building: credit the other team.
      const creditedTeam =
        type === 'BUILDING_KILL'
          ? toTeamId(event.teamId === 100 ? 200 : event.teamId === 200 ? 100 : undefined)
          : toTeamId(event.killerTeamId ?? event.teamId)
      events.push({
        id: `${metadata.matchId}:e${index}`,
        type,
        timestampMs: event.timestamp,
        participantId: event.participantId ?? event.creatorId ?? null,
        killerId: event.killerId ?? null,
        victimId: event.victimId ?? null,
        assistIds: event.assistingParticipantIds ?? [],
        x: event.position?.x ?? null,
        y: event.position?.y ?? null,
        teamId: creditedTeam,
        monsterType: event.monsterType ?? null,
        buildingType: event.buildingType ?? null,
        itemId: event.itemId ?? null,
      })
      index += 1
    }
  }

  return {
    ok: true,
    value: { matchId: metadata.matchId, frameIntervalMs: interval, frames, events },
  }
}

export const normalizeAccount = (payload: unknown): NormalizeResult<RiftAccount> => {
  const parsed = riotAccountSchema.safeParse(payload)
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, issues: toIssues(parsed.error) }
}

/** Official rank only (League-V4). Returns the ranked solo entry when present. */
export const normalizeLeagueEntries = (payload: unknown): NormalizeResult<RiftRank[]> => {
  const parsed = riotLeagueEntriesSchema.safeParse(payload)
  if (!parsed.success) return { ok: false, issues: toIssues(parsed.error) }
  return {
    ok: true,
    value: parsed.data.map(entry => ({
      queueType: entry.queueType,
      tier: entry.tier,
      division: entry.rank,
      leaguePoints: entry.leaguePoints,
      wins: entry.wins,
      losses: entry.losses,
    })),
  }
}

export const normalizeMasteries = (payload: unknown): NormalizeResult<RiftMastery[]> => {
  const parsed = riotMasteriesSchema.safeParse(payload)
  if (!parsed.success) return { ok: false, issues: toIssues(parsed.error) }
  return {
    ok: true,
    value: parsed.data.map(entry => ({
      championId: entry.championId,
      championLevel: entry.championLevel,
      championPoints: entry.championPoints,
      lastPlayTime: new Date(entry.lastPlayTime).toISOString(),
    })),
  }
}
