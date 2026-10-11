import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

import {
  dashboardAdvisorChatQueryOptionsWithMode,
  dashboardAdvisorJournalQueryOptionsWithMode,
  dashboardNewsQueryOptionsWithMode,
  dashboardQueryKeys,
  dashboardSummaryQueryOptionsWithMode,
  dashboardTransactionsInfiniteQueryOptionsWithMode,
  LEARNING_LOOP_INVALIDATION_KEYS,
  removeDashboardQueriesForAuthTransition,
} from './dashboard-query-options'
import {
  getDemoDashboardNews,
  getDemoDashboardSummary,
  getDemoDashboardTransactions,
} from './demo-data'

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

const apiFailure = (path: string) =>
  new ApiRequestError({
    message: 'Database query failed',
    status: 500,
    code: 'DATABASE_ERROR',
    url: `http://api.test${path}`,
    path,
  })

describe('dashboard query factories at the demo/admin boundary', () => {
  beforeEach(() => {
    apiFetchMock.mockReset()
  })

  it('errors the admin summary and news queries instead of caching demo data', async () => {
    apiFetchMock.mockImplementation((path: string) => Promise.reject(apiFailure(path)))
    const queryClient = createQueryClient()
    const summary = dashboardSummaryQueryOptionsWithMode({ range: '30d', mode: 'admin' })
    const news = dashboardNewsQueryOptionsWithMode({ mode: 'admin' })

    await expect(queryClient.query(summary)).rejects.toBeInstanceOf(ApiRequestError)
    await expect(queryClient.query(news)).rejects.toBeInstanceOf(ApiRequestError)

    for (const queryKey of [summary.queryKey, news.queryKey]) {
      expect(queryClient.getQueryState(queryKey)?.status).toBe('error')
      expect(queryClient.getQueryData(queryKey)).toBeUndefined()
    }
  })

  it('errors the admin transactions query instead of paging demo transactions', async () => {
    apiFetchMock.mockImplementation((path: string) => Promise.reject(apiFailure(path)))
    const queryClient = createQueryClient()
    const transactions = dashboardTransactionsInfiniteQueryOptionsWithMode({
      range: '30d',
      limit: 30,
      mode: 'admin',
    })

    await expect(queryClient.infiniteQuery(transactions)).rejects.toBeInstanceOf(ApiRequestError)
    expect(queryClient.getQueryState(transactions.queryKey)?.status).toBe('error')
    expect(queryClient.getQueryData(transactions.queryKey)).toBeUndefined()
  })

  it('serves the deterministic demo fixtures without any API call', async () => {
    const queryClient = createQueryClient()

    await expect(
      queryClient.query(dashboardSummaryQueryOptionsWithMode({ range: '30d', mode: 'demo' }))
    ).resolves.toEqual(getDemoDashboardSummary('30d'))
    await expect(
      queryClient.query(dashboardNewsQueryOptionsWithMode({ mode: 'demo' }))
    ).resolves.toEqual(getDemoDashboardNews())
    const transactions = await queryClient.infiniteQuery(
      dashboardTransactionsInfiniteQueryOptionsWithMode({ range: '30d', limit: 30, mode: 'demo' })
    )

    expect(transactions.pages).toEqual([getDemoDashboardTransactions({ range: '30d', limit: 30 })])
    expect(apiFetchMock).not.toHaveBeenCalled()
  })
})

describe('dashboard Advisor Chat query keys', () => {
  it('isolates Demo and Admin conversations in separate cache entries', () => {
    const demoKey = dashboardAdvisorChatQueryOptionsWithMode({
      mode: 'demo',
      threadKey: 'default',
    }).queryKey
    const adminKey = dashboardAdvisorChatQueryOptionsWithMode({
      mode: 'admin',
      threadKey: 'default',
    }).queryKey

    expect(demoKey).not.toEqual(adminKey)
    expect(demoKey).toEqual([...dashboardQueryKeys.advisorChat('default'), 'demo'])
    expect(adminKey).toEqual([...dashboardQueryKeys.advisorChat('default'), 'admin'])
  })
})

describe('dashboard Advisor journal cache boundaries', () => {
  it('isolates Demo and Admin journals in separate cache entries', () => {
    const demoKey = dashboardAdvisorJournalQueryOptionsWithMode({
      mode: 'demo',
      limit: 4,
    }).queryKey
    const adminKey = dashboardAdvisorJournalQueryOptionsWithMode({
      mode: 'admin',
      limit: 4,
    }).queryKey

    expect(demoKey).not.toEqual(adminKey)
    expect(demoKey).toEqual([
      ...dashboardQueryKeys.advisorJournalScope('demo'),
      4,
      null,
      null,
      null,
    ])
    expect(adminKey).toEqual([
      ...dashboardQueryKeys.advisorJournalScope('admin'),
      4,
      null,
      null,
      null,
    ])
  })

  it('scopes journal invalidation to the active auth mode', () => {
    expect(LEARNING_LOOP_INVALIDATION_KEYS.afterDecisionJournal('admin')[0]).toEqual(
      dashboardQueryKeys.advisorJournalScope('admin')
    )
    expect(LEARNING_LOOP_INVALIDATION_KEYS.afterDecisionJournal('demo')[0]).toEqual(
      dashboardQueryKeys.advisorJournalScope('demo')
    )
  })

  it('removes the full dashboard namespace during an auth transition', () => {
    const queryClient = new QueryClient()
    const adminJournalKey = dashboardQueryKeys.advisorJournal({ limit: 4 }, 'admin')
    const demoJournalKey = dashboardQueryKeys.advisorJournal({ limit: 4 }, 'demo')
    const unrelatedKey = ['knowledge', 'stats', 'admin'] as const

    queryClient.setQueryData(adminJournalKey, { items: [{ freeNote: 'admin-only' }] })
    queryClient.setQueryData(demoJournalKey, { items: [] })
    queryClient.setQueryData(unrelatedKey, { nodeCount: 1 })

    removeDashboardQueriesForAuthTransition(queryClient)

    expect(queryClient.getQueryData(adminJournalKey)).toBeUndefined()
    expect(queryClient.getQueryData(demoJournalKey)).toBeUndefined()
    expect(queryClient.getQueryData(unrelatedKey)).toEqual({ nodeCount: 1 })
  })
})
