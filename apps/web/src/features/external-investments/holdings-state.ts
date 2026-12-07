import type { ExternalInvestmentConnection, ExternalInvestmentProvider } from './types'

/** Shown when a provider's last sync worked but reported no holdings. */
export const EXTERNAL_PROVIDER_NO_HOLDINGS_DETAIL = 'Connexion opérationnelle · aucun avoir détecté'

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

/** IBKR answers a period without any activity this way; it is not a data gap. */
const isNoActivityOnly = (connection: ExternalInvestmentConnection) => {
  const reasons = asRecord(connection.syncMetadata).degradedReasons
  return (
    Array.isArray(reasons) &&
    reasons.length > 0 &&
    reasons.every(reason => reason === 'PROVIDER_NO_ACTIVITY')
  )
}

const syncedWithoutHoldings = (connection: ExternalInvestmentConnection) => {
  if (connection.lastSuccessAt === null || connection.status === 'error') return false
  const positions = asRecord(asRecord(connection.syncMetadata).rowCounts).positions
  if (typeof positions === 'number') return positions === 0
  return isNoActivityOnly(connection)
}

/**
 * True only when every active connection of the provider last synced
 * successfully and reported zero positions. Unknown or failed syncs are not
 * "empty": they stay false so no emptiness is claimed without evidence.
 */
export const isExternalProviderWithoutHoldings = (
  provider: ExternalInvestmentProvider,
  connections: readonly ExternalInvestmentConnection[] | null | undefined
) => {
  const active = (connections ?? []).filter(
    connection => connection.provider === provider && connection.archivedAt === null
  )
  return active.length > 0 && active.every(syncedWithoutHoldings)
}

/** The provider's last sync carried no warning other than "no activity". */
export const isExternalProviderNoActivityOnly = (
  provider: ExternalInvestmentProvider,
  connections: readonly ExternalInvestmentConnection[] | null | undefined
) => {
  const active = (connections ?? []).filter(
    connection => connection.provider === provider && connection.archivedAt === null
  )
  return active.length > 0 && active.every(isNoActivityOnly)
}
