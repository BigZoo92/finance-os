// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import type { ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

// Loaders and page components run directly, without a router: a file route only needs to
// expose its options and the search/navigation hooks the pages read.
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({
    options,
    useSearch: () => ({}),
    useNavigate: () => () => Promise.resolve(),
  }),
}))

import { dashboardQueryKeys } from '@/features/dashboard-query-options'
import { financialGoalsQueryKeys } from '@/features/goals/query-options'
import { Route as DepensesRoute } from './depenses'
import { Route as CockpitRoute } from './finance/index'
import { Route as PatrimoineRoute } from './patrimoine'

afterEach(cleanup)

const failure = (path: string) =>
  new ApiRequestError({
    message: 'Database query failed',
    status: 500,
    code: 'DATABASE_ERROR',
    url: `http://api.test${path}`,
    path,
  })

// Admin session whose summary and transactions reads fail while every other panel answers.
const respond = (path: string) => {
  if (path === '/auth/me') {
    return Promise.resolve({
      mode: 'admin',
      user: { email: 'owner@example.test', displayName: 'Owner' },
    })
  }
  if (path.startsWith('/dashboard/summary') || path.startsWith('/dashboard/transactions')) {
    return Promise.reject(failure(path))
  }
  if (path === '/dashboard/goals') return Promise.resolve({ items: [] })
  if (path === '/dashboard/manual-assets') return Promise.resolve({ items: [] })
  if (path === '/integrations/powens/status') {
    return Promise.resolve({
      connections: [],
      safeModeActive: false,
      syncStatusPersistenceEnabled: true,
      lastCallback: null,
    })
  }
  if (path.startsWith('/dashboard/trading-lab/attention')) {
    return Promise.resolve({ ok: true, items: [], openCount: 0 })
  }
  // The cockpit counts open actions from the current decision (no legacy recommendation list).
  if (path === '/dashboard/intelligence/investments') {
    return Promise.resolve({ mode: 'admin', status: 'no_episode', accounts: [], general: [] })
  }
  return Promise.reject(new Error(`Unexpected API call: ${path}`))
}

type LoaderMatch = { context: { queryClient: QueryClient }; deps: { range: '30d' } }

const runLoader = (loader: unknown, queryClient: QueryClient) => {
  if (typeof loader !== 'function') throw new Error('The route has no loader function')
  return (loader as (match: LoaderMatch) => Promise<unknown>)({
    context: { queryClient },
    deps: { range: '30d' },
  })
}

const renderPage = (component: unknown, queryClient: QueryClient) => {
  if (typeof component !== 'function') throw new Error('The route has no page component')
  const Page = component as ComponentType
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>
  )
}

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

// The demo portfolio (Fortuneo accounts, 67 070 € in total) never stands in for the owner's.
const expectNoDemoPortfolio = () => {
  expect(screen.queryByText(/Fortuneo/)).toBeNull()
  expect(document.body.textContent).not.toMatch(/67[\s  ]?070/)
}

describe('fail-soft pages in admin mode', () => {
  beforeEach(() => {
    apiFetchMock.mockReset()
    apiFetchMock.mockImplementation(respond)
  })

  it('resolves the cockpit loader when the summary panel fails, without caching demo data', async () => {
    const queryClient = createQueryClient()

    await expect(runLoader(CockpitRoute.options.loader, queryClient)).resolves.toBeUndefined()

    const summaryKey = dashboardQueryKeys.summary('30d')
    expect(queryClient.getQueryState(summaryKey)?.status).toBe('error')
    expect(queryClient.getQueryData(summaryKey)).toBeUndefined()
    expect(queryClient.getQueryData(financialGoalsQueryKeys.list())).toEqual({ items: [] })
  })

  it('renders the cockpit unavailable state with a retry and keeps the other panels', async () => {
    const queryClient = createQueryClient()
    await runLoader(CockpitRoute.options.loader, queryClient)

    renderPage(CockpitRoute.options.component, queryClient)

    expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(screen.getAllByText('Données indisponibles').length).toBeGreaterThan(0)
    expect(screen.queryByText('Aucune dépense')).toBeNull()
    expect(screen.getByText('Aucun objectif actif')).toBeTruthy()
    expectNoDemoPortfolio()
  })

  it('renders Dépenses totals, structure and transactions as unavailable, not empty', async () => {
    const queryClient = createQueryClient()
    await expect(runLoader(DepensesRoute.options.loader, queryClient)).resolves.toBeUndefined()

    renderPage(DepensesRoute.options.component, queryClient)

    expect(await screen.findByText('Transactions indisponibles')).toBeTruthy()
    expect(await screen.findByText('Totaux indisponibles')).toBeTruthy()
    expect(screen.getByText('Structure indisponible')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Réessayer' })).toHaveLength(2)
    expect(screen.queryByText('Aucune transaction pour cette période')).toBeNull()
    expect(screen.queryByText('Aucune dépense sur la période')).toBeNull()
    expect(screen.queryByText(/chargée/)).toBeNull()
    expectNoDemoPortfolio()
  })

  it('renders Patrimoine sections as unavailable instead of zero counts or empty lists', async () => {
    const queryClient = createQueryClient()
    await expect(runLoader(PatrimoineRoute.options.loader, queryClient)).resolves.toBeUndefined()

    renderPage(PatrimoineRoute.options.component, queryClient)

    expect(await screen.findByText('Valeur nette indisponible')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(screen.queryByText('Aucune connexion')).toBeNull()
    expect(screen.queryByText('Aucun actif')).toBeNull()
    expect(screen.queryByText(/^0 actif/)).toBeNull()
    expectNoDemoPortfolio()
  })
})
