import { assignSessions, toParticipantGames } from '../analytics/participant-games'
/**
 * SYNTHETIC SHOWCASE. One fictional player (`Showcase#BZOO`) with ~300 ranked games
 * over five patches, full Riot-shaped payloads and timelines, plus a labelled
 * synthetic population (2 000 games, five fake rank tiers) for meta, twin and
 * champion features. Fully deterministic from `SHOWCASE_SEED`.
 *
 * Planted known truths (documented so tests and the UI can cite them):
 * - Session fatigue: from the 3rd game of a session the player's latent skill drops by 0.75.
 * - Ahri profile: +0.5 power before minute 15, -0.6 after minute 25.
 * - Matchup: against Zed (mid) the player's latent skill drops by 1.0.
 * - Farming improves linearly over the period (farm skill -0.4 to +0.6).
 * - Pool change: Viktor enters the pool on 16.21 with a 15 game learning curve (-0.4).
 * - Patch changes: see `PLANTED_PATCH_CHANGES` (Ahri nerf and Viktor buff on 16.21...).
 * - Build: BOTTOM players on the Kraken Slayer family get +0.2 latent skill.
 * - No time-of-day effect (null control).
 */
import { createRng, hashString, type Rng } from '../core/rng'
import type {
  ParticipantGame,
  RiftAccount,
  RiftMastery,
  RiftMatch,
  RiftRank,
  RiftTimeline,
  TeamId,
} from '../model'
import {
  normalizeAccount,
  normalizeLeagueEntries,
  normalizeMasteries,
  normalizeMatch,
  normalizeTimeline,
} from '../riot/normalize'
import { CHAMPIONS, ROLES, type Role, championsForRole } from '../static/champions'
import { type RankTier, SHOWCASE_PATCHES } from '../static/index'
import { BUILD_FAMILIES, KEYSTONES, KEYSTONES_BY_ROLE } from '../static/items'
import { toRiotMatchPayload, toRiotTimelinePayload } from './riot-payloads'
import { type SimSlot, simulateMatch } from './simulate'
import { simToDomainMatch, simToDomainTimeline } from './to-domain'
import { championTraits, patchPower } from './traits'

export const SHOWCASE_SEED = 20_261_207
export const SHOWCASE_VERSION = 1

export const SHOWCASE_PLAYER = {
  gameName: 'Showcase',
  tagLine: 'BZOO',
  puuid: 'showcase-puuid-bzoo-0000000000000000000000000000000000000000000000000000000000',
  platform: 'EUW1',
  region: 'europe',
} as const

/** Synthetic duo partner who recorded consent, and one who did not. */
export const SHOWCASE_DUO_CONSENTED = {
  gameName: 'Comète',
  tagLine: 'DUO',
  puuid: 'showcase-puuid-duo-consented-000000000000000000000000000000000000000000000000',
} as const
export const SHOWCASE_DUO_NOT_CONSENTED = {
  gameName: 'Nébuleuse',
  tagLine: 'NOPE',
  puuid: 'showcase-puuid-duo-no-consent-0000000000000000000000000000000000000000000000',
} as const

export const SHOWCASE_START_MS = Date.UTC(2026, 7, 26)
export const SHOWCASE_PATCH_DAYS = 16
export const SHOWCASE_TARGET_GAMES = 300
export const POPULATION_MATCHES = 2000
export const PLAYER_TIER: RankTier = 'EMERALD'

const TIER_SKILL: Partial<Record<RankTier, number>> = {
  SILVER: -0.6,
  GOLD: -0.3,
  PLATINUM: 0,
  EMERALD: 0.3,
  DIAMOND: 0.6,
}
export const POPULATION_TIERS: readonly RankTier[] = [
  'SILVER',
  'GOLD',
  'PLATINUM',
  'EMERALD',
  'DIAMOND',
]
const POPULATION_TIER_WEIGHTS = [0.2, 0.25, 0.25, 0.2, 0.1]

const AHRI = 103
const VIKTOR = 112
const ZED = 238

