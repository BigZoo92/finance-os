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

import { getDemoPowensAuditTrail, getDemoPowensStatus, getDemoPowensSyncRuns } from '../demo-data'
import {
  deletePowensConnection,
  fetchPowensAuditTrail,
  fetchPowensDiagnostics,
  postPowensSync,
  fetchPowensStatus,
  fetchPowensConnectUrl,
  fetchPowensSyncBacklog,
  fetchPowensSyncRuns,
} from './api'
import {
  powensAuditTrailQueryOptionsWithMode,
  powensStatusQueryOptionsWithMode,
  powensSyncBacklogQueryOptionsWithMode,
  powensSyncRunsQueryOptionsWithMode,
} from './query-options'

const failure = ({ status, path }: { status: number | 'network_error'; path: string }) =>
  new ApiRequestError({
    message: 'Powens read failed',
    status,
    url: `http://api:3001${path}`,
    path,
  })

describe('powens readers on API failure (admin path)', () => {
  beforeEach(() => {
    apiFetchMock.mockReset()
  })

  it.each([
    ['status', fetchPowensStatus, 404, '/integrations/powens/status'],
    ['sync runs', fetchPowensSyncRuns, 503, '/integrations/powens/sync-runs'],
    ['backlog', fetchPowensSyncBacklog, 'network_error', '/integrations/powens/backlog'],
    ['audit trail', fetchPowensAuditTrail, 503, '/integrations/powens/audit-trail?limit=20'],
    ['diagnostics', fetchPowensDiagnostics, 401, '/integrations/powens/diagnostics'],
  ] as const)(
    'rethrows the normalized %s error instead of demo or synthesized data',
    async (_, read, status, path) => {
      const error = failure({ status, path })
      apiFetchMock.mockRejectedValue(error)

      await expect(read()).rejects.toBe(error)
    }
  )

  it('errors the admin queries instead of caching demo connections, runs or a zero backlog', async () => {
    apiFetchMock.mockImplementation((path: string) =>
      Promise.reject(failure({ status: 503, path }))
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const status = powensStatusQueryOptionsWithMode({ mode: 'admin' })
    const syncRuns = powensSyncRunsQueryOptionsWithMode({ mode: 'admin' })
    const backlog = powensSyncBacklogQueryOptionsWithMode({ mode: 'admin' })
    const auditTrail = powensAuditTrailQueryOptionsWithMode({ mode: 'admin' })

    await expect(queryClient.query(status)).rejects.toBeInstanceOf(ApiRequestError)
    await expect(queryClient.query(syncRuns)).rejects.toBeInstanceOf(ApiRequestError)
    await expect(queryClient.query(backlog)).rejects.toBeInstanceOf(ApiRequestError)
    await expect(queryClient.query(auditTrail)).rejects.toBeInstanceOf(ApiRequestError)

    for (const queryKey of [
      status.queryKey,
      syncRuns.queryKey,
      backlog.queryKey,
      auditTrail.queryKey,
    ]) {
      expect(queryClient.getQueryState(queryKey)?.status).toBe('error')
      expect(queryClient.getQueryData(queryKey)).toBeUndefined()
    }
  })

  it('serves the deterministic demo fixtures without any API call', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    await expect(
      queryClient.query(powensSyncRunsQueryOptionsWithMode({ mode: 'demo' }))
    ).resolves.toEqual(getDemoPowensSyncRuns())
    await expect(
      queryClient.query(powensAuditTrailQueryOptionsWithMode({ mode: 'demo' }))
    ).resolves.toEqual(getDemoPowensAuditTrail())
    expect(apiFetchMock).not.toHaveBeenCalled()
  })
})

describe('powens API', () => {
  beforeEach(() => {
    apiFetchMock.mockReset()
  })

  it('skips the Powens status API call entirely in demo mode', () => {
    const queryOptions = powensStatusQueryOptionsWithMode({
      mode: 'demo',
    })
    const queryFn = queryOptions.queryFn as () => ReturnType<typeof getDemoPowensStatus>

    expect(queryFn()).toEqual(getDemoPowensStatus())
    expect(apiFetchMock).not.toHaveBeenCalled()
  })

  it('propagates a caller-provided x-request-id when opening reconnect flow', async () => {
    apiFetchMock.mockResolvedValue({ url: 'https://powens.example.test/connect' })

    await fetchPowensConnectUrl({ requestId: 'powens-reconnect-test' })

    expect(apiFetchMock).toHaveBeenCalledWith('/integrations/powens/connect-url', {
      headers: {
        'x-request-id': 'powens-reconnect-test',
      },
    })
  })

  it('sends a full resync payload when requested for one connection', async () => {
    apiFetchMock.mockResolvedValue({ ok: true })

    await postPowensSync({
      connectionId: 'conn-1',
      fullResync: true,
    })

    expect(apiFetchMock).toHaveBeenCalledWith('/integrations/powens/sync', {
      method: 'POST',
      body: JSON.stringify({
        connectionId: 'conn-1',
        fullResync: true,
      }),
    })
  })

  it('omits connectionId and keeps only fullResync when no connection is provided', async () => {
    apiFetchMock.mockResolvedValue({ ok: true })

    await postPowensSync({
      fullResync: true,
    })

    expect(apiFetchMock).toHaveBeenCalledWith('/integrations/powens/sync', {
      method: 'POST',
      body: JSON.stringify({
        fullResync: true,
      }),
    })
  })

  it('calls the connection disconnect endpoint with DELETE', async () => {
    apiFetchMock.mockResolvedValue({
      ok: true,
      requestId: 'req-disconnect',
      connectionId: 'conn-1',
      disconnected: true,
    })

    await deletePowensConnection('conn-1')

    expect(apiFetchMock).toHaveBeenCalledWith('/integrations/powens/connections/conn-1', {
      method: 'DELETE',
    })
  })
})
