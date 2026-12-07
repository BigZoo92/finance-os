// @vitest-environment jsdom

import type { MonthlyReportDto } from '@finance-os/api-contract/intelligence'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import type { ComponentProps, ComponentType, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock, searchState } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  searchState: { current: {} as Record<string, unknown> },
}))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

// The page runs without a router: the file route exposes its options and the search hook.
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({
    options,
    useSearch: () => searchState.current,
  }),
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

import { shiftMonth } from '@/features/intelligence/labels'
import { Route } from './rapport'

afterEach(() => {
  cleanup()
  searchState.current = {}
})
beforeEach(() => {
  apiFetchMock.mockReset()
})

const REPORT_PATH = '/dashboard/intelligence/report'

// The alpha lines of a month without registry figures: nothing known, nothing claimed.
const quietAlphaLines = (
  month: string,
  hasDecision: boolean
): Pick<MonthlyReportDto, 'alpha' | 'calibration' | 'signals' | 'nextMonth'> => ({
  alpha: {
    status: 'NO_ALPHA_DEMONSTRATED',
    forecastStatus: 'NO_FORECAST_IMPROVEMENT',
    level: 'NONE',
    alphaTiltApplied: false,
    statement: hasDecision
      ? 'Le cœur a décidé seul ce mois-ci : aucune prévision de marché n’a été comparée.'
      : 'Aucune décision enregistrée pour ce mois.',
  },
  calibration: {
    status: 'no_resolutions',
    modelId: null,
    horizon: null,
    resolved: 0,
    effectiveResolutions: 0,
    coverage90: null,
    meanBrierPositive: null,
    pitUniformityPValue: null,
  },
  signals: {
    compared: 0,
    shadowDecisions: 0,
    alphaTiltApplied: false,
    scoreboard: null,
  },
  nextMonth: {
    month: shiftMonth(month, 1),
    reviewAt: hasDecision ? `${shiftMonth(month, 1)}-01` : null,
    carryOver: [],
    gatesCollecting: 0,
  },
})

const readyReport = (mode: 'demo' | 'admin', month = '2026-10'): MonthlyReportDto => ({
  mode,
  month,
  status: 'ready',
  episodeId: 'ep-10',
  decidedAt: '2026-10-01T06:00:00.000Z',
  headline: { verdict: 'URGENT', text: 'Sortir de JETONX avant la fin de l’année.' },
  actions: [
    {
      recommendationId: 'ep-10:MOVE',
      action: 'MOVE',
      wrapper: 'CRYPTO',
      summary: 'Sortir de JETONX : convertir ou vendre, puis retirer.',
      amountEur: 900,
      notAfter: '2026-12-31',
    },
    {
      recommendationId: 'ep-10:REVIEW',
      action: 'REVIEW',
      wrapper: null,
      summary: 'Vérifier l’éligibilité PEA de la ligne B.',
      amountEur: null,
      notAfter: null,
    },
  ],
  withdrawn: [{ recommendationId: 'ep-09:BUY', summary: 'Acheter la ligne B.' }],
  capital: { financialWealthEur: 71_800, changeSincePreviousEur: 2_000, investableEur: null },
  dataQuality: {
    score: 0.82,
    issues: ['Valorisation de la ligne B datée de 9 jours.'],
    marketIssues: [],
  },
  previousMonth: { month: '2026-09', actionable: 3, executed: 1, notFollowed: 1, unanswered: 1 },
  ...quietAlphaLines(month, true),
  notes: ['Aucun avantage prédictif démontré : le cœur suit la politique.'],
})

const noEpisode = (mode: 'demo' | 'admin', month: string): MonthlyReportDto => ({
  mode,
  month,
  status: 'no_episode',
  episodeId: null,
  decidedAt: null,
  headline: null,
  actions: [],
  withdrawn: [],
  capital: { financialWealthEur: null, changeSincePreviousEur: null, investableEur: null },
  dataQuality: { score: null, issues: [], marketIssues: [] },
  previousMonth: null,
  ...quietAlphaLines(month, false),
  notes: ['Aucune décision enregistrée pour ce mois.'],
})

