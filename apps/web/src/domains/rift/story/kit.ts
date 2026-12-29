import { RIFT_STORY_CHAMPION_IDS } from '@finance-os/rift/story-contract'
import kitJson from './assets/kit.json'
import { type Tone, toneAt } from './palette'
import { attackSpeedAtLevel, statAtLevel } from './stats'

/** Official Data Dragon kit of the four champions, joined to their pictures and colors. */

/** Data Dragon version the files of `assets/` were taken from. */
export const DATA_DRAGON_VERSION = '16.24.1'

const CHAMPION_KEYS = ['jax', 'gwen', 'qiyana', 'twitch'] as const
type ChampionKey = (typeof CHAMPION_KEYS)[number]

interface KitEntry {
  readonly info: Record<'attack' | 'defense' | 'magic' | 'difficulty', number>
  readonly stats: Record<
    | 'hp'
    | 'hpperlevel'
    | 'armor'
    | 'armorperlevel'
    | 'attackspeed'
    | 'attackspeedperlevel'
    | 'attackrange'
    | 'movespeed',
    number
  >
  readonly passive: string
  readonly spells: readonly (readonly [name: string, cooldowns: readonly number[], reach: number])[]
  readonly splashes: readonly {
    readonly name: string
    readonly focus: readonly [x: number, y: number]
  }[]
}

// JSON modules widen tuples to arrays of unions: this is the shape the asset script writes.
const kit = kitJson as unknown as Record<ChampionKey, KitEntry>

const files = import.meta.glob<string>('./assets/*.{png,webp}', {
  eager: true,
  query: '?url',
  import: 'default',
})
const assetUrl = (file: string) => files[`./assets/${file}`] ?? ''

export const MAP_URL = assetUrl('map.webp')

export interface Spell {
  readonly name: string
  readonly icon: string
  /** Seconds, one value per rank. */
  readonly cooldowns: readonly number[]
  /** Game units, null when the spell stays on the champion. */
  readonly reach: number | null
}

export interface Skin {
  readonly name: string
  readonly focus: readonly [x: number, y: number]
  readonly splash: string
  readonly thumb: string
}

export interface OfficialAdvice {
  readonly title: string
  readonly text: string
}

export interface Champion {
  readonly id: number
  readonly index: number
  readonly key: ChampionKey
  readonly name: string
  readonly tone: Tone
  readonly profile: KitEntry['info']
  readonly attackRange: number
  readonly moveSpeed: number
  readonly passive: string
  readonly spells: readonly Spell[]
  /** Spell the scene plays with, as an index in `spells`. */
  readonly signatureSpell: number
  readonly skins: readonly Skin[]
  readonly advice: OfficialAdvice
  readonly healthAt: (level: number) => number
  readonly armorAt: (level: number) => number
  readonly attackSpeedAt: (level: number) => number
}

/** Riot's own tips, shortened. */
const IDENTITY: Record<
  ChampionKey,
  { readonly name: string; readonly signatureSpell: number; readonly advice: OfficialAdvice }
> = {
  jax: {
    name: 'Jax',
    signatureSpell: 2,
    advice: {
      title: 'Garde une balise pour fuir',
      text: 'Frappe bondissante permet de rejoindre un allié, y compris une balise. C’est aussi ta sortie de secours.',
    },
  },
  gwen: {
    name: 'Gwen',
    signatureSpell: 0,
    advice: {
      title: 'Attaque sans t’arrêter',
      text: 'Les attaques de Gwen renforcent ou réinitialisent plusieurs de ses compétences, en plus des dégâts supplémentaires.',
    },
  },
  qiyana: {
    name: 'Qiyana',
    signatureSpell: 2,
    advice: {
      title: 'Change souvent de cible',
      text: 'Privilège royal ajoute des dégâts à la première compétence ou attaque contre chaque ennemi.',
    },
  },
  twitch: {
    name: 'Twitch',
    signatureSpell: 2,
    advice: {
      title: 'Empile avant d’exploser',
      text: 'Contamination a une très longue portée. Applique autant de Venin mortel que possible avant de la lancer.',
    },
  },
}

const SPELL_SLOTS = ['q', 'w', 'e', 'r'] as const
/** Below this many units, Data Dragon describes a spell cast on oneself. */
const SELF_CAST_REACH = 40

const toChampion = (key: ChampionKey, index: number): Champion => {
  const { info, stats, passive, spells, splashes } = kit[key]
  return {
    id: RIFT_STORY_CHAMPION_IDS[index] ?? 0,
    index,
    key,
    ...IDENTITY[key],
    tone: toneAt(index),
    profile: info,
    passive,
    attackRange: stats.attackrange,
    moveSpeed: stats.movespeed,
    spells: spells.map(([name, cooldowns, reach], slot) => ({
      // Qiyana's Q lists its two names.
      name: name.split('/')[0] ?? name,
      icon: assetUrl(`${key}-${SPELL_SLOTS[slot]}.png`),
      cooldowns,
      reach: reach > SELF_CAST_REACH ? reach : null,
    })),
    skins: splashes.map(({ name, focus }, skin) => ({
      name,
      focus,
      splash: assetUrl(`${key}-splash-${skin + 1}.webp`),
      thumb: assetUrl(`${key}-splash-${skin + 1}-thumb.webp`),
    })),
    healthAt: level => statAtLevel(stats.hp, stats.hpperlevel, level),
    armorAt: level => statAtLevel(stats.armor, stats.armorperlevel, level),
    attackSpeedAt: level => attackSpeedAtLevel(stats.attackspeed, stats.attackspeedperlevel, level),
  }
}

/** In the order of `RIFT_STORY_CHAMPION_IDS` and of the four scenes. */
export const CHAMPIONS: readonly Champion[] = CHAMPION_KEYS.map(toChampion)

export const championAt = (index: number): Champion => {
  const champion = CHAMPIONS[index]
  if (!champion) throw new RangeError(`No champion scene at ${index}`)
  return champion
}