/** Player pool weights per role before and after the 16.21 pool change. */
const PLAYER_POOL: Record<'before' | 'after', Partial<Record<Role, Record<number, number>>>> = {
  before: {
    MIDDLE: { [AHRI]: 5, 61: 3, 134: 2, 517: 1.5 },
    JUNGLE: { 234: 3, 64: 2, 131: 2 },
    TOP: { 266: 2, 516: 1 },
  },
  after: {
    MIDDLE: { [AHRI]: 2.5, 61: 3, 134: 1.5, 517: 1, [VIKTOR]: 4 },
    JUNGLE: { 234: 3, 64: 2, 131: 2 },
    TOP: { 266: 2, 516: 1 },
  },
}
const PLAYER_ROLE_WEIGHTS: [Role, number][] = [
  ['MIDDLE', 0.6],
  ['JUNGLE', 0.28],
  ['TOP', 0.12],
]

const patchForDay = (day: number) =>
  SHOWCASE_PATCHES[Math.min(SHOWCASE_PATCHES.length - 1, Math.floor(day / SHOWCASE_PATCH_DAYS))]!

const pickChampion = (
  rng: Rng,
  role: Role,
  patch: string,
  taken: Set<number>,
  popularityBoost: Record<number, number> = {}
) => {
  const candidates = championsForRole(role).filter(champion => !taken.has(champion.id))
  const weights = candidates.map(
    champion =>
      championTraits(champion.id).popularity *
      Math.exp(1.2 * patchPower(champion.id, patch)) *
      (popularityBoost[champion.id] ?? 1)
  )
  const choice = rng.weighted(candidates, weights)
  taken.add(choice.id)
  return choice.id
}

const loadout = (rng: Rng, role: Role, championId: number) => {
  const familyIndex = rng.bool(0.6) ? hashString(`build:${championId}`) % 4 : rng.int(0, 3)
  const family = BUILD_FAMILIES[role][familyIndex] ?? BUILD_FAMILIES[role][0]!
  const roleKeystones = KEYSTONES_BY_ROLE[role]
  const keystoneId = rng.bool(0.7)
    ? roleKeystones[hashString(`rune:${championId}`) % roleKeystones.length]!
    : rng.pick(roleKeystones)
  const primaryStyle = KEYSTONES.find(keystone => keystone.id === keystoneId)?.style ?? 8000
  const subStyle = primaryStyle === 8400 ? 8000 : 8400
  return { coreItems: family, familyIndex, keystone: keystoneId, primaryStyle, subStyle }
}

const anonymousSlot = (
  rng: Rng,
  participantId: number,
  teamId: TeamId,
  role: Role,
  championId: number,
  skillMean: number,
  puuid: string
): SimSlot => {
  const skill = rng.normal(skillMean, 0.3)
  const gear = loadout(rng, role, championId)
  return {
    participantId,
    teamId,
    role,
    puuid,
    gameName: null,
    tagLine: null,
    championId,
    skill: skill + (role === 'BOTTOM' && gear.familyIndex === 0 ? 0.2 : 0),
    farmSkill: skill * 0.6 + rng.normal(0, 0.3),
    visionSkill: rng.normal(0, 0.3),
    earlyBonus: 0,
    lateBonus: 0,
    keystone: gear.keystone,
    primaryStyle: gear.primaryStyle,
    subStyle: gear.subStyle,
    coreItems: gear.coreItems,
  }
}

const drawBans = (rng: Rng, patch: string, picked: Set<number>) => {
  const bans: number[] = []
  const pool = CHAMPIONS.filter(champion => !picked.has(champion.id))
  while (bans.length < 10) {
    const champion = rng.weighted(
      pool,
      pool.map(
        item => Math.exp(2 * patchPower(item.id, patch)) * championTraits(item.id).popularity
      )
    )
    if (!bans.includes(champion.id)) bans.push(champion.id)
  }
  return { 100: bans.slice(0, 5), 200: bans.slice(5) }
}

export type ShowcaseSchedule = {
  startMs: number
  patch: string
  role: Role
  sessionIndex: number
}

