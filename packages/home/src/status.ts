import type { HomeIntegrationState } from './contracts'
import type { HomeProviderErrorCode } from './provider/errors'
import { addDays, daysBetween, type IsoDay, parisMinuteOfDay, parisToday } from './time'

/**
 * Typed health of the electricity provider. Consumed by the `/home` API and by
 * the reliability owner (provider state model), which maps it into its own
 * hysteresis; this module never imports reliability code.
 */

export type HomeProviderStateRecord = {
  readonly enabled: boolean
  readonly configured: boolean
  readonly lastAttemptAt: Date | null
  readonly lastSuccessAt: Date | null
  readonly lastErrorCode: string | null
  readonly latestDay: IsoDay | null
  readonly consentExpiresAt: Date | null
}

export type HomeProviderHealth = {
  readonly provider: 'conso_api'
  readonly domain: 'home'
  readonly state: Exclude<HomeIntegrationState, 'demo'>
  readonly checkedAt: string
  readonly lastAttemptAt: string | null
  readonly lastSuccessAt: string | null
  readonly lastErrorCode: string | null
  readonly latestDay: IsoDay | null
  readonly delayDays: number | null
  readonly consentExpiresAt: string | null
  /** Short French explanation for an operator, no secret, no identifier. */
  readonly detail: string
}

const AUTH: ReadonlySet<string> = new Set<HomeProviderErrorCode>([
  'ConsentExpired',
  'ConsentRevoked',
  'InvalidCredentials',
])
const BROKEN: ReadonlySet<string> = new Set<HomeProviderErrorCode>([
  'InvalidConfiguration',
  'SchemaChanged',
])
const TRANSIENT: ReadonlySet<string> = new Set<HomeProviderErrorCode>([
  'RateLimited',
  'UpstreamUnavailable',
])

const DETAIL: Record<HomeProviderHealth['state'], string> = {
  disabled: 'Intégration désactivée',
  not_configured: 'Jeton ou PRM absent',
  never_synced: 'Aucune synchronisation encore',
  healthy: 'Données à jour',
  delayed: 'Publication Enedis en retard',
  degraded: 'Dernière synchronisation en échec',
  unavailable: 'Service indisponible',
  auth_required: 'Consentement ou jeton à renouveler',
  broken: 'Configuration ou contrat à corriger',
}

export const deriveHomeProviderHealth = (
  record: HomeProviderStateRecord | null,
  nowMs: number
): HomeProviderHealth => {
  const today = parisToday(nowMs)
  const expected = parisMinuteOfDay(nowMs) >= 10 * 60 ? addDays(today, -1) : addDays(today, -2)
  const delayDays = record?.latestDay ? Math.max(0, daysBetween(record.latestDay, expected)) : null

  let state: HomeProviderHealth['state']
  if (record === null || !record.configured)
    state = record && !record.enabled ? 'disabled' : 'not_configured'
  else if (!record.enabled) state = 'disabled'
  else if (record.lastAttemptAt === null) state = 'never_synced'
  else if (record.lastErrorCode && AUTH.has(record.lastErrorCode)) state = 'auth_required'
  else if (record.lastErrorCode && BROKEN.has(record.lastErrorCode)) state = 'broken'
  else if (record.lastErrorCode && TRANSIENT.has(record.lastErrorCode)) {
    const recent =
      record.lastSuccessAt !== null && nowMs - record.lastSuccessAt.getTime() < 48 * 3_600_000
    state = recent ? 'degraded' : 'unavailable'
  } else if (delayDays === null) state = 'never_synced'
  else state = delayDays === 0 ? 'healthy' : delayDays <= 2 ? 'delayed' : 'degraded'

  return {
    provider: 'conso_api',
    domain: 'home',
    state,
    checkedAt: new Date(nowMs).toISOString(),
    lastAttemptAt: record?.lastAttemptAt?.toISOString() ?? null,
    lastSuccessAt: record?.lastSuccessAt?.toISOString() ?? null,
    lastErrorCode: record?.lastErrorCode ?? null,
    latestDay: record?.latestDay ?? null,
    delayDays,
    consentExpiresAt: record?.consentExpiresAt?.toISOString() ?? null,
    detail: DETAIL[state],
  }
}
