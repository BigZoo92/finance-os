import { apiFetch } from '@/lib/api'
import type {
  ExternalInvestmentCashFlow,
  ExternalInvestmentListResponse,
  ExternalInvestmentPosition,
  ExternalInvestmentProvider,
  ExternalInvestmentStatusResponse,
  ExternalInvestmentSummaryResponse,
  ExternalInvestmentSyncRunsResponse,
  ExternalInvestmentTrade,
} from './types'

// Admin path only: demo fixtures come from the query factories' demo branch. A failed read
// propagates as the normalized `ApiRequestError`, never as the demo portfolio.

export const fetchExternalInvestmentSummary = () =>
  apiFetch<ExternalInvestmentSummaryResponse>('/dashboard/external-investments/summary')

export const fetchExternalInvestmentPositions = () =>
  apiFetch<ExternalInvestmentListResponse<ExternalInvestmentPosition>>(
    '/dashboard/external-investments/positions'
  )

export const fetchExternalInvestmentTrades = (limit = 50) =>
  apiFetch<ExternalInvestmentListResponse<ExternalInvestmentTrade>>(
    `/dashboard/external-investments/trades?limit=${limit}`
  )

export const fetchExternalInvestmentCashFlows = (limit = 50) =>
  apiFetch<ExternalInvestmentListResponse<ExternalInvestmentCashFlow>>(
    `/dashboard/external-investments/cash-flows?limit=${limit}`
  )

export const fetchExternalInvestmentStatus = () =>
  apiFetch<ExternalInvestmentStatusResponse>('/integrations/external-investments/status')

export const fetchExternalInvestmentSyncRuns = () =>
  apiFetch<ExternalInvestmentSyncRunsResponse>('/integrations/external-investments/sync-runs')

export const postExternalInvestmentSync = (provider?: ExternalInvestmentProvider) => {
  const path = provider
    ? `/integrations/external-investments/${provider}/sync`
    : '/integrations/external-investments/sync'
  return apiFetch<{ ok: boolean; requestId: string; enqueued: ExternalInvestmentProvider[] }>(
    path,
    {
      method: 'POST',
      body: JSON.stringify({ trigger: 'manual' }),
    }
  )
}