/** Deterministic play schedule: sessions in the evening, 1 to 6 games each. */
export const buildSchedule = (rng: Rng): ShowcaseSchedule[] => {
  const schedule: ShowcaseSchedule[] = []
  for (let day = 0; schedule.length < SHOWCASE_TARGET_GAMES; day += 1) {
    const sessions = rng.weighted([0, 1, 2], [0.15, 0.55, 0.3])
    let cursor =
      SHOWCASE_START_MS +
      day * 86_400_000 +
      (17 + rng.int(0, 2)) * 3_600_000 +
      rng.int(0, 59) * 60_000
    for (let session = 0; session < sessions; session += 1) {
      const games = rng.weighted([1, 2, 3, 4, 5, 6], [0.15, 0.2, 0.2, 0.2, 0.15, 0.1])
      for (let game = 0; game < games && schedule.length < SHOWCASE_TARGET_GAMES; game += 1) {
        schedule.push({
          startMs: cursor,
          patch: patchForDay(day),
          role: rng.weighted(
            PLAYER_ROLE_WEIGHTS.map(([role]) => role),
            PLAYER_ROLE_WEIGHTS.map(([, weight]) => weight)
          ),
          sessionIndex: game + 1,
        })
        cursor += (33 + rng.int(0, 12)) * 60_000
      }
      cursor += (90 + rng.int(0, 60)) * 60_000
    }
  }
  return schedule
}

export type ShowcasePayloads = {
  account: unknown
  leagueEntries: unknown
  masteries: unknown
  matches: unknown[]
  timelines: unknown[]
}

