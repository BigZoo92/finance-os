import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { fetchStrategyMock, fetchPlanLatestMock } = vi.hoisted(() => ({
  fetchStrategyMock: vi.fn(),
  fetchPlanLatestMock: vi.fn(),
}))

vi.mock('./dashboard-api', async importOriginal => ({
  ...(await importOriginal<typeof import('./dashboard-api')>()),
  fetchDashboardInvestmentStrategy: fetchStrategyMock,
  fetchDashboardInvestmentPlanLatest: fetchPlanLatestMock,
}))

import {
  dashboardInvestmentPlanLatestQueryOptionsWithMode,
  dashboardInvestmentStrategyQueryOptionsWithMode,
} from './dashboard-query-options'

describe('investment strategy query options', () => {
  beforeEach(() => {
    fetchStrategyMock.mockReset()
    fetchPlanLatestMock.mockReset()
  })

  it('serves the deterministic demo strategy without any API call', async () => {
    const data = await new QueryClient().fetchQuery(
      dashboardInvestmentStrategyQueryOptionsWithMode({ mode: 'demo' })
    )

    expect(fetchStrategyMock).not.toHaveBeenCalled()
    expect(data.mode).toBe('demo')
    expect(data.source).toBe('demo_fixture')
  })

  it('serves the deterministic demo plan without any API call', async () => {
    const data = await new QueryClient().fetchQuery(
      dashboardInvestmentPlanLatestQueryOptionsWithMode({ mode: 'demo' })
    )

    expect(fetchPlanLatestMock).not.toHaveBeenCalled()
    expect(data.mode).toBe('demo')
    expect(data.source).toBe('demo_fixture')
  })

  it('returns an independent copy of the demo data on every call', async () => {
    const first = await new QueryClient().fetchQuery(
      dashboardInvestmentStrategyQueryOptionsWithMode({ mode: 'demo' })
    )
    const second = await new QueryClient().fetchQuery(
      dashboardInvestmentStrategyQueryOptionsWithMode({ mode: 'demo' })
    )

    expect(second).toEqual(first)
    expect(second).not.toBe(first)
  })

  it('reads the admin strategy and plan from the API', async () => {
    fetchStrategyMock.mockResolvedValue({ mode: 'admin', source: 'db' })
    fetchPlanLatestMock.mockResolvedValue({ mode: 'admin', source: 'db' })

    await new QueryClient().fetchQuery(
      dashboardInvestmentStrategyQueryOptionsWithMode({ mode: 'admin' })
    )
    await new QueryClient().fetchQuery(
      dashboardInvestmentPlanLatestQueryOptionsWithMode({ mode: 'admin' })
    )

    expect(fetchStrategyMock).toHaveBeenCalledTimes(1)
    expect(fetchPlanLatestMock).toHaveBeenCalledTimes(1)
  })
})
