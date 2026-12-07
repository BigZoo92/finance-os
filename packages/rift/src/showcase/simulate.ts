/**
 * SYNTHETIC match simulator. A coarse minute-by-minute model (lane gold random
 * walks driven by latent skill and champion phase power, Poisson skirmishes,
 * objectives, towers, logistic outcome). It exists to produce a coherent,
 * labelled showcase and population with planted, documented effects. It is not
 * a model of League of Legends and its output is never presented as real data.
 */
import type { Rng } from '../core/rng'
import type { TeamId } from '../model'
import type { Role } from '../static/champions'
import { BOOTS } from '../static/items'
import { championTraits, patchPower } from './traits'

export type SimSlot = {
  participantId: number
  teamId: TeamId
  role: Role
  puuid: string
  gameName: string | null
  tagLine: string | null
  championId: number
  /** Latent skill for this game (includes planted personal modifiers). */
  skill: number
  farmSkill: number
  visionSkill: number
  /** Extra power applied before minute 15 and after minute 25 (planted champion profile). */
  earlyBonus: number
  lateBonus: number
  keystone: number
  primaryStyle: number
  subStyle: number
  coreItems: readonly [number, number, number]
}

export type SimEvent =
  | {
      kind: 'kill'
      timestampMs: number
      killerId: number
      victimId: number
      assistIds: number[]
      x: number
      y: number
    }
  | {
      kind: 'monster'
      timestampMs: number
      killerId: number
      teamId: TeamId
      monsterType: 'DRAGON' | 'RIFTHERALD' | 'BARON_NASHOR'
      x: number
      y: number
      presentIds: number[]
    }
  | {
      kind: 'building'
      timestampMs: number
      killerId: number
      /** Team that destroyed the building. */
      teamId: TeamId
      x: number
      y: number
    }
  | { kind: 'item'; timestampMs: number; participantId: number; itemId: number }
  | { kind: 'ward'; timestampMs: number; participantId: number }

export type SimFrame = {
  gold: number[]
  xp: number[]
  cs: number[]
  x: number[]
  y: number[]
}

export type SimMatch = {
  matchId: string
  startMs: number
  patch: string
  slots: SimSlot[]
  durationS: number
  winner: TeamId
  frames: SimFrame[]
  events: SimEvent[]
  bans: { 100: number[]; 200: number[] }
  totals: {
    kills: number[]
    deaths: number[]
    assists: number[]
    damageToChampions: number[]
    damageTaken: number[]
    damageToObjectives: number[]
    damageToBuildings: number[]
    turretKills: number[]
    wards: number[]
    controlWards: number[]
    visionScore: number[]
    items: number[][]
    firstBlood: number | null
  }
  teams: Record<TeamId, { dragons: number; barons: number; heralds: number; towers: number }>
}

const XP_LEVELS = [
  0, 280, 660, 1140, 1720, 2400, 3180, 4060, 5040, 6120, 7300, 8580, 9960, 11440, 13020, 14700,
  16480, 18360,
]
export const levelFromXp = (xp: number) => {
  let level = 1
  for (let index = 1; index < XP_LEVELS.length; index += 1) {
    if (xp >= (XP_LEVELS[index] ?? Number.POSITIVE_INFINITY)) level = index + 1
  }
  return level
}

const logistic = (value: number) => 1 / (1 + Math.exp(-value))

const DRAGON_PIT = { x: 9866, y: 4414 }
const BARON_PIT = { x: 5007, y: 10471 }
const BASE: Record<TeamId, { x: number; y: number }> = {
  100: { x: 560, y: 580 },
  200: { x: 14300, y: 14380 },
}

type Point = { x: number; y: number }
const LANES: Record<'TOP' | 'MIDDLE' | 'BOTTOM', Point[]> = {
  TOP: [
    { x: 980, y: 10440 },
    { x: 1500, y: 13400 },
    { x: 4320, y: 13880 },
  ],
  MIDDLE: [
    { x: 5850, y: 6400 },
    { x: 8950, y: 8510 },
  ],
  BOTTOM: [
    { x: 10500, y: 1030 },
    { x: 13450, y: 1550 },
    { x: 13870, y: 4500 },
  ],
}

/** Point along a polyline, t in [0, 1] from the blue side to the red side. */
const along = (points: Point[], t: number): Point => {
  const segments = points.length - 1
  const scaled = Math.min(Math.max(t, 0), 0.9999) * segments
  const index = Math.floor(scaled)
  const local = scaled - index
  const start = points[index] ?? points[0] ?? { x: 0, y: 0 }
  const end = points[index + 1] ?? start
  return { x: start.x + (end.x - start.x) * local, y: start.y + (end.y - start.y) * local }
}

