import type { PowensStatusResponse } from '@/features/powens/types'

export type HubSignal = { label: string; tone: 'neutral' | 'warning' }

const NEEDS_ATTENTION = new Set(['error', 'reconnect_required'])

/**
 * Owner-only Finance signal on the hub, from the existing Powens status read (no new call).
 * `null` while the status is unknown: the hub shows nothing rather than a guess. In safe mode
 * the API answers with mock connections (`fallback: 'safe_mode'`): they are never counted as
 * the owner's banks (contract §3, a private view never falls back to fixtures).
 */
export const buildFinanceHubSignal = (
  status: Pick<PowensStatusResponse, 'connections' | 'fallback'> | undefined
): HubSignal | null => {
  if (!status) return null
  if (status.fallback === 'safe_mode')
    return { label: 'Synchro bancaire en mode sûr', tone: 'warning' }
  const total = status.connections.length
  if (total === 0) return { label: 'Aucune banque connectée', tone: 'warning' }
  const attention = status.connections.filter(connection =>
    NEEDS_ATTENTION.has(connection.status)
  ).length
  if (attention > 0) {
    return {
      label: attention === 1 ? '1 banque à reconnecter' : `${attention} banques à reconnecter`,
      tone: 'warning',
    }
  }
  return { label: total === 1 ? '1 banque à jour' : `${total} banques à jour`, tone: 'neutral' }
}
