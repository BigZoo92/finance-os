/**
 * Serialize a simulated match into payloads shaped exactly like Riot Match-V5
 * `MatchDto` and `MatchTimelineDto`, so the showcase flows through the same
 * normalizer as collected data. Every value is SYNTHETIC.
 */
import { championById } from '../static/champions'
import { levelFromXp, type SimMatch } from './simulate'

const TRINKET = 3340

export const toRiotMatchPayload = (sim: SimMatch, platformId = 'EUW1') => {
  const { totals } = sim
  return {
    metadata: {
      dataVersion: '2',
      matchId: sim.matchId,
      participants: sim.slots.map(slot => slot.puuid),
    },
    info: {
      endOfGameResult: 'GameComplete',
      gameCreation: sim.startMs - 90_000,
      gameDuration: sim.durationS,
      gameEndTimestamp: sim.startMs + sim.durationS * 1000,
      gameId: Number(sim.matchId.split('_')[1] ?? 0),
      gameMode: 'CLASSIC',
      gameName: `teambuilder-match-${sim.matchId}`,
      gameStartTimestamp: sim.startMs,
      gameType: 'MATCHED_GAME',
      gameVersion: `${sim.patch}.${600 + (Number(sim.patch.split('.')[1]) % 50)}.4419`,
      mapId: 11,
      platformId,
      queueId: 420,
      tournamentCode: '',
      participants: sim.slots.map((slot, index) => {
        const items = [...(totals.items[index] ?? [])].slice(0, 6)
        while (items.length < 6) items.push(0)
        const lastFrame = sim.frames[sim.frames.length - 1]
        const champion = championById(slot.championId)
        const teamKills = sim.slots.reduce(
          (sum, other, otherIndex) =>
            sum + (other.teamId === slot.teamId ? (totals.kills[otherIndex] ?? 0) : 0),
          0
        )
        return {
          allInPings: 0,
          assists: totals.assists[index] ?? 0,
          champLevel: levelFromXp(lastFrame?.xp[index] ?? 0),
          championId: slot.championId,
          championName: champion?.key ?? `Champion${slot.championId}`,
          damageDealtToBuildings: totals.damageToBuildings[index] ?? 0,
          damageDealtToObjectives: totals.damageToObjectives[index] ?? 0,
          deaths: totals.deaths[index] ?? 0,
          detectorWardsPlaced: totals.controlWards[index] ?? 0,
          firstBloodKill: totals.firstBlood === slot.participantId,
          gameEndedInEarlySurrender: false,
          goldEarned: lastFrame?.gold[index] ?? 0,
          goldSpent: Math.round((lastFrame?.gold[index] ?? 0) * 0.92),
          individualPosition: slot.role,
          item0: items[0],
          item1: items[1],
          item2: items[2],
          item3: items[3],
          item4: items[4],
          item5: items[5],
          item6: TRINKET,
          kills: totals.kills[index] ?? 0,
          lane: slot.role === 'UTILITY' ? 'BOTTOM' : slot.role,
          neutralMinionsKilled: slot.role === 'JUNGLE' ? (lastFrame?.cs[index] ?? 0) : 0,
          participantId: slot.participantId,
          pentaKills: 0,
          perks: {
            statPerks: { defense: 5001, flex: 5008, offense: 5005 },
            styles: [
              {
                description: 'primaryStyle',
                selections: [{ perk: slot.keystone, var1: 0, var2: 0, var3: 0 }],
                style: slot.primaryStyle,
              },
              {
                description: 'subStyle',
                selections: [],
                style: slot.subStyle,
              },
            ],
          },
          puuid: slot.puuid,
          riotIdGameName: slot.gameName ?? '',
          riotIdTagline: slot.tagLine ?? '',
          role: slot.role === 'UTILITY' ? 'SUPPORT' : 'SOLO',
          summoner1Id: 4,
          summoner2Id: slot.role === 'JUNGLE' ? 11 : 14,
          teamId: slot.teamId,
          teamPosition: slot.role,
          timePlayed: sim.durationS,
          totalDamageDealtToChampions: totals.damageToChampions[index] ?? 0,
          totalDamageTaken: totals.damageTaken[index] ?? 0,
          totalMinionsKilled: slot.role === 'JUNGLE' ? 0 : (lastFrame?.cs[index] ?? 0),
          turretKills: totals.turretKills[index] ?? 0,
          visionScore: totals.visionScore[index] ?? 0,
          wardsKilled: 0,
          wardsPlaced: totals.wards[index] ?? 0,
          win: slot.teamId === sim.winner,
          challenges: {
            killParticipation:
              teamKills > 0
                ? ((totals.kills[index] ?? 0) + (totals.assists[index] ?? 0)) / teamKills
                : 0,
          },
        }
      }),
      teams: ([100, 200] as const).map(teamId => ({
        teamId,
        win: teamId === sim.winner,
        bans: sim.bans[teamId].map((championId, pickTurn) => ({
          championId,
          pickTurn: pickTurn + 1,
        })),
        objectives: {
          baron: { first: false, kills: sim.teams[teamId].barons },
          champion: {
            first: false,
            kills: sim.slots.reduce(
              (sum, slot, index) => sum + (slot.teamId === teamId ? (totals.kills[index] ?? 0) : 0),
              0
            ),
          },
          dragon: { first: false, kills: sim.teams[teamId].dragons },
          inhibitor: { first: false, kills: 0 },
          riftHerald: { first: false, kills: sim.teams[teamId].heralds },
          tower: { first: false, kills: sim.teams[teamId].towers },
        },
      })),
    },
  }
}