const JUNGLE_CAMPS: Point[] = [
  { x: 3800, y: 6500 },
  { x: 2100, y: 8400 },
  { x: 7800, y: 5400 },
  { x: 8200, y: 2600 },
  { x: 6900, y: 4500 },
]
const mirror = (point: Point): Point => ({ x: 14870 - point.x, y: 14980 - point.y })

const clampMap = (value: number) => Math.min(14700, Math.max(0, Math.round(value)))

const otherTeam = (team: TeamId): TeamId => (team === 100 ? 200 : 100)

export type SimulateInput = {
  matchId: string
  startMs: number
  patch: string
  slots: SimSlot[]
  bans: { 100: number[]; 200: number[] }
  rng: Rng
}

export const simulateMatch = ({
  matchId,
  startMs,
  patch,
  slots,
  bans,
  rng,
}: SimulateInput): SimMatch => {
  const traits = slots.map(slot => championTraits(slot.championId))
  const champPower = slots.map(slot => patchPower(slot.championId, patch))
  const gold = slots.map(() => 500)
  const xp = slots.map(() => 0)
  const cs = slots.map(() => 0)
  const nextCore = slots.map(() => 0)
  const items: number[][] = slots.map(() => [])
  const totals: SimMatch['totals'] = {
    kills: slots.map(() => 0),
    deaths: slots.map(() => 0),
    assists: slots.map(() => 0),
    damageToChampions: slots.map(() => 0),
    damageTaken: slots.map(() => 0),
    damageToObjectives: slots.map(() => 0),
    damageToBuildings: slots.map(() => 0),
    turretKills: slots.map(() => 0),
    wards: slots.map(() => 0),
    controlWards: slots.map(() => 0),
    visionScore: slots.map(() => 0),
    items,
    firstBlood: null,
  }
  const teams: SimMatch['teams'] = {
    100: { dragons: 0, barons: 0, heralds: 0, towers: 0 },
    200: { dragons: 0, barons: 0, heralds: 0, towers: 0 },
  }
  const events: SimEvent[] = []
  const frames: SimFrame[] = []
  const lanePush = new Map<Role, number>()
  const indexOf = (participantId: number) => participantId - 1
  const teamMembers = (team: TeamId) => slots.filter(slot => slot.teamId === team)
  const opponentOf = (slot: SimSlot) =>
    slots.find(other => other.teamId !== slot.teamId && other.role === slot.role)

  const targetEnd = Math.round(Math.min(44, Math.max(21, rng.normal(30.5, 5))))
  let deadUntil = slots.map(() => -1)
  let minute = 0
  let ended = false
  let winner: TeamId = 100

  const power = (index: number, m: number) => {
    const slot = slots[index]
    const trait = traits[index]
    if (!slot || !trait) return 0
    const early = Math.max(0, 1 - m / 22)
    const late = Math.min(1, m / 32)
    return (
      slot.skill +
      champPower[index]! +
      trait.early * early * 0.9 +
      trait.scaling * late * 0.9 +
      (m < 15 ? slot.earlyBonus : 0) +
      (m >= 25 ? slot.lateBonus : 0)
    )
  }

  const teamPower = (team: TeamId, m: number) =>
    slots.reduce((sum, slot, index) => sum + (slot.teamId === team ? power(index, m) : 0), 0)

  const teamGold = (team: TeamId) =>
    slots.reduce((sum, slot, index) => sum + (slot.teamId === team ? (gold[index] ?? 0) : 0), 0)

  while (!ended) {
    const m = minute
    const intervalStart = m * 60_000
    // Decide this minute's events first so frame m can place participants at them.
    const minuteEvents: SimEvent[] = []
    const atObjective = new Set<number>()
    let objectivePoint: Point | null = null

    if (m >= 1) {
      const teamDiff = teamPower(100, m) - teamPower(200, m)
      const goldDiff = teamGold(100) - teamGold(200)

      // Objectives
      const dragonMinute = m >= 6 && (m - 6) % 5 === 0
      const heraldMinute = m === 9 || m === 15
      const baronMinute = m >= 21 && (m - 21) % 6 === 0
      const objectiveType = baronMinute
        ? ('BARON_NASHOR' as const)
        : dragonMinute
          ? ('DRAGON' as const)
          : heraldMinute
            ? ('RIFTHERALD' as const)
            : null
      if (objectiveType) {
        const jungle100 = slots.findIndex(slot => slot.teamId === 100 && slot.role === 'JUNGLE')
        const jungle200 = slots.findIndex(slot => slot.teamId === 200 && slot.role === 'JUNGLE')
        const jungleDiff =
          (jungle100 >= 0 ? power(jungle100, m) + traits[jungle100]!.objective : 0) -
          (jungle200 >= 0 ? power(jungle200, m) + traits[jungle200]!.objective : 0)
        const p100 = logistic(goldDiff / 3500 + jungleDiff * 0.6 + teamDiff * 0.15)
        const team: TeamId = rng.bool(p100) ? 100 : 200
        const point =
          objectiveType === 'BARON_NASHOR' || objectiveType === 'RIFTHERALD'
            ? BARON_PIT
            : DRAGON_PIT
        objectivePoint = point
        const members = teamMembers(team)
        const present = members.filter(slot => {
          const index = indexOf(slot.participantId)
          const base =
            slot.role === 'JUNGLE'
              ? 0.95
              : m < 14
                ? slot.role === 'BOTTOM' || slot.role === 'UTILITY'
                  ? 0.55
                  : 0.25
                : 0.6
          return (
            deadUntil[index]! < m &&
            rng.bool(Math.min(0.97, base + traits[index]!.objective * 0.15))
          )
        })
        const jungler = members.find(slot => slot.role === 'JUNGLE')
        const killer = jungler && present.includes(jungler) ? jungler : (present[0] ?? members[0]!)
        if (!present.includes(killer)) present.push(killer)
        for (const slot of present) {
          atObjective.add(slot.participantId)
          totals.damageToObjectives[indexOf(slot.participantId)]! += Math.round(
            1500 + rng.next() * 2500 + (slot.role === 'JUNGLE' ? 3000 : 0)
          )
        }
        minuteEvents.push({
          kind: 'monster',
          timestampMs: intervalStart + rng.int(5_000, 55_000),
          killerId: killer.participantId,
          teamId: team,
          monsterType: objectiveType,
          x: point.x,
          y: point.y,
          presentIds: present.map(slot => slot.participantId),
        })
        const bonus = objectiveType === 'BARON_NASHOR' ? 300 : objectiveType === 'DRAGON' ? 60 : 40
        for (const slot of members) gold[indexOf(slot.participantId)]! += bonus
        if (objectiveType === 'BARON_NASHOR') teams[team].barons += 1
        else if (objectiveType === 'DRAGON') teams[team].dragons += 1
        else teams[team].heralds += 1
      }

      // Skirmishes
      const killCount = rng.poisson(0.5 + 0.022 * m)
      for (let kill = 0; kill < killCount; kill += 1) {
        const p100 = logistic(teamDiff * 0.35 + goldDiff / 6000)
        const killerTeam: TeamId = rng.bool(p100) ? 100 : 200
        const alive = (slot: SimSlot) => deadUntil[indexOf(slot.participantId)]! < m
        const killers = teamMembers(killerTeam).filter(alive)
        const victims = teamMembers(otherTeam(killerTeam)).filter(alive)
        if (killers.length === 0 || victims.length === 0) continue
        const killer = rng.weighted(
          killers,
          killers.map(slot => {
            const index = indexOf(slot.participantId)
            return Math.max(
              0.15,
              1 +
                traits[index]!.damage +
                0.4 * power(index, m) -
                (slot.role === 'UTILITY' ? 0.6 : 0)
            )
          })
        )
        const laneOpponent = opponentOf(killer)
        const victim =
          m < 14 && laneOpponent && victims.includes(laneOpponent) && rng.bool(0.6)
            ? laneOpponent
            : rng.weighted(
                victims,
                victims.map(slot =>
                  Math.max(0.2, 1.3 - traits[indexOf(slot.participantId)]!.tank * 0.6)
                )
              )
        const assistIds = teamMembers(killerTeam)
          .filter(slot => slot !== killer && alive(slot) && rng.bool(m < 14 ? 0.3 : 0.62))
          .map(slot => slot.participantId)
        const killerIndex = indexOf(killer.participantId)
        const victimIndex = indexOf(victim.participantId)
        totals.kills[killerIndex]! += 1
        totals.deaths[victimIndex]! += 1
        for (const id of assistIds) totals.assists[indexOf(id)]! += 1
        if (totals.firstBlood === null) totals.firstBlood = killer.participantId
        gold[killerIndex]! += 300
        for (const id of assistIds)
          gold[indexOf(id)]! += Math.round(150 / Math.max(1, assistIds.length))
        deadUntil[victimIndex] = m + (m < 15 ? 0 : 1)
        const where = positionFor(killer, m, lanePush, rng)
        minuteEvents.push({
          kind: 'kill',
          timestampMs: intervalStart + rng.int(2_000, 58_000),
          killerId: killer.participantId,
          victimId: victim.participantId,
          assistIds,
          x: clampMap(where.x + rng.normal(0, 350)),
          y: clampMap(where.y + rng.normal(0, 350)),
        })
      }

      // Towers
      if (m >= 10) {
        const leader: TeamId = goldDiff >= 0 ? 100 : 200
        if (
          teams[leader].towers < 11 &&
          rng.bool(Math.min(0.6, 0.12 + Math.abs(goldDiff) / 25000))
        ) {
          const killer = rng.pick(teamMembers(leader))
          teams[leader].towers += 1
          totals.turretKills[indexOf(killer.participantId)]! += 1
          for (const slot of teamMembers(leader)) {
            gold[indexOf(slot.participantId)]! += 50
            totals.damageToBuildings[indexOf(slot.participantId)]! += Math.round(
              800 + rng.next() * 1200
            )
          }
          const lane = rng.pick(['TOP', 'MIDDLE', 'BOTTOM'] as const)
          const where = along(
            LANES[lane],
            leader === 100 ? 0.75 + teams[leader].towers * 0.02 : 0.25 - teams[leader].towers * 0.02
          )
          minuteEvents.push({
            kind: 'building',
            timestampMs: intervalStart + rng.int(1_000, 59_000),
            killerId: killer.participantId,
            teamId: leader,
            x: clampMap(where.x),
            y: clampMap(where.y),
          })
        }
      }

      // Economy, wards and damage per participant
      slots.forEach((slot, index) => {
        const opponent = opponentOf(slot)
        const laneAdvantage = opponent
          ? power(index, m) - power(indexOf(opponent.participantId), m)
          : 0
        const trait = traits[index]!
        const roleCs = slot.role === 'UTILITY' ? 0.9 : slot.role === 'JUNGLE' ? 4.6 : 7.1
        const csGain =
          m < 2
            ? 0
            : Math.max(
                0,
                roleCs +
                  0.9 * slot.farmSkill +
                  trait.farm * 0.6 +
                  0.55 * laneAdvantage +
                  rng.normal(0, 0.7)
              )
        cs[index]! += csGain
        gold[index]! += Math.round(
          122 + csGain * 21 + laneAdvantage * 40 + (slot.role === 'UTILITY' ? 70 : 0)
        )
        xp[index]! += Math.round(
          Math.max(
            120,
            (slot.role === 'UTILITY' ? 300 : 410) + 40 * laneAdvantage + rng.normal(0, 30)
          )
        )
        if (slot.role !== 'JUNGLE' && slot.role !== 'UTILITY') {
          lanePush.set(
            slot.role,
            (lanePush.get(slot.role) ?? 0) + (slot.teamId === 100 ? 1 : -1) * laneAdvantage * 0.02
          )
        }
        const wardCount = rng.poisson(
          Math.max(0.05, 0.28 + trait.vision * 0.35 + slot.visionSkill * 0.12)
        )
        for (let ward = 0; ward < wardCount; ward += 1) {
          totals.wards[index]! += 1
          minuteEvents.push({
            kind: 'ward',
            timestampMs: intervalStart + rng.int(0, 59_000),
            participantId: slot.participantId,
          })
        }
        if (m >= 5 && rng.bool(0.08 + trait.vision * 0.08)) totals.controlWards[index]! += 1
        totals.damageToChampions[index]! += Math.round(
          Math.max(
            60,
            (260 + 420 * trait.damage + 22 * m * (1 + trait.damage)) *
              (1 + 0.12 * power(index, m)) +
              rng.normal(0, 60)
          )
        )
        totals.damageTaken[index]! += Math.round(
          Math.max(120, 520 + 380 * trait.tank + 26 * m + rng.normal(0, 90))
        )
        // Item purchases at gold thresholds.
        const thresholds = [1700, 4300, 7600, 10900]
        while (
          (nextCore[index] ?? 0) < thresholds.length &&
          gold[index]! >= thresholds[nextCore[index]!]!
        ) {
          const step = nextCore[index]!
          const itemId =
            step === 0
              ? (BOOTS[(slot.participantId + m) % BOOTS.length] ?? 3006)
              : slot.coreItems[step - 1]!
          items[index]!.push(itemId)
          minuteEvents.push({
            kind: 'item',
            timestampMs: intervalStart + rng.int(0, 59_000),
            participantId: slot.participantId,
            itemId,
          })
          nextCore[index] = step + 1
        }
      })
    }

    frames.push({
      gold: [...gold],
      xp: [...xp],
      cs: cs.map(value => Math.round(value)),
      ...positionsFrame(slots, m, lanePush, atObjective, objectivePoint, deadUntil, rng),
    })
    minuteEvents.sort((left, right) => left.timestampMs - right.timestampMs)
    events.push(...minuteEvents)

    // End condition
    if (m >= 16) {
      const goldDiff = teamGold(100) - teamGold(200)
      const stomp = logistic((Math.abs(goldDiff) - 12_000) / 1500) * 0.4
      if (m >= targetEnd || rng.bool(stomp)) {
        const scalingDiff =
          slots.reduce(
            (sum, slot, index) => sum + (slot.teamId === 100 ? 1 : -1) * traits[index]!.scaling,
            0
          ) *
          (m / 35)
        const p100 = logistic(
          goldDiff / 2600 + 0.35 * scalingDiff + 0.55 * (teamPower(100, m) - teamPower(200, m))
        )
        winner = rng.bool(p100) ? 100 : 200
        ended = true
      }
    }
    minute += 1
    deadUntil = deadUntil.map(value => (value < m - 1 ? -1 : value))
  }

  const durationS = (minute - 1) * 60 + rng.int(5, 55)
  slots.forEach((slot, index) => {
    const trait = traits[index]!
    totals.visionScore[index] = Math.round(
      totals.wards[index]! * 1.4 +
        totals.controlWards[index]! * 2 +
        (durationS / 60) * (0.35 + Math.max(0, trait.vision) * 0.6)
    )
    if (items[index]!.length < 6 && durationS > 1900) items[index]!.push(slot.coreItems[2])
  })

  return {
    matchId,
    startMs,
    patch,
    slots,
    durationS,
    winner,
    frames,
    events,
    bans,
    totals,
    teams,
  }
}