/** Riot-shaped payloads of the showcase player (what the collector would store). */
export const buildShowcasePayloads = (seed = SHOWCASE_SEED): ShowcasePayloads => {
  const rng = createRng(seed)
  const schedule = buildSchedule(rng.fork('schedule'))
  const matchRng = rng.fork('matches')
  const matches: unknown[] = []
  const timelines: unknown[] = []
  let viktorGames = 0
  let wins = 0

  schedule.forEach((entry, gameIndex) => {
    const progress = gameIndex / (schedule.length - 1)
    const afterPoolChange =
      SHOWCASE_PATCHES.indexOf(entry.patch as (typeof SHOWCASE_PATCHES)[number]) >= 2
    const pool = PLAYER_POOL[afterPoolChange ? 'after' : 'before'][entry.role] ?? {}
    const poolIds = Object.keys(pool).map(Number)
    const championId = matchRng.weighted(
      poolIds,
      poolIds.map(id => pool[id] ?? 1)
    )
    const taken = new Set<number>([championId])
    const playerTeam: TeamId = matchRng.bool(0.5) ? 100 : 200
    const slots: SimSlot[] = []
    const duoPartner =
      entry.role === 'MIDDLE' && matchRng.bool(0.18)
        ? SHOWCASE_DUO_CONSENTED
        : entry.role === 'MIDDLE' && matchRng.bool(0.1)
          ? SHOWCASE_DUO_NOT_CONSENTED
          : null

    let participantId = 1
    for (const teamId of [100, 200] as const) {
      for (const role of ROLES) {
        const isPlayer = teamId === playerTeam && role === entry.role
        const id = participantId
        participantId += 1
        if (isPlayer) {
          slots.push({
            ...anonymousSlot(matchRng, id, teamId, role, championId, 0, SHOWCASE_PLAYER.puuid),
          })
          continue
        }
        const pick = pickChampion(
          matchRng,
          role,
          entry.patch,
          taken,
          role === 'MIDDLE' ? { [ZED]: 2.2 } : {}
        )
        const isDuo = duoPartner !== null && teamId === playerTeam && role === 'UTILITY'
        const puuid = isDuo
          ? duoPartner.puuid
          : `showcase-lobby-${hashString(`${gameIndex}:${id}`).toString(16).padStart(8, '0')}`
        const slot = anonymousSlot(
          matchRng,
          id,
          teamId,
          role,
          pick,
          TIER_SKILL[PLAYER_TIER] ?? 0,
          puuid
        )
        slots.push({
          ...slot,
          gameName: isDuo ? duoPartner.gameName : `Joueur${(hashString(puuid) % 9000) + 1000}`,
          tagLine: isDuo ? duoPartner.tagLine : 'EUW',
        })
      }
    }

    // Player latent state with the planted effects.
    const playerIndex = slots.findIndex(slot => slot.puuid === SHOWCASE_PLAYER.puuid)
    const playerSlot = slots[playerIndex]!
    const opponent = slots.find(slot => slot.teamId !== playerTeam && slot.role === entry.role)
    let skill = 0.85
    if (entry.sessionIndex >= 3) skill -= 0.75
    if (opponent?.championId === ZED && entry.role === 'MIDDLE') skill -= 1.0
    if (championId === VIKTOR) {
      viktorGames += 1
      if (viktorGames <= 15) skill -= 0.4
    }
    slots[playerIndex] = {
      ...playerSlot,
      gameName: SHOWCASE_PLAYER.gameName,
      tagLine: SHOWCASE_PLAYER.tagLine,
      skill,
      farmSkill: -0.4 + progress,
      visionSkill: 0,
      earlyBonus: championId === AHRI ? 0.5 : 0,
      lateBonus: championId === AHRI ? -0.6 : 0,
    }

    const sim = simulateMatch({
      matchId: `EUW1_7${String(100_000_000 + gameIndex * 7919).padStart(9, '0')}`,
      startMs: entry.startMs,
      patch: entry.patch,
      slots,
      bans: drawBans(matchRng, entry.patch, taken),
      rng: matchRng.fork(`sim:${gameIndex}`),
    })
    if (sim.winner === playerTeam) wins += 1
    matches.push(toRiotMatchPayload(sim, SHOWCASE_PLAYER.platform))
    timelines.push(toRiotTimelinePayload(sim))
  })

  const masteryCounts = new Map<number, number>()
  for (const payload of matches) {
    const match = payload as ReturnType<typeof toRiotMatchPayload>
    const own = match.info.participants.find(
      participant => participant.puuid === SHOWCASE_PLAYER.puuid
    )
    if (own) masteryCounts.set(own.championId, (masteryCounts.get(own.championId) ?? 0) + 1)
  }
  const endMs = SHOWCASE_START_MS + SHOWCASE_PATCHES.length * SHOWCASE_PATCH_DAYS * 86_400_000

  return {
    account: {
      puuid: SHOWCASE_PLAYER.puuid,
      gameName: SHOWCASE_PLAYER.gameName,
      tagLine: SHOWCASE_PLAYER.tagLine,
    },
    leagueEntries: [
      {
        leagueId: 'showcase-league',
        queueType: 'RANKED_SOLO_5x5',
        tier: PLAYER_TIER,
        rank: 'II',
        puuid: SHOWCASE_PLAYER.puuid,
        leaguePoints: 47,
        wins,
        losses: schedule.length - wins,
        veteran: false,
        inactive: false,
        freshBlood: false,
        hotStreak: false,
      },
    ],
    masteries: [...masteryCounts.entries()]
      .sort((left, right) => right[1] - left[1])
      .map(([championId, games]) => ({
        puuid: SHOWCASE_PLAYER.puuid,
        championId,
        championLevel: Math.min(10, 4 + Math.floor(games / 12)),
        championPoints: 30_000 + games * 1_250,
        lastPlayTime: endMs - (hashString(String(championId)) % 10) * 86_400_000,
        championPointsSinceLastLevel: 0,
        championPointsUntilNextLevel: 0,
        markRequiredForNextLevel: 2,
        tokensEarned: 0,
      })),
    matches,
    timelines,
  }
}

/** SYNTHETIC population (no player identities at all), lean timelines. */
export type PopulationBans = {
  matchId: string
  patch: string
  rankTier: RankTier
  championIds: number[]
}

