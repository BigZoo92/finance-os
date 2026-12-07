/**
 * Reduce normalized matches and timelines to `ParticipantGame` analysis units,
 * and group a player's games into sessions.
 */
import type { ParticipantGame, RiftMatch, RiftParticipant, RiftTimeline } from '../model'
import type { RankTier } from '../static/index'

const PARTNER_ROLE: Partial<Record<string, string>> = { BOTTOM: 'UTILITY', UTILITY: 'BOTTOM' }

/** Distance (map units) within which a participant counts as present at an objective. */
export const OBJECTIVE_PRESENCE_RADIUS = 3000

const safeRatio = (numerator: number, denominator: number) =>
  denominator > 0 ? numerator / denominator : 0

export const toParticipantGames = (
  match: RiftMatch,
  timeline: RiftTimeline | null,
  options: { rankTier?: RankTier | null; puuid?: string } = {}
): ParticipantGame[] => {
  const participants = options.puuid
    ? match.participants.filter(participant => participant.puuid === options.puuid)
    : match.participants
  const teamTotals = new Map<number, { kills: number; damage: number; taken: number }>()
  for (const participant of match.participants) {
    const totals = teamTotals.get(participant.teamId) ?? { kills: 0, damage: 0, taken: 0 }
    totals.kills += participant.kills
    totals.damage += participant.damageToChampions
    totals.taken += participant.damageTaken
    teamTotals.set(participant.teamId, totals)
  }

  return participants
    .filter(
      (
        participant
      ): participant is RiftParticipant & { role: NonNullable<RiftParticipant['role']> } =>
        participant.role !== null
    )
    .map(participant => {
      const opponent = match.participants.find(
        other => other.teamId !== participant.teamId && other.role === participant.role
      )
      const partnerRole = PARTNER_ROLE[participant.role]
      const partner = partnerRole
        ? match.participants.find(
            other => other.teamId === participant.teamId && other.role === partnerRole
          )
        : undefined
      const totals = teamTotals.get(participant.teamId) ?? { kills: 0, damage: 0, taken: 0 }
      const series = timeline ? buildSeries(match, timeline, participant, opponent) : null
      return {
        matchId: match.matchId,
        puuid: participant.puuid,
        patch: match.patch,
        startedAt: match.startedAt,
        durationMin: match.durationS / 60,
        rankTier: options.rankTier ?? null,
        win: participant.win,
        role: participant.role,
        teamId: participant.teamId,
        championId: participant.championId,
        opponentChampionId: opponent?.championId ?? null,
        partnerChampionId: partner?.championId ?? null,
        kills: participant.kills,
        deaths: participant.deaths,
        assists: participant.assists,
        cs: participant.cs,
        gold: participant.goldEarned,
        visionScore: participant.visionScore,
        damageToChampions: participant.damageToChampions,
        damageTaken: participant.damageTaken,
        damageShare: safeRatio(participant.damageToChampions, totals.damage),
        killParticipation: safeRatio(participant.kills + participant.assists, totals.kills),
        damageTakenShare: safeRatio(participant.damageTaken, totals.taken),
        objectiveParticipation: series?.objectiveParticipation ?? null,
        turretKills: participant.turretKills,
        items: participant.items,
        keystone: participant.keystone,
        goldDiff: series?.goldDiff ?? [],
        xpDiff: series?.xpDiff ?? [],
        csDiff: series?.csDiff ?? [],
        teamGoldDiff: series?.teamGoldDiff ?? [],
        killsSeries: series?.killsSeries ?? [],
        deathsSeries: series?.deathsSeries ?? [],
        sessionIndex: null,
        sessionId: null,
      }
    })
}

const buildSeries = (
  match: RiftMatch,
  timeline: RiftTimeline,
  participant: RiftParticipant,
  opponent: RiftParticipant | undefined
) => {
  const goldDiff: number[] = []
  const xpDiff: number[] = []
  const csDiff: number[] = []
  const teamGoldDiff: number[] = []
  const killsSeries: number[] = []
  const deathsSeries: number[] = []
  const teamOf = new Map(match.participants.map(p => [p.participantId, p.teamId]))
  const killTimes: number[] = []
  const deathTimes: number[] = []
  for (const event of timeline.events) {
    if (event.type !== 'CHAMPION_KILL') continue
    if (event.killerId === participant.participantId) killTimes.push(event.timestampMs)
    if (event.victimId === participant.participantId) deathTimes.push(event.timestampMs)
  }

  for (const frame of timeline.frames) {
    const own = frame.participants.find(p => p.participantId === participant.participantId)
    const opp = opponent
      ? frame.participants.find(p => p.participantId === opponent.participantId)
      : undefined
    goldDiff.push(own && opp ? own.totalGold - opp.totalGold : 0)
    xpDiff.push(own && opp ? own.xp - opp.xp : 0)
    csDiff.push(own && opp ? own.cs - opp.cs : 0)
    let teamGold = 0
    for (const p of frame.participants) {
      teamGold += teamOf.get(p.participantId) === participant.teamId ? p.totalGold : -p.totalGold
    }
    teamGoldDiff.push(teamGold)
    const upTo = frame.timestampMs
    killsSeries.push(killTimes.filter(time => time <= upTo).length)
    deathsSeries.push(deathTimes.filter(time => time <= upTo).length)
  }

  let teamObjectives = 0
  let present = 0
  for (const event of timeline.events) {
    if (event.type !== 'ELITE_MONSTER_KILL' || event.teamId !== participant.teamId) continue
    teamObjectives += 1
    if (event.killerId === participant.participantId) {
      present += 1
      continue
    }
    const minute = Math.floor(event.timestampMs / timeline.frameIntervalMs)
    const frame = timeline.frames[Math.min(minute, timeline.frames.length - 1)]
    const position = frame?.participants.find(p => p.participantId === participant.participantId)
    if (position && event.x !== null && event.y !== null) {
      const distance = Math.hypot(position.x - event.x, position.y - event.y)
      if (distance <= OBJECTIVE_PRESENCE_RADIUS) present += 1
    }
  }

  return {
    goldDiff,
    xpDiff,
    csDiff,
    teamGoldDiff,
    killsSeries,
    deathsSeries,
    objectiveParticipation: teamObjectives > 0 ? present / teamObjectives : null,
  }
}

/** Session gap: a new session starts when more than 60 minutes separate two games. */
export const SESSION_GAP_MINUTES = 60

/** Sort a player's games and assign `sessionId` and 1-based `sessionIndex`. */
export const assignSessions = (games: readonly ParticipantGame[]): ParticipantGame[] => {
  const sorted = [...games].sort((left, right) => left.startedAt.localeCompare(right.startedAt))
  let sessionNumber = 0
  let index = 0
  let previousEnd = Number.NEGATIVE_INFINITY
  return sorted.map(game => {
    const start = Date.parse(game.startedAt)
    if (start - previousEnd > SESSION_GAP_MINUTES * 60_000) {
      sessionNumber += 1
      index = 0
    }
    index += 1
    previousEnd = start + game.durationMin * 60_000
    return { ...game, sessionId: `s${sessionNumber}`, sessionIndex: index }
  })
}
