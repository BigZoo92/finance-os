// @vitest-environment jsdom

import type { PerformanceViewDto } from '@finance-os/api-contract/intelligence'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import type { ComponentProps, ComponentType, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

// The page runs without a router: the file route exposes its options, links render anchors.
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({ options }),
  Link: ({
    children,
    to,
    search,
    ...props
  }: ComponentProps<'a'> & {
    to?: string
    search?: Record<string, string>
    children?: ReactNode
  }) => {
    const query = search ? new URLSearchParams(search).toString() : ''
    return (
      <a href={query ? `${to}?${query}` : to} {...props}>
        {children}
      </a>
    )
  },
}))

import { Route } from './performance'

afterEach(cleanup)
beforeEach(() => {
  apiFetchMock.mockReset()
})

const PATH = '/dashboard/intelligence/performance'

const performanceFor = (
  mode: 'demo' | 'admin',
  overrides: Partial<PerformanceViewDto> = {}
): PerformanceViewDto => ({
  mode,
  edgeStatus: 'NO_DEMONSTRATED_EDGE',
  forecasting: [
    {
      family: 'household_flows',
      target: 'Sorties des comptes courants du mois (EUR)',
      models: [
        {
          modelId: 'household_flows.trailing_quantiles',
          version: '1',
          kind: 'reference',
          status: 'champion',
          hypothesis: 'Les sorties suivent la distribution des 12 derniers mois.',
          issued: 12,
          abstained: 0,
          resolved: 12,
          meanCrps: 81.25,
          coverage90: 0.9167,
        },
        {
          modelId: 'household_flows.ewma_residuals',
          version: '1',
          kind: 'challenger',
          status: 'shadow',
          hypothesis: 'Une moyenne exponentielle prévoit mieux les sorties.',
          issued: 9,
          abstained: 3,
          resolved: 12,
          meanCrps: null,
          coverage90: null,
        },
      ],
      comparison: {
        rounds: 9,
        eValue: 0.84,
        threshold: 20,
        meanScaledImprovement: 0.0312,
        status: 'NO_DEMONSTRATED_EDGE',
      },
      preRegistration: {
        minEffect: 0.05,
        scoreRule: 'CRPS from 7 quantiles, scale = 10 % of the reference median',
        alpha: 0.05,
        maxDurationDays: 1095,
      },
      recent: [
        { month: '2026-06', outcome: 2_445, referenceMedian: 2_380, challengerMedian: null },
        { month: '2026-05', outcome: null, referenceMedian: 2_300, challengerMedian: 2_310 },
      ],
    },
  ],
  decisions: {
    episodes: 2,
    actionableRecommendations: 9,
    executed: 1,
    modified: 2,
    notFollowed: 3,
    acknowledged: 0,
    unanswered: 3,
  },
  counterfactuals: [
    {
      episodeId: 'ep-09',
      decidedAt: '2026-09-01T06:00:00.000Z',
      horizonDays: 30,
      tradesApplied: 2,
      coverage: 0.95,
      doNothingEur: 70_000,
      followedEur: 70_400,
      deltaEur: 400,
    },
    {
      episodeId: 'ep-08',
      decidedAt: '2026-08-01T06:00:00.000Z',
      horizonDays: 30,
      tradesApplied: 1,
      coverage: null,
      doNothingEur: null,
      followedEur: null,
      deltaEur: null,
    },
  ],
  notes: ['Une moyenne favorable ne suffit pas.'],
  ...overrides,
})

const answer = (mode: 'demo' | 'admin', read: () => Promise<unknown>) => (path: string) => {
  if (path === '/auth/me') {
    return Promise.resolve({
      mode,
      user: mode === 'admin' ? { email: 'owner@example.test', displayName: 'Owner' } : null,
    })
  }
  if (path === PATH) return read()
  return Promise.reject(new Error(`Unexpected API call: ${path}`))
}

const renderPage = () => {
  const Page = Route.options.component as ComponentType
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })}
    >
      <Page />
    </QueryClientProvider>
  )
}

