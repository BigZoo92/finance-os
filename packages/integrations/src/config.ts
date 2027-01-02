/**
 * Environment flags of the reliability runtime and the repair orchestrator.
 * Every flag defaults to the safe side: reporting off until the migration is
 * applied, Discord in dry run, repairs off, mode A, auto-merge off, paid mode off.
 * Values are read by name only and never logged.
 */
import type { PaidBudget } from './repair/executors'
import {
  DEFAULT_REPAIR_SETTINGS,
  type EnvKillSwitches,
  type RepairSettings,
} from './repair/orchestrator'
import type { ReliabilitySettings } from './runtime'

type Env = Readonly<Record<string, string | undefined>>

const flag = (value: string | undefined, fallback: boolean) =>
  value === undefined || value.trim() === ''
    ? fallback
    : ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase())

const int = (value: string | undefined, fallback: number, min: number, max: number) => {
  const parsed = Number.parseInt(value ?? '', 10)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback
}

/** Decimal USD string to integer micro-USD (no float arithmetic on the stored amount). */
export const usdToMicroUsd = (value: string | undefined): number => {
  const match = /^\s*(\d{1,6})(?:\.(\d{1,6}))?\s*$/.exec(value ?? '')
  if (!match) return 0
  return Number(match[1]) * 1_000_000 + Number((match[2] ?? '').padEnd(6, '0'))
}

const csv = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)

export interface ReliabilityEnvConfig {
  readonly enabled: boolean
  readonly intervalMs: number
  readonly settings: ReliabilitySettings
  readonly repair: RepairSettings
  readonly modeB: { readonly enabled: boolean }
  readonly modeC: {
    readonly enabled: boolean
    readonly apiKeyConfigured: boolean
    readonly budget: PaidBudget
  }
}

export const readReliabilityConfig = (env: Env): ReliabilityEnvConfig => {
  const mode = (env['REPAIR_MODE'] ?? 'A').trim().toUpperCase()
  return {
    enabled: flag(env['RELIABILITY_ENABLED'], false),
    intervalMs: int(env['RELIABILITY_INTERVAL_MS'], 300_000, 30_000, 86_400_000),
    settings: {
      discordMode: env['RELIABILITY_DISCORD_MODE']?.trim() === 'live' ? 'live' : 'dry_run',
      noticeCapPerProviderPerHour: int(env['RELIABILITY_NOTICE_CAP_PER_HOUR'], 4, 1, 30),
    },
    repair: {
      ...DEFAULT_REPAIR_SETTINGS,
      enabled: flag(env['REPAIR_ENABLED'], false),
      mode: mode === 'B' || mode === 'C' ? mode : 'A',
      autoMerge: flag(env['REPAIR_AUTO_MERGE'], false),
      maxAttemptsPerFingerprint: int(env['REPAIR_MAX_ATTEMPTS'], 3, 1, 10),
      cooldownMinutes: int(env['REPAIR_COOLDOWN_MINUTES'], 24 * 60, 10, 30 * 24 * 60),
      executorTimeoutMs: int(env['REPAIR_TIMEOUT_MS'], 600_000, 10_000, 3_600_000),
    },
    modeB: { enabled: flag(env['REPAIR_MODE_B_ENABLED'], false) },
    modeC: {
      enabled: flag(env['REPAIR_MODE_C_ENABLED'], false),
      apiKeyConfigured: (env['REPAIR_MODE_C_API_KEY'] ?? '').trim().length > 0,
      budget: {
        perRunMicroUsd: usdToMicroUsd(env['REPAIR_MODE_C_BUDGET_RUN_USD']),
        dailyMicroUsd: usdToMicroUsd(env['REPAIR_MODE_C_BUDGET_DAILY_USD']),
        monthlyMicroUsd: usdToMicroUsd(env['REPAIR_MODE_C_BUDGET_MONTHLY_USD']),
        maxInvocationsPerDay: int(env['REPAIR_MODE_C_MAX_INVOCATIONS_PER_DAY'], 0, 0, 100),
      },
    },
  }
}

/** Live getter: the kill switch env is read again at every repair step. */
export const envKillSwitchReader = (env: Env) => (): EnvKillSwitches => ({
  global: flag(env['REPAIR_KILL_SWITCH'], false),
  providers: csv(env['REPAIR_DISABLED_PROVIDERS']),
})
