// @vitest-environment jsdom

import type {
  InvestmentsDecisionView,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import type { ComponentProps, ComponentType, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({
    options,
    useSearch: () => ({}),
    useNavigate: () => () => Promise.resolve(),
  }),
  Link: ({
    children,
    to,
    search: _search,
    ...props
  }: ComponentProps<'a'> & { to?: string; search?: unknown; children?: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

import { Route } from './finance/index'

afterEach(cleanup)

const recommendation = (
  id: string,
  action: RecommendationViewDto['action'],
  status: RecommendationViewDto['status'] = 'open'
) => ({ id, action, status, summary: id }) as unknown as RecommendationViewDto

// The current decision: two open actions (CONTRIBUTE, SELL), one HOLD and one answered action.
const decisionView = (
  mode: 'demo' | 'admin',
  status: InvestmentsDecisionView['status'] = 'ready'
) =>
  ({
    mode,
    status,
    accounts: [
      {
        accountId: 'pea',
        recommendations: [
          recommendation('ep-10:CONTRIBUTE:pea', 'CONTRIBUTE'),
          recommendation('ep-10:HOLD:pea', 'HOLD'),
        ],
      },
    ],
    general: [
      recommendation('ep-10:SELL:cto', 'SELL'),
      recommendation('ep-10:BUY:cto', 'BUY', 'executed'),
    ],
  }) as unknown as InvestmentsDecisionView

const failure = (path: string) =>
  new ApiRequestError({ message: 'Database query failed', status: 500, url: path, path })

const respondWith =
  ({
    mode,
    decision = () => Promise.resolve(decisionView(mode)),
  }: {
    mode: 'demo' | 'admin'
    decision?: () => Promise<unknown>
  }) =>
  (path: string) => {
    if (path === '/auth/me') {
      return Promise.resolve({
        mode,
        user: mode === 'admin' ? { email: 'owner@example.test', displayName: 'Owner' } : null,
      })
    }
    if (path === '/dashboard/intelligence/investments') return decision()
    if (path.startsWith('/dashboard/trading-lab/attention')) {
      return Promise.resolve({ ok: true, items: [], openCount: 0 })
    }
    if (mode === 'admin') {
      if (path.startsWith('/dashboard/summary')) return Promise.reject(failure(path))
      if (path === '/dashboard/goals') return Promise.resolve({ items: [] })
      if (path === '/integrations/powens/status') {
        return Promise.resolve({
          connections: [],
          safeModeActive: false,
          syncStatusPersistenceEnabled: true,
          lastCallback: null,
        })
      }
    }
    return Promise.reject(new Error(`Unexpected API call: ${path}`))
  }

const renderCockpit = async () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 } },
  })
  await (
    Route.options.loader as unknown as (match: {
      context: { queryClient: QueryClient }
      deps: { range: '30d' }
    }) => Promise<unknown>
  )({ context: { queryClient }, deps: { range: '30d' } })
  const Page = Route.options.component as ComponentType
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>
  )
}

const requestedPaths = () => apiFetchMock.mock.calls.map(([path]) => String(path))

beforeEach(() => {
  apiFetchMock.mockReset()
})

describe('cockpit open actions', () => {
  it('counts the open actions of the current decision in admin and links to it', async () => {
    apiFetchMock.mockImplementation(respondWith({ mode: 'admin' }))
    await renderCockpit()

    expect(await screen.findByText('2 actions à traiter')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Voir la décision' }).getAttribute('href')).toBe(
      '/investissements'
    )
    expect(requestedPaths()).toContain('/dashboard/intelligence/investments')
    expect(requestedPaths().some(path => path.startsWith('/dashboard/advisor'))).toBe(false)
  })

  it('reads the same count from the API demo decision in demo', async () => {
    apiFetchMock.mockImplementation(respondWith({ mode: 'demo' }))
    await renderCockpit()

    expect(await screen.findByText('2 actions à traiter')).toBeTruthy()
    expect(requestedPaths()).toContain('/dashboard/intelligence/investments')
    expect(requestedPaths().some(path => path.startsWith('/dashboard/advisor'))).toBe(false)
  })

  it('shows nothing to act on before the first decision', async () => {
    apiFetchMock.mockImplementation(
      respondWith({
        mode: 'admin',
        decision: () => Promise.resolve(decisionView('admin', 'no_episode')),
      })
    )
    await renderCockpit()

    await screen.findAllByText('Données indisponibles')
    expect(screen.queryByText(/à traiter/)).toBeNull()
    expect(screen.queryByRole('link', { name: 'Voir la décision' })).toBeNull()
  })

  it('flags an incomplete check when the decision is unavailable, never a zero count', async () => {
    apiFetchMock.mockImplementation(
      respondWith({
        mode: 'admin',
        decision: () => Promise.reject(failure('/dashboard/intelligence/investments')),
      })
    )
    await renderCockpit()

    expect(await screen.findByText('Vérification incomplète')).toBeTruthy()
    expect(screen.queryByText(/à traiter/)).toBeNull()
  })
})
