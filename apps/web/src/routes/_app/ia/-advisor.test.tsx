// @vitest-environment jsdom

import type {
  InvestmentsDecisionView,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps, ComponentType, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

// The page runs without a router: the file route exposes its options, a link its destination.
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({ options }),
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

import { getDemoDashboardInvestmentPlanLatest } from '@/features/investment-strategy-demo-data'
import { Route } from './index'

afterEach(cleanup)

const recommendation = (
  overrides: Pick<RecommendationViewDto, 'id' | 'action' | 'summary'> &
    Partial<RecommendationViewDto>
): RecommendationViewDto => ({
  book: 'core',
  priority: 50,
  accountId: 'pea',
  wrapper: 'PEA',
  instrument: null,
  amountEur: null,
  sizing: null,
  timing: { mode: 'now', notAfter: null, condition: null },
  priceGuard: null,
  executionMode: 'human',
  why: [],
  attribution: [],
  expectedImpact: { deltaCeNetEur: 0, deltaCeSeEur: 0, taxEur: 0, feesEur: 0 },
  confidence: { kind: 'not_applicable' },
  risks: [],
  invalidation: [],
  alternativesRejected: [],
  abstentionCode: null,
  reviewAt: '2026-10-31',
  flash: null,
  status: 'open',
  lastResponseAt: null,
  ...overrides,
})

const HEADLINE = 'Verser 500 € sur le PEA (ETF Monde). (1 autre action ce mois-ci.)'

// Only the fields the page reads: verdict, headline and the recommendations.
const decisionView = (mode: 'demo' | 'admin') =>
  ({
    mode,
    status: 'ready',
    episode: {
      id: 'ep-10',
      hash: 'a'.repeat(64),
      kind: 'cycle',
      decidedAt: '2026-10-01T06:00:00.000Z',
      asOf: '2026-10-01',
      knowledgeWatermark: '2026-10-01T06:00:00.000Z',
    },
    headline: { verdict: 'ACT', text: HEADLINE },
    accounts: [
      {
        accountId: 'pea',
        wrapper: 'PEA',
        displayName: 'PEA',
        venueName: null,
        venueStatus: null,
        executionMode: 'human',
        valueEur: null,
        recommendations: [
          recommendation({
            id: 'ep-10:CONTRIBUTE:pea',
            action: 'CONTRIBUTE',
            summary: 'Verser 500 € sur le PEA (ETF Monde).',
          }),
          recommendation({ id: 'ep-10:HOLD:pea', action: 'HOLD', summary: 'Conserver le PEA.' }),
        ],
      },
    ],
    general: [
      recommendation({
        id: 'ep-10:REVIEW:general',
        action: 'REVIEW',
        accountId: null,
        wrapper: null,
        summary: 'Vérifier le prix de l’action B.',
      }),
    ],
  }) as unknown as InvestmentsDecisionView

// The stored legacy plan as the API serves it: history, marked superseded (default).
const supersededPlan = () => ({
  ...getDemoDashboardInvestmentPlanLatest(),
  mode: 'admin' as const,
  source: 'db' as const,
})

// API rollback switch on: the same plan without the marker.
const livePlan = () => {
  const { superseded: _superseded, supersededBy: _supersededBy, ...plan } = supersededPlan()
  return plan
}

const PLAN_GENERATE = '/dashboard/advisor/investment-plan/generate'

const respondWith =
  ({
    mode,
    decision = () => Promise.resolve(decisionView(mode)),
    plan = () => Promise.resolve(supersededPlan()),
    generate = () => Promise.reject(new Error('generate must not be called')),
  }: {
    mode: 'demo' | 'admin'
    decision?: () => Promise<unknown>
    plan?: () => Promise<unknown>
    generate?: () => Promise<unknown>
  }) =>
  (path: string) => {
    if (path === '/auth/me') {
      return Promise.resolve({
        mode,
        user: mode === 'admin' ? { email: 'owner@example.test', displayName: 'Owner' } : null,
      })
    }
    if (path === '/dashboard/intelligence/investments') return decision()
    if (mode === 'admin') {
      if (path === '/dashboard/advisor/investment-plan/latest') return plan()
      if (path === '/dashboard/advisor/investment-strategy') {
        return Promise.resolve({ ...supersededPlan(), strategy: null, buckets: [] })
      }
      if (path.startsWith('/dashboard/advisor/journal')) {
        return Promise.resolve({
          items: [
            {
              id: 3,
              decision: 'accepted',
              freeNote: 'Versement fait en septembre',
              decidedAt: '2026-09-02T08:00:00.000Z',
            },
          ],
        })
      }
      if (path === PLAN_GENERATE) return generate()
    }
    return Promise.reject(new Error(`Unexpected API call: ${path}`))
  }

const createQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })

const renderPage = async (queryClient: QueryClient) => {
  await (
    Route.options.loader as unknown as (match: {
      context: { queryClient: QueryClient }
    }) => Promise<unknown>
  )({ context: { queryClient } })
  const Page = Route.options.component as ComponentType
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>
  )
}

const requestedPaths = () => apiFetchMock.mock.calls.map(([path]) => String(path))
const posts = () =>
  apiFetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')

const currentDecision = () => screen.getByRole('region', { name: 'Recommandations en cours' })

beforeEach(() => {
  apiFetchMock.mockReset()
})

