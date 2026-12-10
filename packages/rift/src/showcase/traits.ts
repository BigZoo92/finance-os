/**
 * SYNTHETIC latent champion traits and patch power for the showcase simulator.
 * They are invented model parameters, not Riot data: they only make the synthetic
 * population coherent (assassins snowball early, marksmen scale) so analytics
 * can be checked against a known truth. Analytics never read these values.
 */
import { createRng, hashString } from '../core/rng'
import { CHAMPIONS, type StaticChampion } from '../static/champions'
import { SHOWCASE_PATCHES } from '../static/index'

export type ChampionTraits = {
  early: number
  scaling: number
  damage: number
  tank: number
  utility: number
  farm: number
  vision: number
  objective: number
  popularity: number
}

const TAG_TRAITS: Record<string, Partial<ChampionTraits>> = {
  Assassin: { early: 0.45, scaling: -0.2, damage: 0.6, tank: -0.4, farm: 0.1, objective: 0 },
  Fighter: { early: 0.25, scaling: 0, damage: 0.3, tank: 0.2, farm: 0.1, objective: 0.2 },
  Mage: { early: 0, scaling: 0.3, damage: 0.55, tank: -0.3, farm: 0.3, vision: 0 },
  Marksman: { early: -0.3, scaling: 0.6, damage: 0.6, tank: -0.5, farm: 0.6, objective: 0.3 },
  Support: {
    early: 0.1,
    scaling: 0,
    damage: -0.4,
    tank: -0.1,
    utility: 0.8,
    vision: 0.9,
    farm: -0.9,
  },
  Tank: { early: -0.1, scaling: 0.15, damage: -0.3, tank: 0.9, utility: 0.4, objective: 0.2 },
}

const TRAIT_KEYS = [
  'early',
  'scaling',
  'damage',
  'tank',
  'utility',
  'farm',
  'vision',
  'objective',
] as const

const buildTraits = (champion: StaticChampion): ChampionTraits => {
  const rng = createRng(hashString(`traits:${champion.key}`))
  const traits: ChampionTraits = {
    early: 0,
    scaling: 0,
    damage: 0,
    tank: 0,
    utility: 0,
    farm: 0,
    vision: 0,
    objective: 0,
    popularity: 0.6 + rng.next() * 0.8,
  }
  for (const tag of champion.tags) {
    const weight = tag === champion.tags[0] ? 1 : 0.5
    for (const key of TRAIT_KEYS) traits[key] += (TAG_TRAITS[tag]?.[key] ?? 0) * weight
  }
  for (const key of TRAIT_KEYS) traits[key] += rng.normal(0, 0.12)
  if (champion.roles.includes('JUNGLE')) {
    traits.objective += 0.5
    traits.vision += 0.2
  }
  return traits
}

const TRAITS = new Map(CHAMPIONS.map(champion => [champion.id, buildTraits(champion)]))

export const championTraits = (championId: number): ChampionTraits => {
  const traits = TRAITS.get(championId)
  if (!traits) throw new Error(`No synthetic traits for champion ${championId}`)
  return traits
}

/**
 * Planted patch changes (known truth for Patch Impact tests). Keys are champion ids,
 * values the power delta applied from the given patch onward.
 */
export const PLANTED_PATCH_CHANGES: readonly {
  championId: number
  fromPatch: string
  delta: number
}[] = [
  { championId: 103, fromPatch: '16.21', delta: -0.45 }, // Ahri nerf
  { championId: 112, fromPatch: '16.21', delta: 0.35 }, // Viktor buff
  { championId: 222, fromPatch: '16.22', delta: 0.4 }, // Jinx buff
  { championId: 238, fromPatch: '16.23', delta: -0.35 }, // Zed nerf
]

const patchIndex = (patch: string) =>
  SHOWCASE_PATCHES.indexOf(patch as (typeof SHOWCASE_PATCHES)[number])

const DRIFT = new Map<string, number>()

/** Synthetic champion power for a patch: small seeded drift plus planted changes. */
export const patchPower = (championId: number, patch: string) => {
  const key = `${championId}:${patch}`
  const cached = DRIFT.get(key)
  if (cached !== undefined) return cached
  const rng = createRng(hashString(`drift:${championId}`))
  let power = 0
  const index = patchIndex(patch)
  for (let step = 0; step <= index; step += 1) power += rng.normal(0, 0.04)
  for (const change of PLANTED_PATCH_CHANGES) {
    if (change.championId === championId && index >= patchIndex(change.fromPatch))
      power += change.delta
  }
  DRIFT.set(key, power)
  return power
}