describe('Performance page', () => {
  it('leads with the absence of demonstrated skill, then each model, the test and the months', async () => {
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(performanceFor('admin'))))
    renderPage()

    const edge = await screen.findByRole('heading', { name: 'Aucune compétence démontrée' })
    const headings = screen.getAllByRole('heading').map(heading => heading.textContent)
    expect(headings.indexOf(edge.textContent)).toBeLessThan(
      headings.indexOf('Sorties des comptes courants du mois (EUR)')
    )
    expect(screen.getByText(/Les moyennes affichées restent indicatives/)).toBeTruthy()

    const family = screen.getByRole('region', {
      name: 'Sorties des comptes courants du mois (EUR)',
    })
    const reference = within(family).getByRole('article', { name: 'Référence' })
    expect(within(reference).getByText('En service')).toBeTruthy()
    expect(within(reference).getByText('81,25')).toBeTruthy()
    expect(within(reference).getByText('91,7 %')).toBeTruthy()
    const challenger = within(family).getByRole('article', { name: 'Challenger' })
    expect(within(challenger).getByText('En observation')).toBeTruthy()
    // Unknown scores stay unknown, never 0.
    expect(within(challenger).getAllByText('Non calculable')).toHaveLength(2)

    expect(within(family).getByText('Amélioration moyenne, indicative')).toBeTruthy()
    expect(within(family).getByText('0,0312')).toBeTruthy()
    expect(within(family).getByText('Seuil (1/α)')).toBeTruthy()
    expect(within(family).getByText(/CRPS from 7 quantiles/)).toBeTruthy()

    const months = within(family).getByRole('table', { name: 'Derniers mois' })
    const rows = within(months).getAllByRole('row')
    expect(rows).toHaveLength(3)
    expect(within(rows[1] as HTMLElement).getByText('Abstention')).toBeTruthy()
    expect(within(rows[2] as HTMLElement).getByText('Inconnu')).toBeTruthy()

    const adherence = screen.getByRole('region', { name: 'Suivi des décisions' })
    expect(within(adherence).getByText('Pas suivies').nextElementSibling?.textContent).toBe('3')
    expect(within(adherence).getByText('Sans réponse')).toBeTruthy()
    expect(screen.getByText('Une moyenne favorable ne suffit pas.')).toBeTruthy()
    expect(screen.queryByText(/Démo/)).toBeNull()
  })

  it('shows the counterfactuals with their caveats, coverage and inconclusive rows', async () => {
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(performanceFor('admin'))))
    renderPage()

    const section = await screen.findByRole('region', {
      name: 'Contrefactuels : ne rien faire vs tout suivre',
    })
    expect(within(section).getByText(/impôts, frais et rendement des liquidités/)).toBeTruthy()
    expect(within(section).getByText(/ne prouve aucune compétence/)).toBeTruthy()
    const rows = within(section).getAllByRole('row')
    expect(within(rows[1] as HTMLElement).getByText('95 %')).toBeTruthy()
    expect(
      within(rows[1] as HTMLElement)
        .getByRole('link')
        .getAttribute('href')
    ).toBe('/investissements?decision=ep-09')
    expect(within(rows[2] as HTMLElement).getAllByText('Non concluant')).toHaveLength(3)
    expect(within(rows[2] as HTMLElement).getByText('Inconnue')).toBeTruthy()
    // A positive delta is shown in neutral ink: it is not a skill signal.
    const delta = within(rows[1] as HTMLElement)
      .getAllByText(/400/)
      .at(-1)
    expect(delta?.closest('[data-slot=amount]')?.className ?? '').not.toMatch(/positive/)
  })

  it('says so when no horizon has passed yet', async () => {
    apiFetchMock.mockImplementation(
      answer('demo', () => Promise.resolve(performanceFor('demo', { counterfactuals: [] })))
    )
    renderPage()

    expect(await screen.findByText('Aucun horizon écoulé pour le moment.')).toBeTruthy()
    expect(screen.getByText('Démo')).toBeTruthy()
  })

  it('claims a skill only when the pre-registered test demonstrates it', async () => {
    const view = performanceFor('admin', { edgeStatus: 'EDGE_DEMONSTRATED' })
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(view)))
    renderPage()

    expect(
      await screen.findByRole('heading', { name: 'Compétence démontrée par le test préenregistré' })
    ).toBeTruthy()
  })

  it('renders a failed admin read as unavailable with a retry, never demo figures', async () => {
    apiFetchMock.mockImplementation(
      answer('admin', () =>
        Promise.reject(
          new ApiRequestError({
            message: 'Database query failed',
            status: 500,
            url: `http://api-internal:3001${PATH}`,
            path: PATH,
          })
        )
      )
    )
    renderPage()

    expect(await screen.findByText('Performance indisponible')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(screen.queryByText(/compétence/)).toBeNull()
    expect(document.body.textContent).not.toMatch(/api-internal/)
  })

  it('refuses a demo answer to the admin session', async () => {
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(performanceFor('demo'))))
    renderPage()

    expect(await screen.findByText('Performance indisponible')).toBeTruthy()
    expect(screen.queryByText('Sorties des comptes courants du mois (EUR)')).toBeNull()
  })
})