describe('Advisor page in admin mode', () => {
  it('leads with the current decision read from the decision system', async () => {
    apiFetchMock.mockImplementation(respondWith({ mode: 'admin' }))
    await renderPage(createQueryClient())

    expect(await screen.findByText(HEADLINE)).toBeTruthy()
    const decision = currentDecision()
    expect(within(decision).getByText('Agir')).toBeTruthy()
    // CONTRIBUTE and REVIEW are open actions, HOLD asks nothing.
    expect(within(decision).getByText('2 actions à traiter')).toBeTruthy()
    expect(
      within(decision).getByRole('link', { name: 'Ouvrir la décision' }).getAttribute('href')
    ).toBe('/investissements')
    expect(requestedPaths()).toContain('/dashboard/intelligence/investments')
    expect(
      requestedPaths().some(path => path.startsWith('/dashboard/advisor/recommendations'))
    ).toBe(false)
  })

  it('keeps the superseded plan and journal as read-only history, without legacy controls', async () => {
    apiFetchMock.mockImplementation(respondWith({ mode: 'admin' }))
    await renderPage(createQueryClient())

    const history = await screen.findByRole('region', {
      name: 'Historique (remplacé par le système de décision)',
    })
    expect(await within(history).findByText('Bitcoin')).toBeTruthy()
    expect(within(history).getByText('Plan d’investissement')).toBeTruthy()
    expect(await within(history).findByText('Versement fait en septembre')).toBeTruthy()
    // Answers go to the decision page, where they are recorded.
    expect(
      within(history)
        .getByRole('link', { name: 'Répondre dans Investissements' })
        .getAttribute('href')
    ).toBe('/investissements')
    // Nothing presents the legacy plan as current, and nothing can regenerate or edit it.
    expect(screen.queryByText(/Plan d’investissement actuel/)).toBeNull()
    expect(screen.queryByText(/à orienter/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Actualiser/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Calculer/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Profil' })).toBeNull()
    expect(requestedPaths()).not.toContain('/dashboard/advisor/investment-strategy')
    expect(posts()).toEqual([])
  })

  it('says the decision is unavailable instead of falling back to the legacy plan', async () => {
    const failure = new ApiRequestError({
      message: 'Database query failed',
      status: 500,
      url: '/dashboard/intelligence/investments',
      path: '/dashboard/intelligence/investments',
    })
    apiFetchMock.mockImplementation(
      respondWith({ mode: 'admin', decision: () => Promise.reject(failure) })
    )
    await renderPage(createQueryClient())

    const decision = currentDecision()
    expect(await within(decision).findByText('Décision indisponible')).toBeTruthy()
    expect(within(decision).getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(within(decision).getByRole('link', { name: 'Ouvrir la décision' })).toBeTruthy()
    expect(within(decision).queryByText('Bitcoin')).toBeNull()
  })

  it('handles a 410 superseded answer to a plan refresh with a pointer, not an error', async () => {
    let planReads = 0
    let superseded = false
    apiFetchMock.mockImplementation(
      respondWith({
        mode: 'admin',
        // Rollback switch on at first read, retired by the time the owner refreshes.
        plan: () => {
          planReads += 1
          return Promise.resolve(superseded ? supersededPlan() : livePlan())
        },
        generate: () => {
          superseded = true
          return Promise.reject(
            new ApiRequestError({
              message: 'The legacy investment action plan is superseded by the decision system.',
              status: 410,
              code: 'SUPERSEDED_BY_DECISION_SYSTEM',
              url: PLAN_GENERATE,
              path: PLAN_GENERATE,
            })
          )
        },
      })
    )
    await renderPage(createQueryClient())

    expect(
      await screen.findByRole('region', { name: 'Ancien canal de recommandations' })
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Profil' })).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Actualiser l’ancien plan' }))

    const notice = await screen.findByRole('status')
    expect(within(notice).getByText('Plan remplacé par le système de décision')).toBeTruthy()
    expect(
      within(notice).getByRole('link', { name: 'Ouvrir la décision' }).getAttribute('href')
    ).toBe('/investissements')
    expect(posts().map(([path]) => path)).toEqual([PLAN_GENERATE])
    // The plan is read again and turns into history: the legacy controls disappear.
    await waitFor(() => expect(planReads).toBe(2))
    expect(
      await screen.findByRole('region', {
        name: 'Historique (remplacé par le système de décision)',
      })
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Actualiser l’ancien plan' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Profil' })).toBeNull()
    expect(screen.queryByText('Actualisation impossible')).toBeNull()
  })
})

describe('Advisor page in demo mode', () => {
  it('reads the API demo decision and shows the demo plan only as history', async () => {
    apiFetchMock.mockImplementation(respondWith({ mode: 'demo' }))
    await renderPage(createQueryClient())

    expect(await screen.findByText(HEADLINE)).toBeTruthy()
    expect(within(currentDecision()).getByText('2 actions à traiter')).toBeTruthy()
    expect(screen.getByText('Démo déterministe')).toBeTruthy()
    const history = screen.getByRole('region', {
      name: 'Historique (remplacé par le système de décision)',
    })
    expect(await within(history).findByText('Bitcoin')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Actualiser/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Profil' })).toBeNull()
    // Demo: the decision comes from the API, the legacy history from local fixtures, no write.
    expect(requestedPaths().filter(path => path !== '/auth/me')).toEqual([
      '/dashboard/intelligence/investments',
    ])
    expect(posts()).toEqual([])
  })

  it('refuses an admin-looking decision in demo instead of showing it', async () => {
    apiFetchMock.mockImplementation(
      respondWith({ mode: 'demo', decision: () => Promise.resolve(decisionView('admin')) })
    )
    await renderPage(createQueryClient())

    expect(await within(currentDecision()).findByText('Décision indisponible')).toBeTruthy()
    expect(screen.queryByText(HEADLINE)).toBeNull()
  })
})
