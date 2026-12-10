/**
 * Public static game data (Data Dragon champion ids, keys and names, tags as in
 * `champion.json`). Source: https://ddragon.leagueoflegends.com/cdn/16.23.1/data/en_US/champion.json
 * The real pipeline reads Data Dragon documents collected as provider `ddragon`;
 * this table only seeds the synthetic showcase and offline labels.
 */

export const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const
export type Role = (typeof ROLES)[number]

export const ROLE_LABEL: Record<Role, string> = {
  TOP: 'Top',
  JUNGLE: 'Jungle',
  MIDDLE: 'Mid',
  BOTTOM: 'ADC',
  UTILITY: 'Support',
}

export type ChampionTag = 'Assassin' | 'Fighter' | 'Mage' | 'Marksman' | 'Support' | 'Tank'

export type StaticChampion = {
  id: number
  key: string
  name: string
  tags: readonly ChampionTag[]
  roles: readonly Role[]
}

const c = (
  id: number,
  key: string,
  name: string,
  tags: readonly ChampionTag[],
  roles: readonly Role[]
): StaticChampion => ({ id, key, name, tags, roles })

export const CHAMPIONS: readonly StaticChampion[] = [
  c(266, 'Aatrox', 'Aatrox', ['Fighter'], ['TOP']),
  c(122, 'Darius', 'Darius', ['Fighter'], ['TOP']),
  c(114, 'Fiora', 'Fiora', ['Fighter'], ['TOP']),
  c(86, 'Garen', 'Garen', ['Fighter'], ['TOP']),
  c(24, 'Jax', 'Jax', ['Fighter'], ['TOP']),
  c(54, 'Malphite', 'Malphite', ['Tank'], ['TOP']),
  c(516, 'Ornn', 'Ornn', ['Tank'], ['TOP']),
  c(58, 'Renekton', 'Renekton', ['Fighter'], ['TOP']),
  c(875, 'Sett', 'Sett', ['Fighter', 'Tank'], ['TOP']),
  c(897, 'KSante', "K'Sante", ['Tank', 'Fighter'], ['TOP']),
  c(64, 'LeeSin', 'Lee Sin', ['Fighter', 'Assassin'], ['JUNGLE']),
  c(104, 'Graves', 'Graves', ['Marksman'], ['JUNGLE']),
  c(141, 'Kayn', 'Kayn', ['Fighter', 'Assassin'], ['JUNGLE']),
  c(254, 'Vi', 'Vi', ['Fighter'], ['JUNGLE']),
  c(234, 'Viego', 'Viego', ['Assassin', 'Fighter'], ['JUNGLE']),
  c(113, 'Sejuani', 'Sejuani', ['Tank'], ['JUNGLE']),
  c(120, 'Hecarim', 'Hecarim', ['Fighter', 'Tank'], ['JUNGLE']),
  c(121, 'Khazix', "Kha'Zix", ['Assassin'], ['JUNGLE']),
  c(32, 'Amumu', 'Amumu', ['Tank'], ['JUNGLE']),
  c(131, 'Diana', 'Diana', ['Fighter', 'Mage'], ['JUNGLE', 'MIDDLE']),
  c(103, 'Ahri', 'Ahri', ['Mage', 'Assassin'], ['MIDDLE']),
  c(84, 'Akali', 'Akali', ['Assassin'], ['MIDDLE']),
  c(245, 'Ekko', 'Ekko', ['Assassin', 'Mage'], ['MIDDLE', 'JUNGLE']),
  c(61, 'Orianna', 'Orianna', ['Mage'], ['MIDDLE']),
  c(517, 'Sylas', 'Sylas', ['Mage', 'Assassin'], ['MIDDLE']),
  c(134, 'Syndra', 'Syndra', ['Mage'], ['MIDDLE']),
  c(112, 'Viktor', 'Viktor', ['Mage'], ['MIDDLE']),
  c(157, 'Yasuo', 'Yasuo', ['Fighter', 'Assassin'], ['MIDDLE']),
  c(238, 'Zed', 'Zed', ['Assassin'], ['MIDDLE']),
  c(1, 'Annie', 'Annie', ['Mage'], ['MIDDLE']),
  c(22, 'Ashe', 'Ashe', ['Marksman', 'Support'], ['BOTTOM']),
  c(51, 'Caitlyn', 'Caitlyn', ['Marksman'], ['BOTTOM']),
  c(119, 'Draven', 'Draven', ['Marksman'], ['BOTTOM']),
  c(81, 'Ezreal', 'Ezreal', ['Marksman', 'Mage'], ['BOTTOM']),
  c(202, 'Jhin', 'Jhin', ['Marksman', 'Mage'], ['BOTTOM']),
  c(222, 'Jinx', 'Jinx', ['Marksman'], ['BOTTOM']),
  c(145, 'Kaisa', "Kai'Sa", ['Marksman'], ['BOTTOM']),
  c(21, 'MissFortune', 'Miss Fortune', ['Marksman'], ['BOTTOM']),
  c(67, 'Vayne', 'Vayne', ['Marksman', 'Assassin'], ['BOTTOM']),
  c(498, 'Xayah', 'Xayah', ['Marksman'], ['BOTTOM']),
  c(43, 'Karma', 'Karma', ['Mage', 'Support'], ['UTILITY']),
  c(89, 'Leona', 'Leona', ['Tank', 'Support'], ['UTILITY']),
  c(117, 'Lulu', 'Lulu', ['Support', 'Mage'], ['UTILITY']),
  c(99, 'Lux', 'Lux', ['Mage', 'Support'], ['UTILITY', 'MIDDLE']),
  c(25, 'Morgana', 'Morgana', ['Mage', 'Support'], ['UTILITY']),
  c(267, 'Nami', 'Nami', ['Support', 'Mage'], ['UTILITY']),
  c(111, 'Nautilus', 'Nautilus', ['Tank', 'Support'], ['UTILITY']),
  c(497, 'Rakan', 'Rakan', ['Support'], ['UTILITY']),
  c(412, 'Thresh', 'Thresh', ['Support', 'Fighter'], ['UTILITY']),
]

const BY_ID = new Map(CHAMPIONS.map(champion => [champion.id, champion]))

export const championById = (id: number): StaticChampion | undefined => BY_ID.get(id)

export const championName = (id: number) => BY_ID.get(id)?.name ?? `Champion ${id}`

/** Resolves a champion id to its display name. */
export type ChampionNamer = (id: number) => string

/**
 * Namer backed by a Data Dragon catalog (champion id to name); ids the catalog does not know
 * fall back to the static table. An absent or empty catalog is the static namer.
 */
export const createChampionNamer = (
  catalog: ReadonlyMap<number, string> | undefined
): ChampionNamer =>
  catalog === undefined || catalog.size === 0
    ? championName
    : id => catalog.get(id) ?? championName(id)

export const championsForRole = (role: Role) =>
  CHAMPIONS.filter(champion => champion.roles.includes(role))
