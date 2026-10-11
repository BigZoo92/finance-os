import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const apiFetchMock = vi.fn()

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')

  return {
    ...actual,
    apiFetch: (...args: Parameters<typeof actual.apiFetch>) => apiFetchMock(...args),
  }
})

import {
  fetchExternalInvestmentCashFlows,
  fetchExternalInvestmentPositions,
  fetchExternalInvestmentStatus,
  fetchExternalInvestmentSummary,
  fetchExternalInvestmentSyncRuns,
  fetchExternalInvestmentTrades,
  postExternalInvestmentSync,
} from './api'
import {
  getDemoExternalInvestmentPositions,
  getDemoExternalInvestmentStatus,
  getDemoExternalInvestmentSummary,
} from './demo-data'
import {
  externalInvestmentsPositionsQueryOptionsWithMode,
  externalInvestmentsStatusQueryOptionsWithMode,
  externalInvestmentsSummaryQueryOptionsWithMode,
} from './query-options'

const failure = (path: string, status: number | 'network_error' = 503) =>
  new ApiRequestError({
    message: 'External investments read failed',
    status,
    url: `http://api:3001${path}`,
    path,
  })

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

describe('external investments API', () => {
  beforeEach(() => {
    apiFetchMock.mockReset()
  })

  it('sends an explicit manual trigger body for all-provider sync', async () => {
    apiFetchMock.mockResolvedValue({
      ok: true,
      requestId: 'req-external-sync',
      enqueued: ['ibkr', 'binance'],
    })

    await postExternalInvestmentSync()

    expect(apiFetchMock).toHaveBeenCalledWith('/integrations/external-investments/sync', {
      method: 'POST',
      body: JSON.stringify({ trigger: 'manual' }),
    })
  })

  it('sends an explicit manual trigger body for provider sync', async () => {
    apiFetchMock.mockResolvedValue({
      ok: true,
      requestId: 'req-external-sync',
      enqueued: ['ibkr'],
    })

    await postExternalInvestmentSync('ibkr')

    expect(apiFetchMock).toHaveBeenCalledWith('/integrations/external-investments/ibkr/sync', {
      method: 'POST',
      body: JSON.stringify({ trigger: 'manual' }),
    })
  })

  it.each([
    ['summary', fetchExternalInvestmentSummary, 500],
    ['positions', fetchExternalInvestmentPositions, 'network_error'],
    ['trades', () => fetchExternalInvestmentTrades(), 404],
    ['cash flows', () => fetchExternalInvestmentCashFlows(), 503],
    ['status', fetchExternalInvestmentStatus, 401],
    ['sync runs', fetchExternalInvestmentSyncRuns, 403],
  ] as const)(
    'rethrows the normalized %s error instead of the demo portfolio',
    async (name, read, status) => {
      const error = failure(`/external-investments/${name}`, status)
      apiFetchMock.mockRejectedValue(error)

      await expect(read()).rejects.toBe(error)
    }
  )
})

describe('external investments queries at the demo/admin boundary', () => {
  beforeEach(() => {
    apiFetchMock.mockReset()
  })

  it('errors the admin queries instead of caching demo positions', async () => {
    apiFetchMock.mockImplementation((path: string) => Promise.reject(failure(path)))
    const queryClient = createQueryClient()
    const summary = externalInvestmentsSummaryQueryOptionsWithMode({ mode: 'admin' })
    const positions = externalInvestmentsPositionsQueryOptionsWithMode({ mode: 'admin' })
    const status = externalInvestmentsStatusQueryOptionsWithMode({ mode: 'admin' })

    await expect(queryClient.query(summary)).rejects.toBeInstanceOf(ApiRequestError)
    await expect(queryClient.query(positions)).rejects.toBeInstanceOf(ApiRequestError)
    await expect(queryClient.query(status)).rejects.toBeInstanceOf(ApiRequestError)

    for (const queryKey of [summary.queryKey, positions.queryKey, status.queryKey]) {
      expect(queryClient.getQueryState(queryKey)?.status).toBe('error')
      expect(queryClient.getQueryData(queryKey)).toBeUndefined()
    }
  })

  it('serves the deterministic demo fixtures without any API call', async () => {
    const queryClient = createQueryClient()

    await expect(
      queryClient.query(externalInvestmentsSummaryQueryOptionsWithMode({ mode: 'demo' }))
    ).resolves.toEqual(getDemoExternalInvestmentSummary())
    await expect(
      queryClient.query(externalInvestmentsPositionsQueryOptionsWithMode({ mode: 'demo' }))
    ).resolves.toEqual(getDemoExternalInvestmentPositions())
    await expect(
      queryClient.query(externalInvestmentsStatusQueryOptionsWithMode({ mode: 'demo' }))
    ).resolves.toEqual(getDemoExternalInvestmentStatus())
    expect(apiFetchMock).not.toHaveBeenCalled()
  })
})
