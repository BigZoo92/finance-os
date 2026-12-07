import { z } from 'zod'

/**
 * BigZoo-OS Maison (home) environment. Spread into the API and worker shapes
 * in `index.ts`. The Conso API token and the PRM live in the worker only: the
 * API never calls the provider, it reads stored data and records owner
 * refresh requests. Missing credentials disable the integration, they never
 * fail the boot.
 */

const toBoolean = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform(value => {
      if (value === undefined) return fallback
      const normalized = value.trim().toLowerCase()
      return (
        normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on'
      )
    })

export const homeApiEnvShape = {
  /** Minimum delay between two owner manual refresh requests. */
  HOME_MANUAL_REFRESH_COOLDOWN_SECONDS: z.coerce.number().int().min(300).max(86_400).default(3_600),
}

export const homeWorkerEnvShape = {
  /** Kill switch for the electricity sync (default on; still inactive without credentials). */
  HOME_ENERGY_SYNC_ENABLED: toBoolean(true),
  HOME_CONSO_API_BASE_URL: z
    .string()
    .trim()
    .url()
    .default('https://conso.boris.sh/api')
    .transform(value => value.replace(/\/+$/, '')),
  /** Bearer token from the Conso API consent flow. Secret. */
  HOME_CONSO_API_TOKEN: z.string().trim().min(1).optional(),
  /** 14-digit meter identifier (PRM). Personal data, server only. */
  HOME_CONSO_API_PRM: z
    .string()
    .trim()
    .regex(/^\d{14}$/, 'HOME_CONSO_API_PRM must be 14 digits')
    .optional(),
  HOME_CONSO_API_USER_AGENT: z.string().trim().min(1).default('BigZoo-OS Maison (usage personnel)'),
  HOME_CONSO_API_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(20_000),
  /** Load curve needs the hourly collection enabled on the Enedis account. */
  HOME_LOAD_CURVE_ENABLED: toBoolean(false),
  HOME_BACKFILL_DAYS: z.coerce.number().int().min(1).max(1_095).default(730),
  HOME_RECONCILIATION_DAYS: z.coerce.number().int().min(1).max(60).default(14),
  /** How often the worker checks whether a sync is due (the provider is called at most a few times a day). */
  HOME_SYNC_TICK_MS: z.coerce.number().int().min(60_000).max(3_600_000).default(300_000),
}
