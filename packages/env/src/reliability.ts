import { z } from 'zod'

/**
 * BigZoo-OS reliability runtime and repair orchestrator flags (docs/bigzoo-os/reliability.md).
 *
 * The schema validates the raw strings and keeps them as strings: defaults, clamping and the
 * live kill-switch reads stay in `@finance-os/integrations` (`readReliabilityConfig`,
 * `envKillSwitchReader`), which accept any plain record. A typo (`REPAIR_MODE=D`,
 * `RELIABILITY_ENABLED=ture`) now fails the boot instead of silently falling back.
 */

const optionalString = (pattern: RegExp, hint: string) =>
  z.string().trim().regex(pattern, hint).optional()

const flag = optionalString(/^(|1|0|true|false|yes|no|on|off)$/i, 'expected a boolean flag')
const integer = optionalString(/^\d*$/, 'expected a non-negative integer')
const usd = optionalString(/^(\d{1,6}(\.\d{1,6})?)?$/, 'expected a decimal USD amount')

/** Shared by the API (Santé page, kill switches) and the worker (runtime, repairs). */
export const reliabilityApiEnvShape = {
  RELIABILITY_ENABLED: flag,
  RELIABILITY_INTERVAL_MS: integer,
  RELIABILITY_DISCORD_MODE: optionalString(/^(|dry_run|live)$/, 'expected dry_run or live'),
  RELIABILITY_NOTICE_CAP_PER_HOUR: integer,
  REPAIR_ENABLED: flag,
  REPAIR_MODE: optionalString(/^[abc]?$/i, 'expected A, B or C'),
  REPAIR_AUTO_MERGE: flag,
  REPAIR_MAX_ATTEMPTS: integer,
  REPAIR_COOLDOWN_MINUTES: integer,
  REPAIR_TIMEOUT_MS: integer,
  REPAIR_KILL_SWITCH: flag,
  REPAIR_DISABLED_PROVIDERS: optionalString(/^[a-z0-9:,\s-]*$/i, 'expected provider ids'),
  REPAIR_MODE_B_ENABLED: flag,
  REPAIR_MODE_C_ENABLED: flag,
  REPAIR_MODE_C_BUDGET_RUN_USD: usd,
  REPAIR_MODE_C_BUDGET_DAILY_USD: usd,
  REPAIR_MODE_C_BUDGET_MONTHLY_USD: usd,
  REPAIR_MODE_C_MAX_INVOCATIONS_PER_DAY: integer,
}

export const reliabilityWorkerEnvShape = {
  ...reliabilityApiEnvShape,
  /** Paid repair mode key (mode C only). Secret, worker only. */
  REPAIR_MODE_C_API_KEY: z.string().trim().min(1).optional(),
}

export const RELIABILITY_ENV_NAMES = Object.keys(reliabilityWorkerEnvShape) as ReadonlyArray<
  keyof typeof reliabilityWorkerEnvShape
>

/** The validated reliability names as the plain record `readReliabilityConfig` reads. */
export const pickReliabilityEnv = (
  values: Partial<Record<keyof typeof reliabilityWorkerEnvShape, string | undefined>>
): Readonly<Record<string, string | undefined>> =>
  Object.fromEntries(RELIABILITY_ENV_NAMES.map(name => [name, values[name]]))
