/**
 * Public static item and rune labels (Data Dragon `item.json` and `runesReforged.json`).
 * Used for offline labels and the synthetic showcase. Real labels come from the
 * collected `ddragon` documents of the matching patch.
 */
import type { Role } from './champions'

export const ITEMS: Readonly<Record<number, string>> = {
  1001: 'Boots',
  3006: "Berserker's Greaves",
  3020: "Sorcerer's Shoes",
  3047: 'Plated Steelcaps',
  3111: "Mercury's Treads",
  3158: 'Ionian Boots of Lucidity',
  3031: 'Infinity Edge',
  3036: "Lord Dominik's Regards",
  3046: 'Phantom Dancer',
  3072: 'Bloodthirster',
  3094: 'Rapid Firecannon',
  3085: "Runaan's Hurricane",
  6672: 'Kraken Slayer',
  3153: 'Blade of The Ruined King',
  3071: 'Black Cleaver',
  3078: 'Trinity Force',
  3074: 'Ravenous Hydra',
  3053: "Sterak's Gage",
  6333: "Death's Dance",
  3142: "Youmuu's Ghostblade",
  6692: 'Eclipse',
  3814: 'Edge of Night',
  3089: "Rabadon's Deathcap",
  3157: "Zhonya's Hourglass",
  3135: 'Void Staff',
  3165: 'Morellonomicon',
  3116: "Rylai's Crystal Scepter",
  4645: 'Shadowflame',
  3100: 'Lich Bane',
  3003: "Archangel's Staff",
  6653: "Liandry's Torment",
  3068: 'Sunfire Aegis',
  3075: 'Thornmail',
  3742: "Dead Man's Plate",
  3065: 'Spirit Visage',
  3143: "Randuin's Omen",
  3190: 'Locket of the Iron Solari',
  3107: 'Redemption',
  3504: 'Ardent Censer',
  3222: "Mikael's Blessing",
  3050: "Zeke's Convergence",
  3109: "Knight's Vow",
  3011: 'Chemtech Putrifier',
}

export const itemName = (id: number) => ITEMS[id] ?? `Objet ${id}`

/** Synthetic core build families per role (three items, boots excluded). */
export const BUILD_FAMILIES: Readonly<Record<Role, readonly (readonly [number, number, number])[]>> =
  {
    TOP: [
      [3078, 3053, 3065],
      [3071, 6333, 3053],
      [3068, 3075, 3065],
      [3074, 3053, 6333],
    ],
    JUNGLE: [
      [3071, 6333, 3053],
      [6692, 3142, 3814],
      [3068, 3742, 3065],
      [3078, 3053, 6333],
    ],
    MIDDLE: [
      [6653, 3089, 3157],
      [4645, 3089, 3135],
      [6692, 3142, 3814],
      [3100, 3089, 3157],
    ],
    BOTTOM: [
      [6672, 3031, 3036],
      [3153, 3046, 3072],
      [3094, 3031, 3036],
      [3085, 3031, 3072],
    ],
    UTILITY: [
      [3190, 3107, 3109],
      [3504, 3222, 3107],
      [3050, 3190, 3109],
      [6653, 3165, 3011],
    ],
  }

export const BOOTS: readonly number[] = [3006, 3020, 3047, 3111, 3158]

export type Keystone = { id: number; name: string; style: number }

export const RUNE_STYLES: Readonly<Record<number, string>> = {
  8000: 'Précision',
  8100: 'Domination',
  8200: 'Sorcellerie',
  8300: 'Inspiration',
  8400: 'Volonté',
}

export const KEYSTONES: readonly Keystone[] = [
  { id: 8005, name: 'Press the Attack', style: 8000 },
  { id: 8008, name: 'Lethal Tempo', style: 8000 },
  { id: 8021, name: 'Fleet Footwork', style: 8000 },
  { id: 8010, name: 'Conqueror', style: 8000 },
  { id: 8112, name: 'Electrocute', style: 8100 },
  { id: 8128, name: 'Dark Harvest', style: 8100 },
  { id: 9923, name: 'Hail of Blades', style: 8100 },
  { id: 8214, name: 'Summon Aery', style: 8200 },
  { id: 8229, name: 'Arcane Comet', style: 8200 },
  { id: 8230, name: 'Phase Rush', style: 8200 },
  { id: 8437, name: 'Grasp of the Undying', style: 8400 },
  { id: 8439, name: 'Aftershock', style: 8400 },
  { id: 8465, name: 'Guardian', style: 8400 },
  { id: 8351, name: 'Glacial Augment', style: 8300 },
  { id: 8369, name: 'First Strike', style: 8300 },
]

export const keystoneName = (id: number) =>
  KEYSTONES.find(keystone => keystone.id === id)?.name ?? `Rune ${id}`

export const KEYSTONES_BY_ROLE: Readonly<Record<Role, readonly number[]>> = {
  TOP: [8010, 8437, 8230, 8005],
  JUNGLE: [8010, 8128, 9923, 8021],
  MIDDLE: [8112, 8229, 8010, 8230],
  BOTTOM: [8008, 8005, 8021, 8369],
  UTILITY: [8439, 8214, 8465, 8351],
}
