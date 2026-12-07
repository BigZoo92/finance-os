import { describe, expect, it } from 'bun:test'
import { createProviderRegistry } from '@finance-os/provider-runtime'
import { Elysia } from 'elysia'
import { createDashboardRuntimePlugin } from '../plugin'
import { createRuntimeRepositoriesFixture } from '../test-support/runtime-repositories-fixture'
import type { DashboardManualAssetResponse, DashboardRouteRuntime } from '../types'
import { createManualAssetsRoute } from './manual-assets'

const sampleManualAsset: DashboardManualAssetResponse = {
  assetId: 42,
  type: 'manual',
  origin: 'manual',
  source: 'manual',
  name: 'Private equity sidecar',
  currency: 'EUR',
  valuation: 12500,
  valuationAsOf: '2026-04-14T08:00:00.000Z',
  enabled: true,
  note: 'Valorisation saisie manuellement',
  category: 'private_markets',
  ledgerWrapper: null,
  metadata: {
    note: 'Valorisation saisie manuellement',
    category: 'private_markets',
  },
  createdAt: '2026-04-14T08:00:00.000Z',
  updatedAt: '2026-04-14T08:00:00.000Z',
}

const createRuntime = (
  overrides?: Partial<DashboardRouteRuntime['useCases']>
): DashboardRouteRuntime => ({
  repositories: createRuntimeRepositoriesFixture(),
  useCases: {
    getSummary: async () => {
      throw new Error('not used')
    },
    getTransactions: async () => {
      throw new Error('not used')
    },
    requestTransactionsBackgroundRefresh: async () => false,
    updateTransactionClassification: async () => null,
    getGoals: async () => ({ items: [] }),
    createGoal: async () => {
      throw new Error('not used')
    },
    updateGoal: async () => null,
    archiveGoal: async () => null,
    getDerivedRecomputeStatus: async () => {
      throw new Error('not used')
    },
    runDerivedRecompute: async () => {
      throw new Error('not used')
    },
    getManualAssets: async () => ({ items: [] }),
    createManualAsset: async () => sampleManualAsset,
    updateManualAsset: async () => sampleManualAsset,
    deleteManualAsset: async assetId => ({
      ok: true,
      assetId,
    }),
    ...overrides,
  },
  providerRegistry: createProviderRegistry([]),
})

const createApp = ({
  mode,
  runtime,
}: {
  mode: 'admin' | 'demo'
  runtime?: DashboardRouteRuntime
}) =>
  new Elysia()
    .derive(() => ({
      auth: { mode } as const,
      internalAuth: {
        hasValidToken: false,
        tokenSource: null,
      },
      requestMeta: {
        requestId: 'req-manual-assets-test',
        startedAtMs: Date.now(),
      },
    }))
    .use(createDashboardRuntimePlugin(runtime ?? createRuntime()))
    .use(createManualAssetsRoute())

