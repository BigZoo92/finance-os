/**
 * Direct in-memory mapping of a simulated match to the domain model, used for
 * the large synthetic population where serializing and re-validating Riot
 * payloads would only cost time. `to-domain.test.ts` proves it equals the
 * normalizer output of the Riot-shaped payloads for the same simulation.
 */
import type { RiftEvent, RiftMatch, RiftTimeline } from '../model'
import { patchFromGameVersion } from '../riot/normalize'
import { championById } from '../static/champions'
import { toRiotMatchPayload } from './riot-payloads'
import { levelFromXp, type SimMatch } from './simulate'

export const simToDomainMatch = (sim: SimMatch, platformId = 'EUW1'): RiftMatch => {
  const payload = toRiotMatchPayload(sim, platformId)
  const { totals } = sim
  const lastFrame = sim.frames[sim.frames.length - 1]
  return {
    matchId: sim.matchId,
    platformId,
    queueId: 420,
    gameVersion: payload.info.gameVersion,
    patch: patchFromGameVersion(payload.info.gameVersion),
    startedAt: new Date(sim.startMs).toISOString(),
    durationS: sim.durationS,
    participants: sim.slots.map((slot, index) => ({
      participantId: slot.participantId,
      puuid: slot.puuid,
      riotId: slot.gameName && slot.tagLine ? `${slot.gameName}#${slot.tagLine}` : null,
      teamId: slot.teamId,
      championId: slot.championId,
      championName: championById(slot.championId)?.key ?? `Champion${slot.championId}`,
      role: slot.role,
      win: slot.teamId === sim.winner,
      kills: totals.kills[index] ?? 0,
      deaths: totals.deaths[index] ?? 0,
      assists: totals.assists[index] ?? 0,
      goldEarned: lastFrame?.gold[index] ?? 0,
      cs: lastFrame?.cs[index] ?? 0,
      visionScore: totals.visionScore[index] ?? 0,
      wardsPlaced: totals.wards[index] ?? 0,
      controlWardsPlaced: totals.controlWards[index] ?? 0,
      damageToChampions: totals.damageToChampions[index] ?? 0,
      damageTaken: totals.damageTaken[index] ?? 0,
      damageToObjectives: totals.damageToObjectives[index] ?? 0,
      damageToBuildings: totals.damageToBuildings[index] ?? 0,
      turretKills: totals.turretKills[index] ?? 0,
      champLevel: levelFromXp(lastFrame?.xp[index] ?? 0),
      items: (totals.items[index] ?? []).slice(0, 6),
      keystone: slot.keystone,
      primaryStyle: slot.primaryStyle,
      subStyle: slot.subStyle,
      firstBloodKill: totals.firstBlood === slot.participantId,
      pentaKills: 0,
    })),
    teams: ([100, 200] as const).map(teamId => ({
      teamId,
      win: teamId === sim.winner,
      bans: sim.bans[teamId].filter(id => id > 0),
      dragons: sim.teams[teamId].dragons,
      barons: sim.teams[teamId].barons,
      heralds: sim.teams[teamId].heralds,
      towers: sim.teams[teamId].towers,
    })),
  }
}

/** Timeline restricted to what the population analytics need (frames, kills, objectives). */
export const simToDomainTimeline = (
  sim: SimMatch,
  options: { lean?: boolean } = {}
): RiftTimeline => {
  const events: RiftEvent[] = []
  sim.events.forEach(event => {
    const base = {
      id: '',
      timestampMs: event.timestampMs,
      participantId: null,
      killerId: null,
      victimId: null,
      assistIds: [] as number[],
      x: null,
      y: null,
      teamId: null,
      monsterType: null,
      buildingType: null,
      itemId: null,
    }
    switch (event.kind) {
      case 'kill':
        events.push({
          ...base,
          type: 'CHAMPION_KILL',
          killerId: event.killerId,
          victimId: event.victimId,
          assistIds: event.assistIds,
          x: event.x,
          y: event.y,
        })
        break
      case 'monster':
        events.push({
          ...base,
          type: 'ELITE_MONSTER_KILL',
          killerId: event.killerId,
          teamId: event.teamId,
          monsterType: event.monsterType,
          x: event.x,
          y: event.y,
        })
        break
      case 'building':
        events.push({
          ...base,
          type: 'BUILDING_KILL',
          killerId: event.killerId,
          teamId: event.teamId,
          buildingType: 'TOWER_BUILDING',
          x: event.x,
          y: event.y,
        })
        break
      case 'item':
        if (!options.lean)
          events.push({
            ...base,
            type: 'ITEM_PURCHASED',
            participantId: event.participantId,
            itemId: event.itemId,
          })
        break
      case 'ward':
        if (!options.lean)
          events.push({ ...base, type: 'WARD_PLACED', participantId: event.participantId })
        break
    }
  })
  // Same ordering as the Riot serialization: grouped by frame, then by time.
  const frameOf = (timestampMs: number) =>
    Math.min(Math.floor(timestampMs / 60_000) + 1, sim.frames.length - 1)
  const ordered = events
    .map((event, order) => ({ event, order }))
    .sort(
      (left, right) =>
        frameOf(left.event.timestampMs) - frameOf(right.event.timestampMs) ||
        left.order - right.order
    )
    .map(({ event }, index) => ({ ...event, id: `${sim.matchId}:e${index}` }))
  return {
    matchId: sim.matchId,
    frameIntervalMs: 60_000,
    frames: sim.frames.map((frame, minute) => ({
      minute,
      timestampMs: minute * 60_000,
      participants: sim.slots.map((slot, index) => ({
        participantId: slot.participantId,
        x: frame.x[index] ?? 0,
        y: frame.y[index] ?? 0,
        totalGold: frame.gold[index] ?? 0,
        xp: frame.xp[index] ?? 0,
        level: levelFromXp(frame.xp[index] ?? 0),
        cs: frame.cs[index] ?? 0,
      })),
    })),
    events: ordered,
  }
}
