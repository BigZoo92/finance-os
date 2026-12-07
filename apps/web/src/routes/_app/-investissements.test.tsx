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
import {
  getDemoExternalInvestmentPositions,
  getDemoExternalInvestmentStatus,
  getDemoExternalInvestmentSummary,
} from '@/features/external-investments/demo-data'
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
  meta: null,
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

const metrics = (
  horizon: string,
  deltaCeEur: number,
  deltaCeStdErrEur: number,
  cvar95Eur: number,
  probLoss: number
) => ({
  horizon,
  meanWealthEur: 71_300 + deltaCeEur,
  certaintyEquivalentEur: 70_700 + deltaCeEur,
  deltaCeEur,
  deltaCeStdErrEur,
  cvar95Eur,
  probLoss,
  probBelowGoal: null,
})

const BUY_SUMMARY = 'Acheter pour 3 500 € de ETF actions monde (PEA).'

/** A candidate's gain under the economic uncertainty (meta engine 2.0). */
const robust = (
  predictive: number,
  lower: number,
  upper: number,
  binding: 'none' | 'minimum_gain' | 'parameters' | 'models' | 'tail' = 'none'
) => ({
  horizon: '1y',
  predictiveDeltaCeEur: predictive,
  lowerEur: lower,
  upperEur: upper,
  worstModel: null,
  robustLowerEur: lower,
  downsideCvar95Eur: -12_900,
  uncertaintyMarginEur: Math.max(0, predictive - lower),
  numericalMarginEur: 11,
  thresholdEur: 20 + Math.max(0, predictive - lower),
  binding,
})