const answer =
  (mode: 'demo' | 'admin', read: (path: string) => Promise<unknown>) => (path: string) => {
    if (path === '/auth/me') {
      return Promise.resolve({
        mode,
        user: mode === 'admin' ? { email: 'owner@example.test', displayName: 'Owner' } : null,
      })
    }
    if (path.startsWith(REPORT_PATH)) return read(path)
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

const posts = () =>
  apiFetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')

describe('Monthly report page', () => {
  it('reports the current month: verdict, actions with deadline and amount, wealth, quality, follow-through', async () => {
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(readyReport('admin'))))
    renderPage()

    expect(
      await screen.findByRole('heading', { name: 'Sortir de JETONX avant la fin de l’année.' })
    ).toBeTruthy()
    expect(apiFetchMock).toHaveBeenCalledWith(REPORT_PATH)
    expect(screen.getByText('Urgent')).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'Voir la décision complète' }).getAttribute('href')
    ).toBe('/investissements?decision=ep-10')

    const actions = screen.getByRole('region', { name: 'Actions du mois' })
    const [move, review] = within(actions).getAllByRole('listitem') as HTMLElement[]
    expect(within(move as HTMLElement).getByText('Déplacer')).toBeTruthy()
    expect(within(move as HTMLElement).getByText('Crypto')).toBeTruthy()
    expect(within(move as HTMLElement).getByText('Avant le 31 déc. 2026')).toBeTruthy()
    expect(within(move as HTMLElement).getByText(/900/)).toBeTruthy()
    // An unknown amount is never shown as 0 €.
    expect(within(review as HTMLElement).getByText('Montant inconnu')).toBeTruthy()
    expect(within(review as HTMLElement).getByText('Sans échéance')).toBeTruthy()

    expect(screen.getByText('Ne faites plus : Acheter la ligne B.')).toBeTruthy()
    const wealth = screen.getByRole('region', { name: 'Patrimoine' })
    expect(within(wealth).getByText(/\+2\s000/)).toBeTruthy()
    expect(within(wealth).getByText('Non calculable')).toBeTruthy()
    expect(screen.getByText('Valorisation de la ligne B datée de 9 jours.')).toBeTruthy()

    const previous = screen.getByRole('region', { name: 'Suivi de septembre 2026' })
    expect(within(previous).getByText('Faites').nextElementSibling?.textContent).toBe('1')
    expect(within(previous).getByText('Sans réponse')).toBeTruthy()

    // Without an explicit month, the picker offers the previous one only.
    const picker = screen.getByRole('navigation', { name: 'Choisir le mois' })
    expect(within(picker).getByText('Octobre 2026')).toBeTruthy()
    expect(within(picker).getByRole('link', { name: 'Mois précédent' }).getAttribute('href')).toBe(
      '/investissements/rapport?month=2026-09'
    )
    expect(within(picker).queryByRole('link', { name: 'Mois suivant' })).toBeNull()
    expect(posts()).toHaveLength(0)
  })

  it('reads the month of the search param and offers to move around it', async () => {
    searchState.current = { month: '2026-01' }
    apiFetchMock.mockImplementation(
      answer('demo', () => Promise.resolve(readyReport('demo', '2026-01')))
    )
    renderPage()

    const picker = await screen.findByRole('navigation', { name: 'Choisir le mois' })
    expect(await within(picker).findByText('Janvier 2026')).toBeTruthy()
    expect(apiFetchMock).toHaveBeenCalledWith(`${REPORT_PATH}?month=2026-01`)
    expect(within(picker).getByRole('link', { name: 'Mois précédent' }).getAttribute('href')).toBe(
      '/investissements/rapport?month=2025-12'
    )
    expect(within(picker).getByRole('link', { name: 'Mois suivant' }).getAttribute('href')).toBe(
      '/investissements/rapport?month=2026-02'
    )
    expect(within(picker).getByRole('link', { name: 'Mois en cours' }).getAttribute('href')).toBe(
      '/investissements/rapport'
    )
    expect(screen.getByText('Démo')).toBeTruthy()
  })

  it('says when the month has no decision instead of showing empty figures', async () => {
    searchState.current = { month: '2025-01' }
    apiFetchMock.mockImplementation(
      answer('demo', () => Promise.resolve(noEpisode('demo', '2025-01')))
    )
    renderPage()

    expect(await screen.findByText('Aucune décision ce mois-ci')).toBeTruthy()
    expect(
      screen.getByText('Aucun cycle de décision n’a été enregistré en janvier 2025.')
    ).toBeTruthy()
    expect(screen.getByText('Aucune décision le mois précédent.')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Actions du mois' })).toBeNull()
    expect(screen.queryByText(/0\s€/)).toBeNull()
  })

  it('adds the alpha status, calibration, signal contribution and next month to the report', async () => {
    const report: MonthlyReportDto = {
      ...readyReport('admin'),
      dataQuality: {
        score: 0.82,
        issues: [],
        marketIssues: ['aucune prévision pour Jeton X : hypothèse de classe (stablecoin) utilisée'],
      },
      alpha: {
        status: 'NO_ALPHA_DEMONSTRATED',
        forecastStatus: 'NO_FORECAST_IMPROVEMENT',
        level: 'SHADOW',
        alphaTiltApplied: false,
        statement: 'Aucun alpha net démontré : le cœur suit la référence M0.',
      },
      calibration: {
        status: 'ready',
        modelId: 'market.m0.fhs_shrunk',
        horizon: '21s',
        resolved: 144,
        effectiveResolutions: 10,
        coverage90: { estimate: 0.7847, lower: 0.4752, upper: 0.9362 },
        meanBrierPositive: 0.2485,
        pitUniformityPValue: 0.425,
      },
      signals: {
        compared: 11,
        shadowDecisions: 4,
        alphaTiltApplied: false,
        scoreboard: {
          horizon: '3m',
          scored: 33,
          selectionConfirmed: 21,
          shadowBetter: 11,
          ties: 1,
          signTestPValue: 0.055,
        },
      },
      nextMonth: {
        month: '2026-11',
        reviewAt: '2026-11-01',
        carryOver: [
          {
            recommendationId: 'ep-10:MOVE',
            action: 'MOVE',
            summary: 'Sortir de JETONX : convertir ou vendre, puis retirer.',
            notAfter: '2026-12-31',
          },
        ],
        gatesCollecting: 10,
      },
    }
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(report)))
    renderPage()

    const engine = await screen.findByRole('region', { name: 'Prévision et alpha net' })
    expect(within(engine).getByText('Aucun alpha net démontré à ce jour')).toBeTruthy()
    expect(within(engine).getByText('Aucune prévision meilleure que la référence')).toBeTruthy()
    expect(
      within(engine).getByText('Aucune stratégie promue n’a incliné le plan.', { exact: false })
    ).toBeTruthy()
    expect(within(engine).getByText('E2 Observation prospective')).toBeTruthy()
    expect(within(engine).getByText(/M0 référence à 21 séances/)).toBeTruthy()
    // Coverage comes with its interval at the effective count, never alone.
    expect(within(engine).getByText('78,5 %')).toBeTruthy()
    expect(within(engine).getByText('(47,5 % à 93,6 %)')).toBeTruthy()
    expect(within(engine).getByText(/11 options comparées, 4 gardées en observation/)).toBeTruthy()
    expect(within(engine).getByText(/À 3 mois, le choix a battu l’option écartée/)).toBeTruthy()
    expect(within(engine).getByText(/test du signe p = 0,055/)).toBeTruthy()

    const next = screen.getByRole('region', { name: 'Plan de novembre 2026' })
    expect(within(next).getByText('Prochaine revue le 1 nov. 2026.')).toBeTruthy()
    expect(within(next).getByText(/À reporter : déplacer, Sortir de JETONX/)).toBeTruthy()
    expect(
      within(next).getByText('10 tests préenregistrés continuent de collecter des preuves.')
    ).toBeTruthy()
    expect(screen.getByText(/aucune prévision pour Jeton X/)).toBeTruthy()
  })

  it('says plainly when nothing is known yet about calibration or signals', async () => {
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(readyReport('admin'))))
    renderPage()

    const engine = await screen.findByRole('region', { name: 'Prévision et alpha net' })
    expect(
      within(engine).getByText('Aucune prévision de marché résolue pour le moment.')
    ).toBeTruthy()
    expect(within(engine).getByText(/rien à mesurer avant le premier horizon/)).toBeTruthy()
    expect(within(engine).getByText('E0 Aucune preuve')).toBeTruthy()
    expect(screen.getByText('Aucune action à reporter.')).toBeTruthy()
  })

  it('renders a failed admin read as unavailable with a retry, never demo figures', async () => {
    apiFetchMock.mockImplementation(
      answer('admin', path =>
        Promise.reject(
          new ApiRequestError({
            message: 'Database query failed',
            status: 500,
            url: `http://api-internal:3001${path}`,
            path,
          })
        )
      )
    )
    renderPage()

    expect(await screen.findByText('Rapport indisponible')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(screen.queryByText(/Démo/)).toBeNull()
    expect(document.body.textContent).not.toMatch(/api-internal/)
  })

  it('refuses a demo report answered to the admin session', async () => {
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(readyReport('demo'))))
    renderPage()

    expect(await screen.findByText('Rapport indisponible')).toBeTruthy()
    expect(screen.queryByText('Sortir de JETONX avant la fin de l’année.')).toBeNull()
  })
})
