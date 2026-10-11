// @vitest-environment jsdom

import type {
  DecisionEpisodeListDto,
  InvestmentsDecisionView,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

// The page runs without a router: the file route exposes its options and the search hooks.
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({
    options,
    useSearch: () => searchState.current,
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

import { Route } from './investissements/index'

afterEach(() => {
  cleanup()
  searchState.current = {}
})

const recommendation = (
  overrides: Pick<RecommendationViewDto, 'id' | 'action' | 'summary'> &
    Partial<RecommendationViewDto>
): RecommendationViewDto => ({
  book: 'core',
  priority: 50,
  accountId: null,
  wrapper: null,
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

const MOVE_ID = 'ep-10:MOVE:crypto:crypto:JETONX'
const MOVE_SUMMARY = 'Sortir de JETONX (900 €) : convertir ou vendre, puis retirer.'
const SELL_SUMMARY = 'Vendre la ligne Action B.'

const readyView = (mode: 'demo' | 'admin'): InvestmentsDecisionView => ({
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
  nextReview: '2026-10-31',
  headline: { verdict: 'URGENT', text: `${MOVE_SUMMARY} (1 autre action ce mois-ci.)` },
  capital: {
    financialWealthEur: 71_800,
    liquidEur: 14_200,
    bufferTargetEur: 6_600,
    bufferMonths: 3,
    investableEur: null,
    deficitEur: 0,
  },
  accounts: [
    {
      accountId: 'crypto',
      wrapper: 'CRYPTO',
      displayName: 'Portefeuille crypto',
      venueName: 'Plateforme C (fictive)',
      venueStatus: 'unknown',
      executionMode: 'human',
      valueEur: 4_700,
      recommendations: [
        recommendation({
          id: MOVE_ID,
          action: 'MOVE',
          priority: 5,
          accountId: 'crypto',
          wrapper: 'CRYPTO',
          instrument: { id: 'crypto:JETONX', name: 'Jeton X (fictif)', isin: null },
          amountEur: 900,
          summary: MOVE_SUMMARY,
          timing: { mode: 'now', notAfter: '2026-12-31', condition: null },
          why: ['Le jeton n’est pas autorisé dans l’UE.'],
          alternativesRejected: [
            {
              action: 'Ne rien faire',
              deltaCeNetEur: 0,
              reason: 'la réglementation impose la sortie',
            },
          ],
          flash: {
            flashClass: 'REGULATORY',
            severity: 'critical',
            dedupeKey: 'regulatory:token:JETONX',
            deadline: '2026-12-31',
          },
        }),
      ],
    },
    {
      accountId: 'cto',
      wrapper: 'CTO',
      displayName: 'Compte-titres',
      venueName: 'Courtier B (fictif)',
      venueStatus: 'authorized',
      executionMode: 'human',
      valueEur: null,
      recommendations: [
        recommendation({
          id: 'ep-10:SELL:cto:stock-b',
          action: 'SELL',
          priority: 20,
          accountId: 'cto',
          wrapper: 'CTO',
          summary: SELL_SUMMARY,
          amountEur: null,
          expectedImpact: { deltaCeNetEur: 0, deltaCeSeEur: 0, taxEur: null, feesEur: 0 },
        }),
      ],
    },
    {
      accountId: 'livret-a',
      wrapper: 'LIVRET_A',
      displayName: 'Livret A',
      venueName: null,
      venueStatus: null,
      executionMode: 'human',
      valueEur: 9_000,
      recommendations: [],
    },
  ],
  general: [],
  withdrawn: [
    {
      recommendationId: 'ep-09:DE_RISK:crypto:BTC',
      action: 'DE_RISK',
      summary: 'Réduire l’exposition crypto de 712 € (Bitcoin).',
      reason: 'La situation a changé : cette recommandation ne s’applique plus.',
    },
  ],
  exposures: { byWrapper: [], byAssetClass: [], cryptoWeight: 0.05, largestLines: [] },
  notRecommended: [
    {
      action: 'PARK',
      subject: 'LEP',
      deltaCeNetEur: null,
      thresholdEur: 20,
      accepted: false,
      reason: 'éligibilité au LEP non confirmée',
    },
  ],
  riskGate: {
    passed: true,
    checks: [
      { check: 'buys_funded', passed: true, detail: '0 € d’achats pour 7 600 € disponibles' },
    ],
  },
  dataQuality: { score: 0.92, issues: ['prix ancien pour Action B'], staleRules: [] },
  flash: { open: [], budgetUsedThisMonth: 1, budgetMonthly: 4 },
  selfEvaluation: {
    edgeStatus: 'NO_DEMONSTRATED_EDGE',
    note: 'Aucune compétence de prévision n’est démontrée.',
  },
  provenance: {
    engineVersion: 'core-engine-1.0.0',
    policyVersionId: null,
    policyApprovedBy: 'seed',
    rules: [{ ruleKey: 'fr.pfu.rate', version: 2 }],
  },
})

// The API placeholder for "no decision yet": its zero capital must never be shown.
const noEpisodeView: InvestmentsDecisionView = {
  ...readyView('admin'),
  status: 'no_episode',
  episode: null,
  nextReview: null,
  headline: {
    verdict: 'ABSTAIN',
    text: 'Aucune décision n’a encore été calculée : lancez un premier cycle de décision.',
  },
  capital: {
    financialWealthEur: 0,
    liquidEur: 0,
    bufferTargetEur: null,
    bufferMonths: null,
    investableEur: null,
    deficitEur: null,
  },
  accounts: [],
  withdrawn: [],
  notRecommended: [],
}

const episodeList = (
  mode: 'demo' | 'admin',
  chain: DecisionEpisodeListDto['chain'] = { verified: true, checked: 2, problems: 0 }
): DecisionEpisodeListDto => ({
  mode,
  items: [
    {
      id: 'ep-10',
      kind: 'cycle',
      decidedAt: '2026-10-01T06:00:00.000Z',
      verdict: 'URGENT',
      headline: MOVE_SUMMARY,
      recommendationCount: 2,
      hash: 'a'.repeat(64),
    },
    {
      id: 'ep-09',
      kind: 'cycle',
      decidedAt: '2026-09-01T06:00:00.000Z',
      verdict: 'ACT',
      headline: 'Réduire l’exposition crypto de 712 € (Bitcoin).',
      recommendationCount: 3,
      hash: 'b'.repeat(64),
    },
  ],
  chain,
})

const failure = (path: string, status = 500) =>
  new ApiRequestError({ message: 'Database query failed', status, url: path, path })

type Responder = (path: string, init?: RequestInit) => Promise<unknown> | undefined

// Admin position sources fail so only the decision answers; demo positions are local fixtures.
const respondWith =
  (mode: 'demo' | 'admin', decision: Responder) => (path: string, init?: RequestInit) => {
    if (path === '/auth/me') {
      return Promise.resolve({
        mode,
        user: mode === 'admin' ? { email: 'owner@example.test', displayName: 'Owner' } : null,
      })
    }
    const answer = decision(path, init)
    if (answer) return answer
    if (
      path.startsWith('/dashboard/summary') ||
      path.startsWith('/dashboard/external-investments')
    ) {
      return Promise.reject(failure(path))
    }
    return Promise.reject(new Error(`Unexpected API call: ${path}`))
  }

const createQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })

const renderPage = (queryClient: QueryClient) => {
  const Page = Route.options.component as ComponentType
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>
  )
}

const runLoader = (queryClient: QueryClient, decision?: string) =>
  (
    Route.options.loader as unknown as (match: {
      context: { queryClient: QueryClient }
      deps: { range: '30d'; decision: string | undefined }
    }) => Promise<unknown>
  )({ context: { queryClient }, deps: { range: '30d', decision } })

// The verdict section is labelled by the headline.
const findVerdict = () => screen.findByRole('region', { name: /Sortir de JETONX/ })

// The history repeats a headline: the card is the article holding the summary.
const cardOf = (summary: string) => {
  const card = screen
    .getAllByText(summary)
    .map(element => element.closest('article'))
    .find(element => element !== null)
  if (!card) throw new Error(`No card for ${summary}`)
  return card
}

const posts = () =>
  apiFetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')

const postedBody = (index: number): unknown => {
  const init = posts()[index]?.[1] as RequestInit | undefined
  return JSON.parse(String(init?.body))
}

const readyAnswers =
  (mode: 'demo' | 'admin', view = readyView(mode), list = episodeList(mode)): Responder =>
  path => {
    if (path === '/dashboard/intelligence/investments') return Promise.resolve(view)
    if (path.startsWith('/dashboard/intelligence/episodes?')) return Promise.resolve(list)
    return undefined
  }

beforeEach(() => {
  apiFetchMock.mockReset()
})

describe('Investments decision in demo mode', () => {
  beforeEach(() => {
    apiFetchMock.mockImplementation(respondWith('demo', readyAnswers('demo')))
  })

  it('shows the verdict, the urgent move, withdrawn advice and honest unknowns', async () => {
    renderPage(createQueryClient())

    expect(within(await findVerdict()).getByText('Urgent')).toBeTruthy()

    const move = cardOf(MOVE_SUMMARY)
    expect(within(move).getByText('Déplacer')).toBeTruthy()
    expect(within(move).getByText('Critique, réglementaire')).toBeTruthy()
    expect(within(move).getByText('Maintenant, avant le 31 déc. 2026')).toBeTruthy()
    expect(within(move).getByText(/la réglementation impose la sortie/)).toBeTruthy()

    const sell = cardOf(SELL_SUMMARY)
    expect(within(sell).getByText('Impôt inconnu')).toBeTruthy()
    expect(within(sell).getByText('Montant inconnu')).toBeTruthy()
    expect(within(sell).queryByText(/^0\s€$/)).toBeNull()

    expect(
      screen.getByText('Ne faites plus : Réduire l’exposition crypto de 712 € (Bitcoin).')
    ).toBeTruthy()
    expect(screen.getByText('Statut inconnu')).toBeTruthy()
    expect(screen.getByText('Valeur inconnue')).toBeTruthy()
    expect(screen.getByText('Non calculable')).toBeTruthy()
    expect(screen.getByText('Politique par défaut, pas encore validée par vous')).toBeTruthy()
    expect(screen.getByText('Aucune compétence de prévision démontrée')).toBeTruthy()
    expect(screen.getByText('Journal intègre : 2 décisions vérifiées')).toBeTruthy()
  })

  it('hides the admin controls, explains why, and never posts', async () => {
    renderPage(createQueryClient())

    await findVerdict()

    expect(screen.queryByText('Votre réponse')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Fait' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Lancer un cycle/ })).toBeNull()
    expect(screen.getByText(/Démo en lecture seule/)).toBeTruthy()
    expect(posts()).toHaveLength(0)
    expect(apiFetchMock).toHaveBeenCalledWith('/dashboard/intelligence/investments')
    // The settings and the other decision surfaces stay reachable read-only.
    const subnav = screen.getByRole('navigation', { name: 'Décisions d’investissement' })
    expect(
      within(subnav)
        .getAllByRole('link')
        .map(link => link.getAttribute('href'))
    ).toEqual([
      '/investissements',
      '/investissements/rapport',
      '/investissements/performance',
      '/investissements/flash',
      '/investissements/simulation',
      '/investissements/graphe',
      '/investissements/reglages',
    ])
    expect(
      within(subnav).getByRole('link', { name: 'Décision' }).getAttribute('aria-current')
    ).toBe('page')
  })
})

describe('Investments decision in admin mode', () => {
  it('records an executed recommendation and refreshes the decision', async () => {
    apiFetchMock.mockImplementation(
      respondWith('admin', (path, init) => {
        if (init?.method === 'POST')
          return Promise.resolve({ ok: true, responseId: 1, requestId: 'req-1' })
        return readyAnswers('admin')(path, init)
      })
    )
    renderPage(createQueryClient())
    await findVerdict()
    const move = cardOf(MOVE_SUMMARY)

    fireEvent.click(within(move).getByRole('button', { name: 'Fait' }))
    fireEvent.change(within(move).getByLabelText('Date d’exécution'), {
      target: { value: '2026-10-03' },
    })
    fireEvent.change(within(move).getByLabelText('Quantité'), { target: { value: '900' } })
    fireEvent.click(within(move).getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]).toEqual([
      `/dashboard/intelligence/recommendations/${encodeURIComponent(MOVE_ID)}/response`,
      {
        method: 'POST',
        body: JSON.stringify({
          response: 'executed',
          executedAt: '2026-10-03T12:00:00.000Z',
          quantity: 900,
        }),
      },
    ])
    expect(await within(move).findByText('Réponse enregistrée')).toBeTruthy()
    const decisionReads = apiFetchMock.mock.calls.filter(
      ([path]) => path === '/dashboard/intelligence/investments'
    )
    expect(decisionReads.length).toBeGreaterThanOrEqual(2)
  })

  it('records an acknowledgement at once and a not-followed reason', async () => {
    apiFetchMock.mockImplementation(
      respondWith('admin', (path, init) => {
        if (init?.method === 'POST')
          return Promise.resolve({ ok: true, responseId: 2, requestId: 'req-2' })
        return readyAnswers('admin')(path, init)
      })
    )
    renderPage(createQueryClient())
    await findVerdict()
    const sell = cardOf(SELL_SUMMARY)

    fireEvent.click(within(sell).getByRole('button', { name: 'Vu' }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(postedBody(0)).toEqual({ response: 'acknowledged' })

    fireEvent.click(within(sell).getByRole('button', { name: 'Pas suivi' }))
    fireEvent.click(within(sell).getByRole('radio', { name: 'Liquidités' }))
    fireEvent.click(within(sell).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(postedBody(1)).toEqual({ response: 'not_followed', reasonCode: 'liquidity' })
  })

  it('runs a cycle and says when nothing changed', async () => {
    apiFetchMock.mockImplementation(
      respondWith('admin', (path, init) => {
        if (path === '/dashboard/intelligence/cycle') {
          return Promise.resolve({
            ok: true,
            requestId: 'req',
            status: 'unchanged',
            episodeId: 'ep-10',
          })
        }
        return readyAnswers('admin')(path, init)
      })
    )
    renderPage(createQueryClient())
    await findVerdict()
    expect(screen.getByRole('link', { name: 'Réglages' }).getAttribute('href')).toBe(
      '/investissements/reglages'
    )

    fireEvent.click(screen.getByRole('button', { name: 'Lancer un cycle' }))

    expect(
      await screen.findByText('Rien n’a changé depuis la dernière décision : aucun nouvel épisode')
    ).toBeTruthy()
    expect(posts()[0]).toEqual([
      '/dashboard/intelligence/cycle',
      { method: 'POST', body: JSON.stringify({ cadence: 'manual' }) },
    ])
  })

  it('shows the no-decision empty state with the cycle action and no placeholder capital', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        readyAnswers('admin', noEpisodeView, {
          mode: 'admin',
          items: [],
          chain: { verified: true, checked: 0, problems: 0 },
        })
      )
    )
    renderPage(createQueryClient())

    expect(await screen.findByText('Aucune décision calculée')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Lancer un cycle de décision/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Lancer un cycle' })).toBeNull()
    expect(screen.queryByText('Patrimoine financier')).toBeNull()
    expect(screen.queryByText('Abstention')).toBeNull()
    expect(await screen.findByText('Aucune décision enregistrée.')).toBeTruthy()
  })

  it('shows an unavailable decision with a retry, never demo figures', async () => {
    apiFetchMock.mockImplementation(
      respondWith('admin', path =>
        path.startsWith('/dashboard/intelligence') ? Promise.reject(failure(path)) : undefined
      )
    )
    const queryClient = createQueryClient()
    await expect(runLoader(queryClient)).resolves.toBeUndefined()

    renderPage(queryClient)

    expect(await screen.findByText('Décision indisponible')).toBeTruthy()
    expect(await screen.findByText('Historique indisponible')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Réessayer' }).length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText('Urgent')).toBeNull()
    expect(screen.queryByText(/JETONX|USDX/)).toBeNull()
    expect(document.body.textContent).not.toMatch(/71[\s ]?800/)
  })

  it('refuses a demo decision answered to the admin session', async () => {
    apiFetchMock.mockImplementation(respondWith('admin', readyAnswers('admin', readyView('demo'))))
    renderPage(createQueryClient())

    expect(await screen.findByText('Décision indisponible')).toBeTruthy()
    expect(screen.queryByRole('region', { name: /Sortir de JETONX/ })).toBeNull()
    expect(screen.queryByText('Votre réponse')).toBeNull()
  })

  it('warns when the decision journal has anomalies', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        readyAnswers(
          'admin',
          readyView('admin'),
          episodeList('admin', { verified: false, checked: 2, problems: 1 })
        )
      )
    )
    renderPage(createQueryClient())

    expect(await screen.findByText('Journal à vérifier : 1 anomalie sur 2 décisions')).toBeTruthy()
  })

  it('opens a past episode from the search param', async () => {
    searchState.current = { decision: 'ep-09' }
    const past = {
      ...readyView('admin'),
      headline: { verdict: 'ACT' as const, text: 'Décision de septembre' },
    }
    apiFetchMock.mockImplementation(
      respondWith('admin', (path, init) =>
        path === '/dashboard/intelligence/episodes/ep-09'
          ? Promise.resolve(past)
          : readyAnswers('admin')(path, init)
      )
    )
    renderPage(createQueryClient())

    expect(await screen.findByRole('heading', { name: 'Décision de septembre' })).toBeTruthy()
    expect(screen.getByText('Décision passée')).toBeTruthy()
    expect(apiFetchMock).not.toHaveBeenCalledWith('/dashboard/intelligence/investments')
  })

  it('says an unknown episode is not found', async () => {
    searchState.current = { decision: 'missing' }
    apiFetchMock.mockImplementation(
      respondWith('admin', (path, init) =>
        path === '/dashboard/intelligence/episodes/missing'
          ? Promise.reject(failure(path, 404))
          : readyAnswers('admin')(path, init)
      )
    )
    renderPage(createQueryClient())

    expect(await screen.findByText('Décision introuvable')).toBeTruthy()
    expect(screen.getByText('Voir la décision en cours')).toBeTruthy()
  })
})
