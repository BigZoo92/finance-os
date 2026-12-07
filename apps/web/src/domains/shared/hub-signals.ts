import type { PowensStatusResponse } from '@/features/powens/types'

export type HubSignal = { label: string; tone: 'neutral' | 'warning' }

const NEEDS_ATTENTION = new Set(['error', 'reconnect_required'])

/**
 * Owner-only Finance signal on the hub, from the existing Powens status read (no new call).
 * `null` while the status is unknown: the hub shows nothing rather than a guess.
 */
export const buildFinanceHubSignal = (
  status: Pick<PowensStatusResponse, 'connections'> | undefined
): HubSignal | null => {
  if (!status) return null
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
