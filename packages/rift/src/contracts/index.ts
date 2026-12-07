/**
 * Transport contracts (Zod, one schema per contract). Owner inputs carry public
 * identifiers only: a Riot ID, a platform and a region, never a key or token.
 */
import { z } from 'zod'

export const riftProvenanceSchema = z.enum(['published', 'showcase', 'private'])

export const RIOT_PLATFORMS = [
  'EUW1',
  'EUN1',
  'NA1',
  'KR',
  'JP1',
  'BR1',
  'LA1',
  'LA2',
  'OC1',
  'TR1',
  'RU',
  'ME1',
  'SG2',
  'TW2',
  'VN2',
] as const
export const RIOT_REGIONS = ['europe', 'americas', 'asia', 'sea'] as const

/** Platform to regional routing value (Account-V1 and Match-V5 use the region). */
export const PLATFORM_REGION: Record<
  (typeof RIOT_PLATFORMS)[number],
  (typeof RIOT_REGIONS)[number]
> = {
  EUW1: 'europe',
  EUN1: 'europe',
  TR1: 'europe',
  RU: 'europe',
  ME1: 'europe',
  NA1: 'americas',
  BR1: 'americas',
  LA1: 'americas',
  LA2: 'americas',
  KR: 'asia',
  JP1: 'asia',
  OC1: 'sea',
  SG2: 'sea',
  TW2: 'sea',
  VN2: 'sea',
}

/** Riot ID game name: 3 to 16 characters, tag line: 3 to 5 alphanumerics (Riot rules). */
export const riftTargetInputSchema = z.object({
  gameName: z.string().trim().min(3).max(16),
  tagLine: z
    .string()
    .trim()
    .regex(/^[\p{L}\p{N}]{3,5}$/u),
  platform: z.enum(RIOT_PLATFORMS),
  enabled: z.boolean(),
})
export type RiftTargetInput = z.infer<typeof riftTargetInputSchema>

/** `ingest_target.config` written for the collector (public identifiers only). */
export const toIngestTargetConfig = (input: RiftTargetInput) => ({
  gameName: input.gameName,
  tagLine: input.tagLine,
  platform: input.platform,
  region: PLATFORM_REGION[input.platform],
})

/** Target key before the collector resolves the PUUID (contract §6). */
export const pendingTargetKey = (input: Pick<RiftTargetInput, 'gameName' | 'tagLine'>) =>
  `riotid:${input.gameName.toLowerCase()}#${input.tagLine.toLowerCase()}`

export const riftPublicationInputSchema = z.object({ enabled: z.boolean() })

export const insightCategorySchema = z.enum(['pattern', 'patch', 'meta', 'progress'])

export const riftPreferencesInputSchema = z.object({
  mutedCategories: z.array(insightCategorySchema).max(4),
  minStrength: z.enum(['low', 'medium', 'high']),
})

export const riftNoteInputSchema = z.object({
  matchId: z.string().trim().min(3).max(40),
  body: z.string().trim().min(1).max(2000),
})

const notebookFilterSchema = z.object({
  championId: z.number().int().positive().optional(),
  role: z.enum(['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']).optional(),
  patch: z
    .string()
    .regex(/^\d+\.\d+$/)
    .optional(),
  opponentChampionId: z.number().int().positive().optional(),
  minSessionIndex: z.number().int().min(1).max(20).optional(),
  maxSessionIndex: z.number().int().min(1).max(20).optional(),
  minDurationMin: z.number().min(0).max(90).optional(),
  maxDurationMin: z.number().min(0).max(90).optional(),
})

export const riftNotebookInputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  metric: z.enum([
    'winRate',
    'kda',
    'killParticipation',
    'damageShare',
    'deathsPer10',
    'csPerMin',
    'goldPerMin',
    'goldDiff10',
    'csDiff10',
    'visionPerMin',
    'objectiveParticipation',
    'goldDiff15',
    'damageTakenShare',
  ]),
  left: notebookFilterSchema,
  right: notebookFilterSchema,
})

export const riftDuoConsentInputSchema = z.object({
  /** Partner identity as a Riot ID: the collector resolves it, consent is recorded by the owner. */
  gameName: z.string().trim().min(3).max(16),
  tagLine: z
    .string()
    .trim()
    .regex(/^[\p{L}\p{N}]{3,5}$/u),
  label: z.string().trim().min(1).max(40),
  consentRecordedAt: z.string().datetime(),
})

export const RIFT_ERROR_CODES = [
  'DEMO_MODE_FORBIDDEN',
  'NOT_FOUND',
  'INVALID_INPUT',
  'NOT_CONFIGURED',
  'UNAVAILABLE',
] as const