export const toRiotTimelinePayload = (sim: SimMatch) => {
  const eventsByFrame = new Map<number, unknown[]>()
  for (const event of sim.events) {
    const frame = Math.min(Math.floor(event.timestampMs / 60_000) + 1, sim.frames.length - 1)
    const list = eventsByFrame.get(frame) ?? []
    switch (event.kind) {
      case 'kill':
        list.push({
          assistingParticipantIds: event.assistIds.length > 0 ? event.assistIds : undefined,
          bounty: 300,
          killStreakLength: 0,
          killerId: event.killerId,
          position: { x: event.x, y: event.y },
          shutdownBounty: 0,
          timestamp: event.timestampMs,
          type: 'CHAMPION_KILL',
          victimId: event.victimId,
        })
        break
      case 'monster':
        list.push({
          killerId: event.killerId,
          killerTeamId: event.teamId,
          monsterType: event.monsterType,
          ...(event.monsterType === 'DRAGON' ? { monsterSubType: 'FIRE_DRAGON' } : {}),
          position: { x: event.x, y: event.y },
          timestamp: event.timestampMs,
          type: 'ELITE_MONSTER_KILL',
        })
        break
      case 'building':
        list.push({
          buildingType: 'TOWER_BUILDING',
          killerId: event.killerId,
          laneType: 'MID_LANE',
          position: { x: event.x, y: event.y },
          // Riot: teamId is the team that owned the destroyed building.
          teamId: event.teamId === 100 ? 200 : 100,
          timestamp: event.timestampMs,
          towerType: 'OUTER_TURRET',
          type: 'BUILDING_KILL',
        })
        break
      case 'item':
        list.push({
          itemId: event.itemId,
          participantId: event.participantId,
          timestamp: event.timestampMs,
          type: 'ITEM_PURCHASED',
        })
        break
      case 'ward':
        list.push({
          creatorId: event.participantId,
          timestamp: event.timestampMs,
          type: 'WARD_PLACED',
          wardType: 'YELLOW_TRINKET',
        })
        break
    }
    eventsByFrame.set(frame, list)
  }

  // Riot frames: one per minute boundary plus a final frame at game end.
  const frames = sim.frames.map((frame, minute) => ({
    events: (eventsByFrame.get(minute) ?? []).map(stripUndefined),
    participantFrames: Object.fromEntries(
      sim.slots.map((slot, index) => [
        String(slot.participantId),
        {
          championStats: {},
          currentGold: Math.round((frame.gold[index] ?? 0) * 0.08),
          damageStats: {},
          goldPerSecond: 0,
          jungleMinionsKilled: slot.role === 'JUNGLE' ? (frame.cs[index] ?? 0) : 0,
          level: levelFromXp(frame.xp[index] ?? 0),
          minionsKilled: slot.role === 'JUNGLE' ? 0 : (frame.cs[index] ?? 0),
          participantId: slot.participantId,
          position: { x: frame.x[index] ?? 0, y: frame.y[index] ?? 0 },
          timeEnemySpentControlled: 0,
          totalGold: frame.gold[index] ?? 0,
          xp: frame.xp[index] ?? 0,
        },
      ])
    ),
    timestamp: minute * 60_000,
  }))

  return {
    metadata: {
      dataVersion: '2',
      matchId: sim.matchId,
      participants: sim.slots.map(slot => slot.puuid),
    },
    info: {
      endOfGameResult: 'GameComplete',
      frameInterval: 60_000,
      frames,
      gameId: Number(sim.matchId.split('_')[1] ?? 0),
      participants: sim.slots.map(slot => ({
        participantId: slot.participantId,
        puuid: slot.puuid,
      })),
    },
  }
}

const stripUndefined = (value: unknown) =>
  Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined)
  )
