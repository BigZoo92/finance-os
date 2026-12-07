/**
 * Provider registry and per-provider reliability policies.
 *
 * Platform level: providers are identified by string ids only, no domain
 * package is imported. A policy says how fresh the provider must be (a daily
 * Enedis feed and a transaction sync do not have the same budget), how many
 * failures it takes to change state (hysteresis), how long notices cool
 * down, and which source paths a narrow adapter repair may touch.
 */

export const INTEGRATION_PROVIDER_IDS = [
  'powens',
  'ibkr',
  'binance',
  'market-data',
  'enedis',
  'chesscom',
  'riot',
  'discord',
  'llm',
] as const

export type KnownIntegrationProviderId = (typeof INTEGRATION_PROVIDER_IDS)[number]

export interface IntegrationPolicy {
  readonly provider: string
  readonly label: string
  /** Owning domain (display only). */
  readonly domain: 'finance' | 'home' | 'rift' | 'chess' | 'platform'
  /** Minutes without a success before a healthy provider becomes `delayed`; null when on demand. */
  readonly delayedAfterMinutes: number | null
  /** Consecutive transient failures before `degraded`. */
  readonly degradeAfterFailures: number
  /** Consecutive transient failures before `unavailable`. */
  readonly unavailableAfterFailures: number
  /** Consecutive failures of the same code-defect class before `broken`. */
  readonly brokenAfterRepairableFailures: number
  /** Consecutive successes before an unavailable/broken/auth-required provider is healthy again. */
  readonly recoverAfterSuccesses: number
  /** A recovered fingerprint reopening within this window is not announced again. */
  readonly notifyCooldownMinutes: number
  /** An open incident older than this is escalated. */
  readonly escalateAfterMinutes: number
  /** Whether code-defect incidents may produce a repair task. */
  readonly repairEligible: boolean
  /** Source path prefixes a low-risk adapter repair may touch (tests and fixtures included). */
  readonly adapterPaths: ReadonlyArray<string>
}

const base = {
  degradeAfterFailures: 2,
  unavailableAfterFailures: 4,
  brokenAfterRepairableFailures: 2,
  recoverAfterSuccesses: 2,
  notifyCooldownMinutes: 6 * 60,
  escalateAfterMinutes: 24 * 60,
  repairEligible: true,
} as const

const HOUR = 60

export const DEFAULT_INTEGRATION_POLICIES: ReadonlyArray<IntegrationPolicy> = [
  {
    ...base,
    provider: 'powens',
    label: 'Powens (banques)',
    domain: 'finance',
    // Transaction sync runs several times a day; a day and a half without one is late.
    delayedAfterMinutes: 36 * HOUR,
    escalateAfterMinutes: 12 * HOUR,
    adapterPaths: ['packages/powens/src/'],
  },
  {
    ...base,
    provider: 'ibkr',
    label: 'IBKR Flex',
    domain: 'finance',
    delayedAfterMinutes: 48 * HOUR,
    // Read-only finance boundary: an incident is reported, never auto-repaired.
    repairEligible: false,
    adapterPaths: [],
  },
  {
    ...base,
    provider: 'binance',
    label: 'Binance (lecture)',
    domain: 'finance',
    delayedAfterMinutes: 48 * HOUR,
    // Read-only finance boundary (signed GET allowlist): never auto-repaired.
    repairEligible: false,
    adapterPaths: [],
  },
  {
    ...base,
    provider: 'market-data',
    label: 'Données de marché',
    domain: 'finance',
    delayedAfterMinutes: 30 * HOUR,
    adapterPaths: ['packages/market-data/src/'],
  },
  {
    ...base,
    provider: 'enedis',
    label: 'Enedis (Conso API)',
    domain: 'home',
    // Daily consumption is published the next morning: only a missing second day is late.
    delayedAfterMinutes: 54 * HOUR,
    degradeAfterFailures: 2,
    unavailableAfterFailures: 3,
    escalateAfterMinutes: 48 * HOUR,
    adapterPaths: ['packages/home/src/'],
  },
  {
    ...base,
    provider: 'chesscom',
    label: 'Chess.com PubAPI',
    domain: 'chess',
    delayedAfterMinutes: 48 * HOUR,
    adapterPaths: ['packages/chess/src/', 'apps/collector/internal/chesscom/'],
  },
  {
    ...base,
    provider: 'riot',
    label: 'Riot API',
    domain: 'rift',
    delayedAfterMinutes: 48 * HOUR,
    adapterPaths: ['packages/rift/src/', 'apps/collector/internal/riot/'],
  },
  {
    ...base,
    provider: 'discord',
    label: 'Discord (notifications)',
    domain: 'platform',
    delayedAfterMinutes: null,
    repairEligible: false,
    adapterPaths: [],
  },
  {
    ...base,
    provider: 'llm',
    label: 'LLM',
    domain: 'platform',
    delayedAfterMinutes: null,
    repairEligible: false,
    adapterPaths: [],
  },
]

export interface IntegrationRegistry {
  readonly policies: ReadonlyArray<IntegrationPolicy>
  readonly policyOf: (provider: string) => IntegrationPolicy | undefined
}

/** Builds a registry; extra policies (tests, a new provider) are appended, duplicates refused. */
export const createIntegrationRegistry = (
  policies: ReadonlyArray<IntegrationPolicy> = DEFAULT_INTEGRATION_POLICIES
): IntegrationRegistry => {
  const byId = new Map<string, IntegrationPolicy>()
  for (const policy of policies) {
    if (byId.has(policy.provider)) {
      throw new Error(`createIntegrationRegistry: duplicate provider "${policy.provider}"`)
    }
    byId.set(policy.provider, policy)
  }
  return { policies: [...byId.values()], policyOf: provider => byId.get(provider) }
}
