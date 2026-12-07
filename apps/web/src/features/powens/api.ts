import { apiFetch } from '@/lib/api'
import { createPowensRequestId } from './reconnect-banner'
import type {
  PowensAuditTrailResponse,
  PowensStatusResponse,
  PowensSyncBacklogResponse,
  PowensSyncRunsResponse,
  PowensDiagnosticsResponse,
  PowensDisconnectResponse,
} from './types'

// Admin path only: demo fixtures come from the query factories' demo branch. A failed read
// propagates as the normalized `ApiRequestError`: never demo connections, a zero backlog or a
// synthesized diagnostic that would present the outage as provider state.

export const fetchPowensStatus = () =>
  apiFetch<PowensStatusResponse>('/integrations/powens/status', {
    headers: {
      'x-request-id': createPowensRequestId('status'),
    },
  })

export const fetchPowensConnectUrl = ({ requestId }: { requestId?: string } = {}) => {
  const resolvedRequestId = requestId ?? createPowensRequestId('reconnect')

  return apiFetch<{ url: string }>('/integrations/powens/connect-url', {
    headers: {
      'x-request-id': resolvedRequestId,
    },
  })
}

export const postPowensCallback = (payload: {
  connectionId: string
  code: string
  state?: string
}) => {
  return apiFetch<{ ok: boolean }>('/integrations/powens/callback', {
    method: 'POST',
    body: JSON.stringify({
      connection_id: payload.connectionId,
      code: payload.code,
      ...(payload.state ? { state: payload.state } : {}),
    }),
  })
}

export const postPowensSync = (payload?: { connectionId?: string; fullResync?: boolean }) => {
  const init: RequestInit = {
    method: 'POST',
  }

  if (payload?.connectionId || payload?.fullResync === true) {
    init.body = JSON.stringify({
      ...(payload?.connectionId ? { connectionId: payload.connectionId } : {}),
      ...(payload?.fullResync === true ? { fullResync: true } : {}),
    })
  }

  return apiFetch<{ ok: boolean }>('/integrations/powens/sync', {
    ...init,
  })
}

export const deletePowensConnection = (connectionId: string) => {
  return apiFetch<PowensDisconnectResponse>(
    `/integrations/powens/connections/${encodeURIComponent(connectionId)}`,
    {
      method: 'DELETE',
    }
  )
}

export const fetchPowensSyncRuns = () =>
  apiFetch<PowensSyncRunsResponse>('/integrations/powens/sync-runs')

export const fetchPowensSyncBacklog = () =>
  apiFetch<PowensSyncBacklogResponse>('/integrations/powens/backlog')

export const fetchPowensAuditTrail = () =>
  apiFetch<PowensAuditTrailResponse>('/integrations/powens/audit-trail?limit=20')

export const fetchPowensDiagnostics = () =>
  apiFetch<PowensDiagnosticsResponse>('/integrations/powens/diagnostics')