/** The meta engine compared every option of the surplus and of the stablecoin exit. */
const metaView = (): NonNullable<InvestmentsDecisionView['meta']> => ({
  engineVersion: 'meta-engine-2.0.0',
  evidence: {
    level: 'SHADOW',
    alphaTiltApplied: false,
    statement:
      'Aucun avantage prédictif démontré : le cœur suit la politique et la distribution de référence M0.',
  },
  riskAversion: { value: 1.5, source: 'implied_by_policy' },
  horizons: ['3m', '1y'],
  decisionHorizon: '1y',
  scenarioCount: 10_000,
  initialNetWealthEur: 69_080.16,
  plan: {
    metrics: [
      metrics('3m', 12.52, 2.34, -6_375, 0.4589),
      metrics('1y', 105.08, 5.08, -11_642, 0.4144),
    ],
    immediateCostEur: 107.14,
    riskGate: { passed: true, detail: 'CVaR 95 % du plan -11642 € pour une tolérance de -17270 €' },
    robustness: robust(98, 41, 156),
  },
  rule: {
    kind: 'robust',
    quantile: 0.1,
    parameterDraws: 32,
    plausibleModels: [],
    statement:
      'Une action n’est retenue que si son gain dépasse le minimum de 20 € au quantile 10 % de 32 jeux de paramètres plausibles (rendements attendus et volatilités), au-delà de l’erreur de simulation, après frais et impôts, sans aggraver une perte extrême au-delà de la tolérance.',
  },
  abstentions: [],
  doNothing: [metrics('3m', 0, 0, -6_190, 0.4584), metrics('1y', 0, 0, -11_229, 0.4194)],
  resources: [
    {
      resource: 'surplus',
      kind: 'surplus',
      label: 'Excédent investissable',
      accountId: null,
      mandatory: false,
      candidates: [
        {
          id: 'surplus:CORE_PLAN',
          label: 'Plan du cœur',
          kind: 'CORE_PLAN',
          origin: 'wealth_core',
          status: 'selected',
          reason: null,
          feesEur: 11.56,
          taxesEur: 0,
          metrics: [
            metrics('3m', 11.3, 2.53, -6_606, 0.46),
            metrics('1y', 75.04, 5.51, -12_082, 0.418),
          ],
          robustness: robust(71, 26, 117),
        },
        {
          id: 'surplus:KEEP_CASH',
          label: 'Garder l’excédent en liquidités',
          kind: 'KEEP_CASH',
          origin: 'meta',
          status: 'rejected',
          reason: 'moins bon que « Plan du cœur » (0 € contre 75 €)',
          feesEur: 0,
          taxesEur: 0,
          metrics: [metrics('3m', 0, 0, -6_190, 0.4584), metrics('1y', 0, 0, -11_229, 0.4194)],
          robustness: robust(0, 0, 0),
        },
      ],
    },
    {
      resource: 'line:crypto:crypto:JETONX',
      kind: 'line',
      label: 'Jeton X (fictif), Portefeuille crypto',
      accountId: 'crypto',
      mandatory: true,
      candidates: [
        {
          id: 'line:crypto:crypto:JETONX:CORE_ACTION',
          label: MOVE_SUMMARY,
          kind: 'CORE_ACTION',
          origin: 'wealth_core',
          status: 'selected',
          reason: null,
          feesEur: 1.53,
          taxesEur: 0,
          metrics: [
            metrics('3m', -4.4, 0.2, -6_192, 0.4589),
            metrics('1y', -13.9, 0.3, -11_241, 0.42),
          ],
          robustness: robust(-14, -15, -13, 'minimum_gain'),
        },
        {
          id: 'line:crypto:crypto:JETONX:HOLD',
          label: 'Conserver Jeton X (fictif)',
          kind: 'HOLD',
          origin: 'meta',
          status: 'infeasible',
          reason: 'sortie réglementaire obligatoire',
          feesEur: 0,
          taxesEur: 0,
          metrics: [],
          robustness: null,
        },
      ],
    },
  ],
  forecasts: {
    used: 10,
    sources: [
      { instrumentId: 'crypto:JETONX', name: 'Jeton X (fictif)', source: 'class_prior' },
      { instrumentId: 'demo:etf-world', name: 'ETF actions monde', source: 'forecast' },
      {
        instrumentId: 'demo:etf-bonds-eur',
        name: 'ETF obligations zone euro',
        source: 'forecast_short_history',
      },
    ],
  },
  shadowCount: 4,
  issues: ['aucune prévision pour Jeton X (fictif) : hypothèse de classe (stablecoin) utilisée'],
  context: {
    regime: {
      asOf: '2026-09-30',
      mostLikely: 'normal',
      probabilities: [
        { state: 'calm', probability: 0.22 },
        { state: 'normal', probability: 0.64 },
        { state: 'stressed', probability: 0.14 },
      ],
      outOfDistribution: false,
      volatilityScale: 1.04,
    },
    models: [{ modelId: 'market.m0.fhs_shrunk', version: '1' }],
    standings: [
      { modelId: 'market.vol.garch11', horizon: '21s', level: 'SHADOW' },
      { modelId: 'market.vol.garch11', horizon: '63s', level: 'SHADOW' },
    ],
    promotedStrategies: [],
  },
})

/** The decision the meta engine compared: a PEA purchase from the surplus, then the exit. */
const metaReadyView = (mode: 'demo' | 'admin'): InvestmentsDecisionView => {
  const base = readyView(mode)
  return {
    ...base,
    accounts: [
      ...base.accounts,
      {
        accountId: 'pea',
        wrapper: 'PEA',
        displayName: 'PEA',
        venueName: 'Courtier A (fictif)',
        venueStatus: 'authorized',
        executionMode: 'human',
        valueEur: 38_000,
        recommendations: [
          recommendation({
            id: 'ep-10:CONTRIBUTE:pea:etf-world',
            action: 'BUY',
            priority: 40,
            accountId: 'pea',
            wrapper: 'PEA',
            instrument: { id: 'demo:etf-world', name: 'ETF actions monde', isin: null },
            amountEur: 3_500,
            summary: BUY_SUMMARY,
            timing: { mode: 'now', notAfter: '2026-10-08', condition: null },
            expectedImpact: { deltaCeNetEur: 75.04, deltaCeSeEur: 5.51, taxEur: 0, feesEur: 11.56 },
            invalidation: [
              {
                predicate: 'buffer_need_increases',
                description: 'Un besoin de liquidité imprévu avant l’exécution.',
              },
            ],
          }),
        ],
      },
    ],
    meta: metaView(),
  }
}

const STAGED_SUMMARY =
  'Acheter pour 1 167 € de ETF actions monde (PEA), ce mois-ci (premier tiers d’un plan étalé sur 3 mois).'
