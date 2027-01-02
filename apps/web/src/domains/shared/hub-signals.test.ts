import { describe, expect, it } from 'vitest'
import type { PowensConnectionStatus } from '@/features/powens/types'
import { buildFinanceHubSignal } from './hub-signals'

const connection = (status: PowensConnectionStatus['status']) =>
  ({ status }) as PowensConnectionStatus

describe('buildFinanceHubSignal', () => {
  it('shows nothing while the status is unknown', () => {
    expect(buildFinanceHubSignal(undefined)).toBeNull()
  })

  it('never counts the safe-mode mock connections as the owner banks', () => {
    expect(
      buildFinanceHubSignal({
        connections: [connection('reconnect_required'), connection('error')],
        fallback: 'safe_mode',
      })
    ).toEqual({ label: 'Synchro bancaire en mode sûr', tone: 'warning' })
  })

  it('flags a missing bank connection', () => {
    expect(buildFinanceHubSignal({ connections: [] })).toEqual({
      label: 'Aucune banque connectée',
      tone: 'warning',
    })
  })

  it('counts connections that need a reconnection', () => {
    expect(
      buildFinanceHubSignal({
        connections: [
          connection('connected'),
          connection('reconnect_required'),
          connection('error'),
        ],
      })
    ).toEqual({ label: '2 banques à reconnecter', tone: 'warning' })
  })

  it('reports healthy connections', () => {
    expect(buildFinanceHubSignal({ connections: [connection('connected')] })).toEqual({
      label: '1 banque à jour',
      tone: 'neutral',
    })
    expect(
      buildFinanceHubSignal({ connections: [connection('connected'), connection('syncing')] })
    ).toEqual({ label: '2 banques à jour', tone: 'neutral' })
  })
})