describe('createManualAssetsRoute', () => {
  it('returns demo fixtures in demo mode', async () => {
    const app = createApp({ mode: 'demo' })

    const response = await app.handle(new Request('http://finance-os.local/manual-assets'))
    const payload = (await response.json()) as { items: DashboardManualAssetResponse[] }

    expect(response.status).toBe(200)
    expect(payload.items.length).toBeGreaterThan(0)
    expect(payload.items.every(item => item.origin === 'manual')).toBe(true)
  })

  it('returns an empty admin list when no manual asset exists yet', async () => {
    const app = createApp({
      mode: 'admin',
      runtime: createRuntime({
        getManualAssets: async () => ({ items: [] }),
      }),
    })

    const response = await app.handle(new Request('http://finance-os.local/manual-assets'))
    const payload = (await response.json()) as { items: DashboardManualAssetResponse[] }

    expect(response.status).toBe(200)
    expect(payload.items).toEqual([])
  })

  it('creates a manual asset in admin mode', async () => {
    const app = createApp({
      mode: 'admin',
      runtime: createRuntime({
        getManualAssets: async () => ({ items: [] }),
        createManualAsset: async input => ({
          ...sampleManualAsset,
          name: input.name,
          valuation: input.valuation,
        }),
      }),
    })

    const response = await app.handle(
      new Request('http://finance-os.local/manual-assets', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          assetType: 'manual',
          name: 'Private equity sidecar',
          currency: 'EUR',
          valuation: 12500,
          valuationAsOf: null,
          note: 'Valorisation saisie manuellement',
          category: 'private_markets',
          enabled: true,
        }),
      })
    )
    const payload = (await response.json()) as DashboardManualAssetResponse

    expect(response.status).toBe(200)
    expect(payload.name).toBe('Private equity sidecar')
    expect(payload.valuation).toBe(12500)
  })

  const postBody = (extra: Record<string, unknown>) =>
    new Request('http://finance-os.local/manual-assets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        assetType: 'cash',
        name: 'LDDS',
        currency: 'EUR',
        valuation: 12000,
        valuationAsOf: null,
        note: null,
        category: null,
        enabled: true,
        ...extra,
      }),
    })

  it('accepts every advisor wrapper, null and an absent field', async () => {
    const received: unknown[] = []
    const app = createApp({
      mode: 'admin',
      runtime: createRuntime({
        createManualAsset: async input => {
          received.push('ledgerWrapper' in input ? input.ledgerWrapper : 'absent')
          return {
            ...sampleManualAsset,
            ledgerWrapper: input.ledgerWrapper ?? null,
            ledger: input.ledgerWrapper ? 'synced' : 'not_shared',
          }
        },
      }),
    })
    const wrappers = [
      'LIVRET_A',
      'LDDS',
      'LEP',
      'CURRENT',
      'SAVINGS_OTHER',
      'ASSURANCE_VIE',
      'PER',
      'PEA',
      'PEA_PME',
      'CTO',
      'CRYPTO',
    ]
    for (const ledgerWrapper of [...wrappers, null]) {
      const response = await app.handle(postBody({ ledgerWrapper }))
      expect(response.status).toBe(200)
    }
    const response = await app.handle(postBody({}))
    const payload = (await response.json()) as DashboardManualAssetResponse
    expect(response.status).toBe(200)
    expect(payload.ledger).toBe('not_shared')
    expect(received).toEqual([...wrappers, null, 'absent'])
  })

  it('rejects an unknown advisor wrapper', async () => {
    let called = false
    const app = createApp({
      mode: 'admin',
      runtime: createRuntime({
        createManualAsset: async () => {
          called = true
          return sampleManualAsset
        },
      }),
    })
    for (const ledgerWrapper of ['OTHER', 'ldds', 42]) {
      const response = await app.handle(postBody({ ledgerWrapper }))
      expect(response.status).toBe(422)
    }
    expect(called).toBe(false)
  })

  it('reports the ledger outcome of a delete', async () => {
    const app = createApp({
      mode: 'admin',
      runtime: createRuntime({
        deleteManualAsset: async (assetId, input) => ({
          ok: true,
          assetId,
          ledger: input.requestId === 'req-manual-assets-test' ? 'not_shared' : 'failed',
        }),
      }),
    })
    const response = await app.handle(
      new Request('http://finance-os.local/manual-assets/42', { method: 'DELETE' })
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ok: true,
      requestId: 'req-manual-assets-test',
      assetId: 42,
      ledger: 'not_shared',
    })
  })

  it('blocks manual asset creation in demo mode', async () => {
    const app = createApp({ mode: 'demo' })

    const response = await app.handle(
      new Request('http://finance-os.local/manual-assets', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          assetType: 'manual',
          name: 'Not allowed',
          currency: 'EUR',
          valuation: 100,
          valuationAsOf: null,
          note: null,
          category: null,
          enabled: true,
        }),
      })
    )
    const payload = (await response.json()) as { code: string }

    expect(response.status).toBe(403)
    expect(payload.code).toBe('DEMO_MODE_FORBIDDEN')
  })
})