const ABSTAIN_SUMMARY =
  'Abstention : conserver Action A ce mois-ci. « Réduire Action A » rapporterait +45 € en espérance, mais +20 € seulement dans le cas plausible défavorable.'

/** One recommendation of each kind: rule, model suggestion, abstention (no promoted strategy). */
const kindsView = (): InvestmentsDecisionView => {
  const base = metaReadyView('demo')
  return {
    ...base,
    general: [
      recommendation({
        id: 'ep-10:meta:STAGED_PLAN:surplus:1',
        action: 'BUY',
        priority: 41,
        basis: 'model_informed',
        accountId: null,
        wrapper: 'PEA',
        instrument: { id: 'demo:etf-world', name: 'ETF actions monde', isin: null },
        amountEur: 1_166.67,
        summary: STAGED_SUMMARY,
        timing: { mode: 'staged', notAfter: '2026-10-08', condition: null },
        expectedImpact: {
          deltaCeNetEur: 54.12,
          deltaCeSeEur: 2.1,
          taxEur: 0,
          feesEur: 5.52,
          range: { lowerEur: 13.4, upperEur: 96.8, level: 0.1 },
          robustLowerEur: 13.4,
        },
        alternativesRejected: [
          {
            action: 'Plan du cœur',
            deltaCeNetEur: 71.2,
            reason: 'non robuste (gain minimal 20 €)',
          },
        ],
      }),
      recommendation({
        id: 'ep-10:meta:HOLD:line:cto:stock-a',
        action: 'ABSTAIN',
        priority: 30,
        basis: 'model_informed',
        summary: ABSTAIN_SUMMARY,
        abstentionCode: 'INSUFFICIENT_EVIDENCE',
        timing: { mode: 'on_condition', notAfter: null, condition: 'prochaine revue mensuelle' },
        invalidation: [
          {
            predicate: 'robust_gain_above_threshold',
            description:
              'Revoir si le gain dans le cas plausible défavorable dépasse le gain minimal de 20 € (aujourd’hui +20 €).',
          },
        ],
      }),
    ],
  }
}

