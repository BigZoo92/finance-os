import { z } from 'zod'

/**
 * BigZoo-OS RIFT//OS worker environment. The normalizer turns collected Riot and
 * Data Dragon raw documents into rift tables. It never calls Riot itself.
 */
export const riftWorkerEnvShape = {
  RIFT_NORMALIZER_ENABLED: z
    .string()
    .optional()
    .transform(value => ['1', 'true', 'yes', 'on'].includes((value ?? '').trim().toLowerCase())),
}
