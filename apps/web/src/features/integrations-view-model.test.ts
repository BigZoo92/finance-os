import { describe, expect, it } from 'vitest'
import { getDemoPowensStatus } from './demo-data'
import { getDemoExternalInvestmentStatus } from './external-investments/demo-data'
import {
  canRunIntegrationAction,
  createIntegrationProviders,
  getSafeIntegrationError,
} from './integrations-view-model'

describe('integration provider presentation', () => {
  it('maps Powens connection states to human actions', () => {
    const response = getDemoPowensStatus()
    expect(createIntegrationProviders({ powens: response, external: null })[0]).toMatchObject({
      state: 'reconnect_required',
      primaryAction: 'reconnect',
      primaryActionLabel: 'Reconnecter',
    })
    expect(
      createIntegrationProviders({ powens: { ...response, connections: [] }, external: null })[0]
    ).toMatchObject({ state: 'not_configured', primaryAction: 'connect' })
  })

  it('keeps adding another bank reachable once a bank is connected', () => {
    const response = getDemoPowensStatus()
    const connected = response.connections.map(connection => ({
      ...connection,
      status: 'connected' as const,
    }))
    expect(
      createIntegrationProviders({
        powens: { ...response, connections: connected },
        external: null,
      })[0]
    ).toMatchObject({
      primaryAction: 'sync',
      primaryActionLabel: 'Synchroniser',
      secondaryAction: 'add_bank',
      secondaryActionLabel: 'Ajouter une banque',
    })
    expect(createIntegrationProviders({ powens: response, external: null })[0]).toMatchObject({
      primaryAction: 'reconnect',
      primaryActionLabel: 'Reconnecter',
      secondaryAction: 'add_bank',
    })
  })

  it('offers no add-bank action without a bank, in safe mode, or without Powens status', () => {
    const response = getDemoPowensStatus()
    const withoutBank = createIntegrationProviders({
      powens: { ...response, connections: [] },
      external: null,
    })[0]
    expect(withoutBank).toMatchObject({ primaryAction: 'connect', secondaryAction: null })
    expect(
      createIntegrationProviders({
        powens: { ...response, safeModeActive: true },
        external: null,
      })[0]?.secondaryAction
    ).toBeNull()
    expect(
      createIntegrationProviders({ powens: null, external: null })[0]?.secondaryAction
    ).toBeNull()
    const external = createIntegrationProviders({
      powens: null,
      external: getDemoExternalInvestmentStatus(),
    }).slice(1)
    expect(external.map(provider => provider.secondaryAction)).toEqual([null, null])
  })

  it('gates the add-bank action like the other Admin mutations', () => {
    expect(
      canRunIntegrationAction({
        isAdmin: false,
        pending: false,
        safeMode: false,
        action: 'add_bank',
      })
    ).toBe(false)
    expect(
      canRunIntegrationAction({ isAdmin: true, pending: false, safeMode: true, action: 'add_bank' })
    ).toBe(false)
    expect(
      canRunIntegrationAction({
        isAdmin: true,
        pending: false,
        safeMode: false,
        action: 'add_bank',
      })
    ).toBe(true)
    expect(getSafeIntegrationError('add_bank')).toBe(getSafeIntegrationError('connect'))
  })

  it('uses the legitimate connect flow for reconnect-required state', () => {
    const model = createIntegrationProviders({ powens: getDemoPowensStatus(), external: null })[0]
    expect(model?.primaryAction).toBe('reconnect')
  })

  it('gates mutations by Admin mode, safe mode and pending state', () => {
    expect(
      canRunIntegrationAction({ isAdmin: false, pending: false, safeMode: false, action: 'sync' })
    ).toBe(false)
    expect(
      canRunIntegrationAction({ isAdmin: true, pending: false, safeMode: true, action: 'sync' })
    ).toBe(false)
    expect(
      canRunIntegrationAction({ isAdmin: true, pending: true, safeMode: false, action: 'sync' })
    ).toBe(false)
    expect(
      canRunIntegrationAction({ isAdmin: true, pending: false, safeMode: false, action: 'sync' })
    ).toBe(true)
  })

  it('maps IBKR and Binance without exposing configuration internals', () => {
    const providers = createIntegrationProviders({
      powens: null,
      external: getDemoExternalInvestmentStatus(),
    })
    expect(providers.slice(1).map(provider => provider.state)).toEqual(['up_to_date', 'attention'])
    expect(JSON.stringify(providers)).not.toMatch(/token|secret|requestId|credential|environment/i)
  })

  it('explains an IBKR statement that is not ready yet as a retryable state', () => {
    const external = getDemoExternalInvestmentStatus()
    const notReady = {
      ...external,
      health: external.health.map(item =>
        item.provider === 'ibkr'
          ? {
              ...item,
              status: 'failing' as const,
              lastErrorCode: 'PROVIDER_STATEMENT_NOT_READY',
              lastErrorMessage: 'Relevé IBKR pas encore prêt',
            }
          : item
      ),
    }
    const ibkr = createIntegrationProviders({ powens: null, external: notReady })[1]
    expect(ibkr).toMatchObject({
      id: 'ibkr',
      state: 'attention',
      detail: 'Relevé IBKR pas encore prêt. Relancez dans quelques minutes.',
      primaryAction: 'sync',
      primaryActionLabel: 'Relancer',
    })

    const failing = {
      ...external,
      health: external.health.map(item =>
        item.provider === 'ibkr'
          ? { ...item, status: 'failing' as const, lastErrorCode: 'PROVIDER_SCHEMA_CHANGED' }
          : item
      ),
    }
    expect(createIntegrationProviders({ powens: null, external: failing })[1]).toMatchObject({
      state: 'error',
      detail: 'La dernière synchronisation a échoué',
    })
  })

  it('says so when a sync works but detects no holdings', () => {
    const external = getDemoExternalInvestmentStatus()
    const emptyBinance = {
      ...external,
      connections: external.connections.map(connection =>
        connection.provider === 'binance'
          ? {
              ...connection,
              status: 'connected',
              lastSyncStatus: 'OK',
              syncMetadata: { rowCounts: { positions: 0, rawImports: 1 }, degradedReasons: [] },
            }
          : connection
      ),
      health: external.health.map(item =>
        item.provider === 'binance' ? { ...item, status: 'healthy' as const } : item
      ),
    }
    const [, ibkr, binance] = createIntegrationProviders({ powens: null, external: emptyBinance })
    expect(binance).toMatchObject({
      state: 'up_to_date',
      detail: 'Connexion opérationnelle · aucun avoir détecté',
    })
    // A provider with holdings keeps the plain healthy wording.
    expect(ibkr?.detail).toBe('Connexion opérationnelle')
  })

  it('treats an IBKR period without activity as an empty, working connection', () => {
    const external = getDemoExternalInvestmentStatus()
    const noActivity = {
      ...external,
      connections: external.connections.map(connection =>
        connection.provider === 'ibkr'
          ? {
              ...connection,
              status: 'degraded',
              syncMetadata: { rowCounts: {}, degradedReasons: ['PROVIDER_NO_ACTIVITY'] },
            }
          : connection
      ),
      health: external.health.map(item =>
        item.provider === 'ibkr' ? { ...item, status: 'degraded' as const } : item
      ),
    }
    expect(createIntegrationProviders({ powens: null, external: noActivity })[1]).toMatchObject({
      state: 'up_to_date',
      detail: 'Connexion opérationnelle · aucun avoir détecté',
    })
  })

  it('claims no emptiness without a successful sync', () => {
    const external = getDemoExternalInvestmentStatus()
    const neverSynced = {
      ...external,
      connections: external.connections.map(connection => ({
        ...connection,
        lastSuccessAt: null,
        syncMetadata: { rowCounts: { positions: 0 } },
      })),
      health: external.health.map(item => ({ ...item, status: 'healthy' as const })),
    }
    const details = createIntegrationProviders({ powens: null, external: neverSynced })
      .slice(1)
      .map(provider => provider.detail)
    expect(details).toEqual(['Connexion opérationnelle', 'Connexion opérationnelle'])
  })

  it('never returns a raw server error', () => {
    const raw = 'ECONNREFUSED PRIVATE_TOKEN request req-123'
    expect(getSafeIntegrationError('sync')).not.toContain(raw)
    expect(getSafeIntegrationError('sync')).not.toMatch(/token|request/i)
  })
})
