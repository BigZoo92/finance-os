// @vitest-environment jsdom

import type { PerformanceViewDto } from '@finance-os/api-contract/intelligence'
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

// The page runs without a router: the file route exposes its options, links render anchors.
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

import { Route } from './performance'

afterEach(() => {
  cleanup()
  searchState.current = {}
})
beforeEach(() => {
  apiFetchMock.mockReset()
})

const PATH = '/dashboard/intelligence/performance'

/** AlphaFabric sections of a young engine: forecasts accruing, a short portfolio history. */
const alphaSections = (): Pick<
  PerformanceViewDto,
  'evidence' | 'portfolio' | 'marketForecasts' | 'research' | 'shadow'
> => ({
  evidence: {
    status: 'NO_ALPHA_DEMONSTRATED',
    strategyGate: { status: 'COLLECTING', registered: 1 },
    forecastStatus: 'NO_FORECAST_IMPROVEMENT',
    level: 'SHADOW',
    engineOperational: true,
    collectingEvidence: true,
    since: '2026-10-21T20:00:00.000Z',
  },
  portfolio: {
    status: 'ready',
    computedAt: '2026-10-21T06:00:00.000Z',
    fromDate: '2026-07-01',
    toDate: '2026-09-30',
    months: 3,
    sufficiency: 'too_short',
    episodes: 3,
    arms: [
      {
        arm: 'ADVISOR_ALL',
        months: 3,
        finalValueEur: 71_650,
        totalReturn: 0.0236,
        cagr: 0.0978,
        alphaVsPassive: { estimate: 0.0042, lower: -0.0105, upper: 0.0188 },
        alphaVsDoNothing: { estimate: 0.0161, lower: -0.012, upper: 0.044 },
        volatility: 0.071,
        sharpe: null,
        sortino: null,
        calmar: null,
        maxDrawdown: -0.006,
        expectedShortfall95: -0.006,
        turnover: 0.11,
        feesEur: 10,
        taxesEur: 89.4,
        flags: [],
      },
      {
        arm: 'PASSIVE_REFERENCE',
        months: 3,
        finalValueEur: 71_600,
        totalReturn: 0.0226,
        cagr: 0.0935,
        alphaVsPassive: null,
        alphaVsDoNothing: { estimate: 0.012, lower: -0.01, upper: 0.04 },
        volatility: 0.07,
        sharpe: null,
        sortino: null,
        calmar: null,
        maxDrawdown: -0.0055,
        expectedShortfall95: -0.0055,
        turnover: 0.09,
        feesEur: 8,
        taxesEur: 0,
        flags: [],
      },
    ],
    growth: [
      {
        arm: 'ADVISOR_ALL',
        points: [
          { date: '2026-07-01', value: 100 },
          { date: '2026-07-31', value: 101.2 },
          { date: '2026-08-31', value: 100.6 },
          { date: '2026-09-30', value: 102.36 },
        ],
      },
    ],
  },
  marketForecasts: {
    windowDays: 365,
    rows: [
      {
        modelId: 'market.m0.fhs_shrunk',
        version: '1',
        kind: 'reference',
        status: 'champion',
        evidenceLevel: 'NONE',
        horizon: '21s',
        issued: 156,
        abstained: 0,
        resolved: 144,
        effectiveResolutions: 10,
        meanCrps: 0.047337,
        meanBrierPositive: 0.248498,
        coverage90: { estimate: 0.7847, lower: 0.4752, upper: 0.9362 },
        pitHistogram: [19, 18, 12, 10, 15, 14, 8, 15, 13, 20],
        pitUniformity: { statistic: 0.0633, pValue: 0.425 },
        calibration: [
          {
            lower: 0.45,
            upper: 0.55,
            count: 144,
            effectiveCount: 10,
            meanForecast: 0.5197,
            realizedFrequency: 0.5,
            interval: { lower: 0.2366, upper: 0.7634 },
            measurable: false,
          },
        ],
      },
      {
        modelId: 'market.vol.garch11',
        version: '1',
        kind: 'challenger',
        status: 'shadow',
        evidenceLevel: 'SHADOW',
        horizon: '21s',
        issued: 156,
        abstained: 0,
        resolved: 144,
        effectiveResolutions: 10,
        meanCrps: 0.047005,
        meanBrierPositive: 0.2481,
        coverage90: { estimate: 0.8681, lower: 0.5604, upper: 0.9714 },
        pitHistogram: [14, 15, 15, 13, 16, 14, 13, 15, 14, 15],
        pitUniformity: { statistic: 0.04, pValue: 0.8 },
        calibration: [
          {
            lower: 0.45,
            upper: 0.55,
            count: 144,
            effectiveCount: 10,
            meanForecast: 0.52,
            realizedFrequency: 0.5,
            interval: { lower: 0.24, upper: 0.76 },
            measurable: false,
          },
        ],
      },
      {
        modelId: 'market.xsmom.12_1',
        version: '1',
        kind: 'challenger',
        status: 'shadow',
        evidenceLevel: 'SHADOW',
        horizon: '21s',
        issued: 0,
        abstained: 156,
        resolved: 0,
        effectiveResolutions: 0,
        meanCrps: null,
        meanBrierPositive: null,
        coverage90: null,
        pitHistogram: [],
        pitUniformity: null,
        calibration: [],
      },
    ],
  },
  research: {
    trials: {
      total: 20,
      byKind: [
        { kind: 'backtest', count: 18 },
        { kind: 'shadow', count: 2 },
      ],
    },
    evaluations: { total: 53, promote: 1, continue: 50, reject: 2 },
    registrations: [
      {
        hash: 'a'.repeat(64),
        modelId: 'market.trend.tsmom_12m',
        modelVersion: '1',
        kind: 'forecast',
        horizon: '21s',
        hypothesis: 'Le momentum prolonge les tendances.',
        benchmark: 'market.m0.fhs_shrunk',
        minimumEffect: 0.01,
        maxDurationDays: 1460,
        registeredAt: '2025-10-01T00:00:00.000Z',
        evaluations: 13,
        latest: {
          verdict: 'REJECT',
          evaluatedAt: '2026-10-20T05:00:00.000Z',
          evidenceKind: 'prospective',
          checks: [
            {
              id: 'preregistration_integrity',
              passed: true,
              value: 'a'.repeat(64),
              threshold: 'a'.repeat(64),
              detail: 'ok',
            },
            {
              id: 'not_significantly_worse',
              passed: false,
              value: 0.004,
              threshold: 0.05,
              detail: 'worse',
            },
            {
              id: 'group_sequential',
              passed: false,
              value: 0.41,
              threshold: 2.8,
              detail: 'look 2 of 5',
            },
          ],
        },
      },
    ],
    models: [
      {
        modelId: 'market.m0.fhs_shrunk',
        version: '1',
        family: 'market_returns',
        kind: 'reference',
        status: 'champion',
        hypothesis: 'Référence.',
        history: [
          {
            from: null,
            to: 'champion',
            reason: 'registered',
            decidedAt: '2025-10-01T00:00:00.000Z',
          },
        ],
      },
      {
        modelId: 'market.trend.tsmom_12m',
        version: '1',
        family: 'market_returns',
        kind: 'challenger',
        status: 'rolled_back',
        hypothesis: 'Momentum.',
        history: [
          { from: null, to: 'shadow', reason: 'registered', decidedAt: '2025-10-01T00:00:00.000Z' },
          {
            from: 'shadow',
            to: 'champion',
            reason: 'gate PROMOTE (21s)',
            decidedAt: '2026-06-01T05:00:00.000Z',
          },
          {
            from: 'champion',
            to: 'rolled_back',
            reason: 'gate REJECT (21s)',
            decidedAt: '2026-10-20T05:00:00.000Z',
          },
        ],
      },
    ],
    regime: {
      asOf: '2026-09-30',
      modelVersion: 'regime-1',
      mostLikely: 'normal',
      probabilities: [
        { state: 'calm', probability: 0.22 },
        { state: 'normal', probability: 0.64 },
        { state: 'stressed', probability: 0.14 },
      ],
      outOfDistribution: false,
      changepoint: false,
      missingDimensions: 3,
    },
  },
  shadow: {
    decisions: 45,
    scored: 33,
    byKind: [
      { kind: 'CORE_PLAN_HALF', origin: 'meta', decisions: 12, scored: 9 },
      { kind: 'SATELLITE', origin: 'satellite_shadow', decisions: 6, scored: 4 },
    ],
    horizons: [
      {
        horizon: '3m',
        scored: 33,
        selectionConfirmed: 21,
        shadowBetter: 11,
        ties: 1,
        confirmedShare: { estimate: 0.6563, lower: 0.4812, upper: 0.7979 },
        meanRealisedDifferenceEur: { estimate: -14, lower: -27, upper: -1 },
        meanExAnteMarginEur: 16,
        signTestPValue: 0.055,
      },
      {
        horizon: '1y',
        scored: 0,
        selectionConfirmed: 0,
        shadowBetter: 0,
        ties: 0,
        confirmedShare: null,
        meanRealisedDifferenceEur: null,
        meanExAnteMarginEur: null,
        signTestPValue: null,
      },
    ],
  },
})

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
  ...alphaSections(),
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
    expect(within(reference).getByText('Champion de prévision')).toBeTruthy()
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

  it('states the laboratory state in French before any figure, as four separate items', async () => {
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(performanceFor('admin'))))
    renderPage()

    const status = await screen.findByRole('region', { name: 'État du laboratoire de prévision' })
    const items = within(status)
      .getAllByRole('listitem')
      .map(item => item.textContent)
    expect(items).toEqual([
      'Laboratoire de prévision opérationnel',
      'Collecte de preuves active',
      'Aucune prévision meilleure que la référence à ce jour',
      'Aucun alpha net démontré à ce jour',
    ])
    expect(within(status).getByText('Niveau de preuve E2 Observation prospective')).toBeTruthy()
    expect(within(status).getByText(/jamais une preuve prospective/)).toBeTruthy()
    const headings = screen.getAllByRole('heading').map(heading => heading.textContent)
    expect(headings.indexOf('État du laboratoire de prévision')).toBe(1)
    // The copy rules forbid the middle dot as a separator.
    expect(document.body.textContent).not.toContain('·')
  })

  it('shows a forecast-gate promotion as better forecasting, never as alpha', async () => {
    const view = performanceFor('admin', {
      evidence: {
        status: 'NO_ALPHA_DEMONSTRATED',
        strategyGate: { status: 'COLLECTING', registered: 1 },
        forecastStatus: 'FORECAST_BETTER_THAN_REFERENCE',
        level: 'PROMOTED',
        engineOperational: true,
        collectingEvidence: false,
        since: '2025-10-06T20:00:00.000Z',
      },
    })
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(view)))
    renderPage()

    const status = await screen.findByRole('region', { name: 'État du laboratoire de prévision' })
    expect(
      within(status).getByText('Prévision meilleure que la référence (test préenregistré)')
    ).toBeTruthy()
    expect(within(status).getByText('Aucun alpha net démontré à ce jour')).toBeTruthy()
    expect(within(status).queryByText(/^Alpha net démontré/)).toBeNull()
  })

  it('claims net alpha only once the strategy gate promoted on prospective evidence', async () => {
    const view = performanceFor('admin', {
      evidence: {
        status: 'ALPHA_DEMONSTRATED',
        strategyGate: { status: 'PROMOTED', registered: 1 },
        forecastStatus: 'FORECAST_BETTER_THAN_REFERENCE',
        level: 'PROMOTED',
        engineOperational: true,
        collectingEvidence: false,
        since: '2025-10-06T20:00:00.000Z',
      },
    })
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(view)))
    renderPage()

    const status = await screen.findByRole('region', { name: 'État du laboratoire de prévision' })
    expect(
      within(status).getByText('Alpha net démontré par le test de stratégie préenregistré')
    ).toBeTruthy()
    expect(within(status).getByText('Aucune collecte en cours')).toBeTruthy()
  })

  it('shows each counterfactual portfolio with its months, intervals and a too-short warning', async () => {
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(performanceFor('admin'))))
    renderPage()

    const section = await screen.findByRole('region', { name: 'Portefeuilles contrefactuels' })
    expect(within(section).getByText('Trop court pour conclure')).toBeTruthy()
    expect(within(section).getByText(/Moins de 12 mois/)).toBeTruthy()
    const returns = within(section).getByRole('table', { name: 'Rendement et rendement actif' })
    const advisor = within(returns).getByRole('row', { name: /Tout suivre/ })
    expect(within(advisor).getByText('3')).toBeTruthy()
    expect(within(advisor).getByText('+0,4 %')).toBeTruthy()
    // The minus sign depends on the ICU build: match either.
    expect(within(advisor).getByText(/^[-−]1,1 % à \+1,9 %$/)).toBeTruthy()
    // The benchmark is not compared with itself.
    const passive = within(returns).getByRole('row', { name: /Référence passive/ })
    expect(within(passive).getByText('Référence')).toBeTruthy()
    const risks = within(section).getByRole('table', { name: 'Risque et coûts' })
    expect(within(risks).getAllByText('Non calculable').length).toBeGreaterThanOrEqual(6)
    // The growth chart keeps a data table for assistive technology.
    expect(
      within(section).getByRole('table', { name: 'Croissance de 100 par portefeuille et par date' })
    ).toBeTruthy()
  })

  it('scores market forecasts per model and horizon and draws the selected PIT and calibration', async () => {
    searchState.current = { forecast: 'market.vol.garch11@21s' }
    apiFetchMock.mockImplementation(answer('demo', () => Promise.resolve(performanceFor('demo'))))
    renderPage()

    const section = await screen.findByRole('region', { name: 'Prévisions de marché' })
    const table = within(section).getByRole('table', { name: 'Prévisions de marché' })
    const reference = within(table).getByRole('row', { name: /M0 référence/ })
    expect(within(reference).getByText('144 (10)')).toBeTruthy()
    expect(within(reference).getByText('78,5 %')).toBeTruthy()
    expect(within(reference).getByText('47,5 % à 93,6 %')).toBeTruthy()
    const abstaining = within(table).getByRole('row', { name: /Momentum relatif/ })
    expect(within(abstaining).getAllByText('Non calculable').length).toBeGreaterThanOrEqual(2)
    expect(within(reference).getByRole('link', { name: 'Voir' }).getAttribute('href')).toBe(
      '/investissements/performance?forecast=market.m0.fhs_shrunk%4021s'
    )

    const detail = within(section).getByRole('region', { name: 'GARCH(1,1) à 21 séances' })
    expect(within(detail).getByText(/p = 0,8/)).toBeTruthy()
    expect(
      within(detail).getByRole('table', { name: 'Histogramme des PIT, GARCH(1,1) à 21 séances' })
    ).toBeTruthy()
    const calibration = within(detail).getByRole('table', {
      name: 'Fiabilité de P(r > 0), GARCH(1,1) à 21 séances',
    })
    expect(within(calibration).getByText('24 % à 76 %')).toBeTruthy()
    expect(within(detail).getByText(/calibration pas encore mesurable/)).toBeTruthy()
  })

  it('lists every trial, gate verdict with its checks, the model history with rollbacks and the regime', async () => {
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(performanceFor('admin'))))
    renderPage()

    const ledger = await screen.findByRole('region', { name: 'Registre de recherche' })
    expect(
      within(ledger).getByText('Essais enregistrés').nextElementSibling?.textContent
    ).toContain('20')
    expect(within(ledger).getByText('18 backtests, 2 essais en observation')).toBeTruthy()
    const registrations = within(ledger).getByRole('table', {
      name: 'Expériences préenregistrées',
    })
    const tsmom = within(registrations).getByRole('row', { name: /Momentum 12 mois à 21 séances/ })
    expect(within(tsmom).getByText('Rejeté')).toBeTruthy()
    expect(within(tsmom).getByText('2 contrôles non remplis')).toBeTruthy()
    expect(within(tsmom).getByText('Pas significativement pire que M0 : non rempli')).toBeTruthy()
    expect(
      within(tsmom).getByText('Test séquentiel par paliers préenregistrés : non rempli')
    ).toBeTruthy()
    expect(within(tsmom).getAllByText('aaaaaaaaaaaa').length).toBeGreaterThanOrEqual(1)
    expect(
      within(ledger).getByText(/Champion de prévision puis Retiré après incident/)
    ).toBeTruthy()
    expect(
      within(ledger).getByText('Régime le plus probable').nextElementSibling?.textContent
    ).toBe('Normal')
    expect(within(ledger).getByText(/3 dimensions sans donnée/)).toBeTruthy()

    const shadow = screen.getByRole('region', { name: 'Le choix bat-il ce qu’il a écarté ?' })
    const threeMonths = within(shadow).getByRole('region', { name: 'À 3 mois' })
    expect(within(threeMonths).getByText('21 sur 32')).toBeTruthy()
    expect(within(threeMonths).getByText('65,6 %')).toBeTruthy()
    expect(within(threeMonths).getByText('48,1 % à 79,8 %')).toBeTruthy()
    expect(within(threeMonths).getByText('p = 0,055')).toBeTruthy()
    expect(within(threeMonths).getByText('1 égalité')).toBeTruthy()
    // Nothing to score before the first year has passed: said, not shown as zero.
    const oneYear = within(shadow).getByRole('region', { name: 'À 1 an' })
    expect(
      within(oneYear).getByText(/Rien à évaluer avant que l’horizon de 1 an soit écoulé/)
    ).toBeTruthy()
    expect(within(shadow).getByText('Non promue')).toBeTruthy()
  })

  it('says so when nothing has run yet: no portfolio, no forecast, no experiment, no regime', async () => {
    const view = performanceFor('admin', {
      evidence: {
        status: 'NO_ALPHA_DEMONSTRATED',
        strategyGate: { status: 'NO_STRATEGY_REGISTERED', registered: 0 },
        forecastStatus: 'NO_FORECAST_IMPROVEMENT',
        level: 'NONE',
        engineOperational: false,
        collectingEvidence: false,
        since: null,
      },
      portfolio: {
        status: 'no_runs',
        computedAt: null,
        fromDate: null,
        toDate: null,
        months: 0,
        sufficiency: 'too_short',
        episodes: 0,
        arms: [],
        growth: [],
      },
      marketForecasts: { windowDays: 365, rows: [] },
      research: {
        trials: { total: 0, byKind: [] },
        evaluations: { total: 0, promote: 0, continue: 0, reject: 0 },
        registrations: [],
        models: [],
        regime: null,
      },
      shadow: {
        decisions: 0,
        scored: 0,
        byKind: [],
        horizons: ['3m', '1y'].map(horizon => ({
          horizon,
          scored: 0,
          selectionConfirmed: 0,
          shadowBetter: 0,
          ties: 0,
          confirmedShare: null,
          meanRealisedDifferenceEur: null,
          meanExAnteMarginEur: null,
          signTestPValue: null,
        })),
      },
    })
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(view)))
    renderPage()

    expect(
      await screen.findByText('Laboratoire de prévision en attente de prévisions')
    ).toBeTruthy()
    expect(screen.getByText(/Aucun portefeuille rejoué pour le moment/)).toBeTruthy()
    expect(screen.getByText('Aucune prévision de marché enregistrée pour le moment.')).toBeTruthy()
    expect(screen.getByText('Aucune expérience préenregistrée pour le moment.')).toBeTruthy()
    expect(screen.getByText('Aucun régime de marché calculé.')).toBeTruthy()
    expect(screen.getByText('Aucun alpha net démontré : aucune stratégie enregistrée')).toBeTruthy()
    expect(
      screen.getByText(/Rien à évaluer avant que l’horizon de 3 mois soit écoulé/)
    ).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'Rendement et rendement actif' })).toBeNull()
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