const positionFor = (slot: SimSlot, m: number, lanePush: Map<Role, number>, rng: Rng): Point => {
  if (m === 0) return BASE[slot.teamId]
  if (slot.role === 'JUNGLE') {
    const camp = JUNGLE_CAMPS[(m + slot.participantId) % JUNGLE_CAMPS.length]!
    return slot.teamId === 100 ? camp : mirror(camp)
  }
  const laneRole = slot.role === 'UTILITY' ? 'BOTTOM' : slot.role
  const lane = LANES[laneRole]
  const push = lanePush.get(laneRole) ?? 0
  const t = 0.5 + Math.max(-0.35, Math.min(0.35, push)) + (slot.teamId === 100 ? -0.04 : 0.04)
  const point = along(lane, t)
  return { x: point.x + rng.normal(0, 250), y: point.y + rng.normal(0, 250) }
}

const positionsFrame = (
  slots: SimSlot[],
  m: number,
  lanePush: Map<Role, number>,
  atObjective: Set<number>,
  objectivePoint: Point | null,
  deadUntil: number[],
  rng: Rng
) => {
  const x: number[] = []
  const y: number[] = []
  for (const slot of slots) {
    let point: Point
    if (objectivePoint && atObjective.has(slot.participantId)) {
      point = { x: objectivePoint.x + rng.normal(0, 500), y: objectivePoint.y + rng.normal(0, 500) }
    } else if (deadUntil[slot.participantId - 1]! >= m && m > 0) {
      point = BASE[slot.teamId]
    } else if (m >= 15 && !objectivePoint) {
      // Mid game grouping around the river or mid lane.
      const anchor = rng.bool(0.5)
        ? along(LANES.MIDDLE, 0.5)
        : rng.bool(0.5)
          ? DRAGON_PIT
          : BARON_PIT
      point = { x: anchor.x + rng.normal(0, 1400), y: anchor.y + rng.normal(0, 1400) }
    } else {
      point = positionFor(slot, m, lanePush, rng)
      if (
        objectivePoint &&
        Math.hypot(point.x - objectivePoint.x, point.y - objectivePoint.y) < 3300
      ) {
        // Absent from the fight: keep them outside the presence radius.
        point = BASE[slot.teamId]
      }
    }
    x.push(clampMap(point.x))
    y.push(clampMap(point.y))
  }
  return { x, y }
}