describe('Investments advice by kind', () => {
  it('keeps rules, model suggestions, promoted strategies and abstentions apart', async () => {
    apiFetchMock.mockImplementation(respondWith('demo', readyAnswers('demo', kindsView())))
    renderPage(createQueryClient())
    await findVerdict()

    const kinds = screen.getByRole('region', { name: 'Nature des conseils' })
    const rules = within(kinds).getByRole('region', { name: 'Règle du foyer' })
    expect(within(rules).getByText(MOVE_SUMMARY)).toBeTruthy()
    expect(within(rules).getByText(BUY_SUMMARY)).toBeTruthy()
    const model = within(kinds).getByRole('region', { name: 'Suggestion de modèle, expérimentale' })
    expect(within(model).getByText(STAGED_SUMMARY)).toBeTruthy()
    // The gain is a range, never a lone point.
    expect(within(model).getByText(/Gain attendu/).parentElement?.textContent).toMatch(
      /\+54\s€.*de \+13\s€ à \+97\s€/
    )
    const promoted = within(kinds).getByRole('region', { name: 'Stratégie promue' })
    expect(within(promoted).getByText(/Aucune stratégie validée prospectivement/)).toBeTruthy()
    const abstentions = within(kinds).getByRole('region', { name: 'Abstention' })
    expect(within(abstentions).getByText(ABSTAIN_SUMMARY)).toBeTruthy()
    expect(
      within(abstentions).getByText('Raison : Gain non robuste à l’incertitude des paramètres')
    ).toBeTruthy()

    // Each card states its kind, its basis, its range and why it could be wrong.
    const general = screen.getByRole('region', { name: 'Recommandations générales' })
    const staged = within(general).getByRole('article', { name: STAGED_SUMMARY })
    expect(within(staged).getByText('B Suggestion de modèle, expérimentale')).toBeTruthy()
    expect(
      within(staged).getByText(/non validée prospectivement \(prévisions des challengers : E2/)
    ).toBeTruthy()
    expect(within(staged).getByText('Hypothèses clés')).toBeTruthy()
    expect(within(staged).getByText(/Aversion au risque 1,5/)).toBeTruthy()
    expect(within(staged).getByText('Pourquoi ce conseil pourrait être faux')).toBeTruthy()
    expect(within(staged).getByText(/une simulation n’est pas une promesse/)).toBeTruthy()
    expect(within(staged).getByText('Alternatives, dont ne rien faire')).toBeTruthy()
    expect(within(staged).getByText('Ne rien faire')).toBeTruthy()
    const held = within(general).getByRole('article', { name: ABSTAIN_SUMMARY })
    expect(within(held).getByText('D Abstention')).toBeTruthy()
    expect(within(held).getByText(/gain minimal de 20 €/)).toBeTruthy()
    const rule = screen.getByRole('article', { name: MOVE_SUMMARY })
    expect(within(rule).getByText('A Règle du foyer')).toBeTruthy()
    // No alpha or edge claim anywhere on the page without a promoted strategy.
    expect(document.body.textContent).not.toMatch(/alpha|garanti/i)
    expect(document.body.textContent).not.toMatch(/[·;—]/)
  })
})

describe('Investments decision v2: what to do and why it beats the alternatives', () => {
  it('leads with the evidence, the capital available, the plan, the comparison and the gaps', async () => {
    apiFetchMock.mockImplementation(
      respondWith('demo', readyAnswers('demo', metaReadyView('demo')))
    )
    renderPage(createQueryClient())
    await findVerdict()

    const evidence = screen.getByRole('region', { name: 'Niveau de preuve' })
    expect(within(evidence).getByText('E2 Observation prospective')).toBeTruthy()
    // Only a promoted strategy may tilt a plan; a forecast is never called an edge here.
    expect(within(evidence).getByText('Aucune stratégie promue appliquée')).toBeTruthy()
    expect(
      within(evidence).getByText(/Robuste : le gain doit tenir au quantile 10 % de 32 jeux/)
    ).toBeTruthy()
    expect(within(evidence).getByText(/déduite de votre politique/)).toBeTruthy()
    expect(within(evidence).getByText('3 mois et 1 an, décision à 1 an')).toBeTruthy()

    const capital = screen.getByRole('region', { name: 'Capital disponible' })
    expect(within(capital).getAllByRole('term')[0]?.textContent).toBe('Investissable')

    const plan = screen.getByRole('region', { name: 'Ce qu’il faut faire' })
    const now = within(plan).getByRole('list', { name: 'Maintenant' })
    const rows = within(now).getAllByRole('listitem')
    // By priority: the regulatory exit, the sale, then the purchase.
    expect(rows).toHaveLength(3)
    expect(within(rows[0] as HTMLElement).getByText(MOVE_SUMMARY)).toBeTruthy()
    expect(within(rows[1] as HTMLElement).getByText(SELL_SUMMARY)).toBeTruthy()
    const buy = rows[2] as HTMLElement
    expect(within(buy).getByText(BUY_SUMMARY)).toBeTruthy()
    expect(within(buy).getByText('PEA')).toBeTruthy()
    expect(within(buy).getByText('Combien').nextElementSibling?.textContent).toMatch(/^3\s500\s€$/)
    expect(within(buy).getByText('Maintenant, avant le 8 oct. 2026')).toBeTruthy()
    expect(within(buy).getByText(/\+75/)).toBeTruthy()
    // The risk the purchase adds over doing nothing, not the household's whole tail.
    const risk = within(buy).getByText('Risque ajouté à 1 an').nextElementSibling as HTMLElement
    expect(risk.textContent).toMatch(/Pire 5 % [-−]853\s€/)
    expect(within(risk).getByText('41,8 %')).toBeTruthy()
    expect(within(risk).getByText('41,9 %')).toBeTruthy()
    expect(
      within(buy).getByText('Ne plus suivre si : Un besoin de liquidité imprévu avant l’exécution.')
    ).toBeTruthy()
    // The plan list is not a second set of cards: answering stays on the account card.
    expect(within(plan).queryByRole('button', { name: 'Fait' })).toBeNull()

    const comparison = screen.getByRole('region', { name: 'Pourquoi ce plan' })
    expect(within(comparison).getByText(/Gain attendu d’équivalent certain à 1 an/)).toBeTruthy()
    expect(within(comparison).getByText(/une simulation n’est pas une promesse/)).toBeTruthy()
    expect(
      within(comparison).getByRole('table', { name: 'Le plan face à ne rien faire' })
    ).toBeTruthy()
    const surplus = within(comparison).getByRole('table', { name: 'Excédent investissable' })
    const keepCash = within(surplus).getByRole('row', { name: /Garder l’excédent en liquidités/ })
    expect(within(keepCash).getByText('Écarté')).toBeTruthy()
    expect(within(keepCash).getByText(/moins bon que « Plan du cœur »/)).toBeTruthy()
    expect(within(comparison).getByText('Sortie obligatoire')).toBeTruthy()
    const exit = within(comparison).getByRole('table', {
      name: 'Jeton X (fictif), Portefeuille crypto',
    })
    const hold = within(exit).getByRole('row', { name: /Conserver Jeton X/ })
    expect(within(hold).getByText('Impossible')).toBeTruthy()
    expect(within(hold).getAllByText('Non chiffré')).toHaveLength(3)

    const context = within(comparison).getByRole('region', {
      name: 'Sur quoi repose cette décision',
    })
    expect(within(context).getByText('Normal')).toBeTruthy()
    expect(within(context).getByText('M0 référence')).toBeTruthy()
    expect(within(context).getByText('E2 à 21 séances, E2 à 63 séances')).toBeTruthy()
    expect(within(context).getByText('Aucune : aucune prévision n’incline le plan')).toBeTruthy()

    const missing = screen.getByRole('region', { name: 'Données manquantes ou supposées' })
    expect(
      within(missing).getByText('Jeton X (fictif) : hypothèse de classe d’actifs')
    ).toBeTruthy()
    expect(within(missing).getByText(/aucune prévision pour Jeton X/)).toBeTruthy()
    expect(
      within(missing).getByText(
        'ETF obligations zone euro : prévision enregistrée, historique court (1 an)'
      )
    ).toBeTruthy()
    expect(within(missing).getByText('Compte-titres : valeur inconnue')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/[·;—]/)
  })

  it('says when the Wealth Core decided alone, without a comparison', async () => {
    apiFetchMock.mockImplementation(respondWith('admin', readyAnswers('admin')))
    renderPage(createQueryClient())
    await findVerdict()

    const evidence = screen.getByRole('region', { name: 'Niveau de preuve' })
    expect(within(evidence).getByText('E0 Aucune preuve')).toBeTruthy()
    expect(within(evidence).getByText(/Le cœur a décidé seul/)).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Pourquoi ce plan' })).toBeNull()
    const plan = screen.getByRole('region', { name: 'Ce qu’il faut faire' })
    expect(within(plan).queryByText(/Risque ajouté/)).toBeNull()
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

describe('Investments sources without holdings', () => {
  it('says a working source detected no holdings instead of showing nothing', async () => {
    const summary = getDemoExternalInvestmentSummary()
    const status = getDemoExternalInvestmentStatus()
    const emptyBinanceSummary = {
      ...summary,
      status: {
        ...status,
        connections: status.connections.map(connection =>
          connection.provider === 'binance'
            ? { ...connection, status: 'connected', syncMetadata: { rowCounts: { positions: 0 } } }
            : connection
        ),
      },
    }
    const positions = getDemoExternalInvestmentPositions()
    apiFetchMock.mockImplementation(
      respondWith('admin', (path, init) => {
        if (path === '/dashboard/external-investments/summary') {
          return Promise.resolve(emptyBinanceSummary)
        }
        if (path === '/dashboard/external-investments/positions') {
          return Promise.resolve({
            ...positions,
            items: positions.items.filter(position => position.provider !== 'binance'),
          })
        }
        return readyAnswers('admin')(path, init)
      })
    )
    renderPage(createQueryClient())

    expect(
      await screen.findByText('Binance · Connexion opérationnelle · aucun avoir détecté')
    ).toBeTruthy()
    expect(screen.queryByText(/IBKR · Connexion opérationnelle/)).toBeNull()
  })
})
