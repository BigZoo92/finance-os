import { queryOptions } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import type { AuthMode } from '../auth-types'
import type { ReliabilityResponse } from './types'

export const reliabilityQueryKeys = {
  all: ['ops-reliability'] as const,
  status: (mode?: AuthMode) => [...reliabilityQueryKeys.all, ...(mode ? [mode] : [])] as const,
}

// Demo mode also calls the API: its demo branch serves the deterministic fixture without any store read.
export const fetchReliability = () => apiFetch<ReliabilityResponse>('/ops/reliability')

export const requestProviderRetry = (provider: string) =>
  apiFetch<{ ok: boolean }>(`/ops/reliability/providers/${encodeURIComponent(provider)}/retry`, {
    method: 'POST',
  })

export const setKillSwitch = (body: { scope: string; stopped: boolean; reason?: string }) =>
  apiFetch<{ ok: boolean }>('/ops/reliability/kill-switch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

export const reliabilityQueryOptionsWithMode = ({ mode }: { mode?: AuthMode | undefined }) =>
  queryOptions({
    queryKey: reliabilityQueryKeys.status(mode),
    queryFn: fetchReliability,
    enabled: mode !== undefined,
    staleTime: mode === 'demo' ? Number.POSITIVE_INFINITY : 30_000,
  })