export const buildPopulation = (
  seed = SHOWCASE_SEED
): { rows: ParticipantGame[]; bans: PopulationBans[] } => {
  const rng = createRng(seed).fork('population')
  const rows: ParticipantGame[] = []
  const bans: PopulationBans[] = []
  const populationStart = SHOWCASE_START_MS
  for (let index = 0; index < POPULATION_MATCHES; index += 1) {
    const patch = SHOWCASE_PATCHES[index % SHOWCASE_PATCHES.length]!
    const tier = rng.weighted(POPULATION_TIERS, POPULATION_TIER_WEIGHTS)
    const taken = new Set<number>()
    const slots: SimSlot[] = []
    let participantId = 1
    for (const teamId of [100, 200] as const) {
      for (const role of ROLES) {
        const championId = pickChampion(rng, role, patch, taken)
        slots.push(
          anonymousSlot(
            rng,
            participantId,
            teamId,
            role,
            championId,
            TIER_SKILL[tier] ?? 0,
            `population-${index}-${participantId}`
          )
        )
        participantId += 1
      }
    }
    const patchIndex = index % SHOWCASE_PATCHES.length
    const sim = simulateMatch({
      matchId: `SYN_${String(index).padStart(6, '0')}`,
      startMs:
        populationStart + patchIndex * SHOWCASE_PATCH_DAYS * 86_400_000 + (index % 997) * 1_200_000,
      patch,
      slots,
      bans: drawBans(rng, patch, taken),
      rng: rng.fork(`sim:${index}`),
    })
    bans.push({
      matchId: sim.matchId,
      patch,
      rankTier: tier,
      championIds: [...sim.bans[100], ...sim.bans[200]],
    })
    const match = simToDomainMatch(sim)
    const timeline = simToDomainTimeline(sim, { lean: true })
    rows.push(...toParticipantGames(match, timeline, { rankTier: tier }))
  }
  return { rows, bans }
}

export type ShowcaseDataset = {
  provenance: 'showcase'
  seed: number
  version: number
  account: RiftAccount
  ranks: RiftRank[]
  masteries: RiftMastery[]
  matches: RiftMatch[]
  timelines: ReadonlyMap<string, RiftTimeline>
  playerGames: ParticipantGame[]
  population: ParticipantGame[]
  populationBans: PopulationBans[]
  consentedDuoPuuids: string[]
  rejectedPayloads: number
}

/** Build the full dataset through the real normalizers. */
export const buildShowcaseDataset = (seed = SHOWCASE_SEED): ShowcaseDataset => {
  const payloads = buildShowcasePayloads(seed)
  const matches: RiftMatch[] = []
  const timelines = new Map<string, RiftTimeline>()
  let rejectedPayloads = 0
  for (const payload of payloads.matches) {
    const result = normalizeMatch(payload)
    if (result.ok) matches.push(result.value)
    else rejectedPayloads += 1
  }
  for (const payload of payloads.timelines) {
    const result = normalizeTimeline(payload)
    if (result.ok) timelines.set(result.value.matchId, result.value)
    else rejectedPayloads += 1
  }
  const account = normalizeAccount(payloads.account)
  const ranks = normalizeLeagueEntries(payloads.leagueEntries)
  const masteries = normalizeMasteries(payloads.masteries)
  if (!account.ok || !ranks.ok || !masteries.ok)
    throw new Error('Showcase profile payloads are invalid')

  const population = buildPopulation(seed)
  const playerGames = assignSessions(
    matches.flatMap(match =>
      toParticipantGames(match, timelines.get(match.matchId) ?? null, {
        puuid: SHOWCASE_PLAYER.puuid,
        rankTier: PLAYER_TIER,
      })
    )
  )

  return {
    provenance: 'showcase',
    seed,
    version: SHOWCASE_VERSION,
    account: account.value,
    ranks: ranks.value,
    masteries: masteries.value,
    matches,
    timelines,
    playerGames,
    population: population.rows,
    populationBans: population.bans,
    consentedDuoPuuids: [SHOWCASE_DUO_CONSENTED.puuid],
    rejectedPayloads,
  }
}

let cached: ShowcaseDataset | null = null

/** Memoized showcase (built once per process, about a second). */
export const getShowcaseDataset = () => {
  cached ??= buildShowcaseDataset()
  return cached
}
