export * from './champions'
export * from './items'
export * from './queues'

/** Patches covered by the synthetic showcase (Data Dragon 16.19.1 to 16.23.1). */
export const SHOWCASE_PATCHES = ['16.19', '16.20', '16.21', '16.22', '16.23'] as const

/** Official League-V4 tiers, lowest first. */
export const RANK_TIERS = [
  'IRON',
  'BRONZE',
  'SILVER',
  'GOLD',
  'PLATINUM',
  'EMERALD',
  'DIAMOND',
  'MASTER',
  'GRANDMASTER',
  'CHALLENGER',
] as const
export type RankTier = (typeof RANK_TIERS)[number]

export const RANK_LABEL: Record<RankTier, string> = {
  IRON: 'Fer',
  BRONZE: 'Bronze',
  SILVER: 'Argent',
  GOLD: 'Or',
  PLATINUM: 'Platine',
  EMERALD: 'Émeraude',
  DIAMOND: 'Diamant',
  MASTER: 'Maître',
  GRANDMASTER: 'Grand maître',
  CHALLENGER: 'Challenger',
}

/** Summoner's Rift coordinate bounds used by Match-V5 timeline positions. */
export const RIFT_MAP = { minX: -120, minY: -120, maxX: 14870, maxY: 14980 } as const

/** Ranked Solo/Duo queue id. */
export const QUEUE_RANKED_SOLO = 420

export const DATA_DRAGON_NOTICE =
  "RIFT//OS n'est pas approuvé par Riot Games et ne reflète pas les opinions de Riot Games ni de quiconque officiellement impliqué dans la production ou la gestion des propriétés Riot Games. Riot Games et toutes les propriétés associées sont des marques commerciales ou des marques déposées de Riot Games, Inc."

export const RIOT_LEGAL_NOTICE_EN =
  "RIFT//OS isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc."
