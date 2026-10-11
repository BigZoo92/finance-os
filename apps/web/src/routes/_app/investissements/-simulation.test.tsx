// @vitest-environment jsdom

import type { SimulationStateDto } from '@finance-os/api-contract/intelligence'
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

import { simulationQueryKeys } from '@/features/simulation/query-options'
import { Route } from './simulation'

afterEach(cleanup)
beforeEach(() => {
  apiFetchMock.mockReset()
})

const STATE_PATH = '/dashboard/simulation/state'
const DECISION_PATH = '/dashboard/intelligence/investments'
const BANNER = 'Simulation : aucun ordre réel n’est jamais envoyé'
const HASH_AWAITING = 'a1'.repeat(32)
const HASH_APPROVED = 'b2'.repeat(32)

const LIMITS: SimulationStateDto['limits'] = {
  maxOrderEur: 2_000,
  maxDailyEur: 5_000,
  maxCollarPct: 0.02,
  maxPriceAgeHours: 72,
  approvalTtlMinutes: 15,
  maxRejections: 3,
  slippageBps: 5,
  feeRate: 0.001,
}

const emptyState: SimulationStateDto = {
  mode: 'admin',
  environment: 'simulation',
  killSwitch: null,
  killSwitchReason: null,
  limits: LIMITS,
  intents: [],
  shadowPositions: [],
}

const intent = (
  overrides: Partial<SimulationStateDto['intents'][number]> &
    Pick<SimulationStateDto['intents'][number], 'id' | 'state' | 'canonicalHash'>
): SimulationStateDto['intents'][number] => ({
  side: 'BUY',
  instrumentId: 'isin:IE00B4L5Y983',
  accountId: 'pea',
  quantity: 5,
  limitPrice: 101,
  notionalEur: 505,
  recommendationId: 'ep-10:BUY:pea:etf',
  createdAt: '2026-10-11T08:00:00.000Z',
  events: [
    { from: null, to: 'PROPOSED', at: '2026-10-11T08:00:00.000Z', reason: null },
    { from: 'PROPOSED', to: 'AWAITING_APPROVAL', at: '2026-10-11T08:00:01.000Z', reason: null },
  ],
  checks: [],
  approvalExpiresAt: null,
  filledQuantity: 0,
  fill: null,
  reconciled: true,
  ...overrides,
})

const adminState: SimulationStateDto = {
  ...emptyState,
  killSwitch: 'ARMED',
  killSwitchReason: 'Essai du simulateur',
  intents: [
    intent({ id: 'int-awaiting', state: 'AWAITING_APPROVAL', canonicalHash: HASH_AWAITING }),
    intent({
      id: 'int-approved',
      state: 'APPROVED',
      canonicalHash: HASH_APPROVED,
      side: 'SELL',
      approvalExpiresAt: '2026-10-11T08:15:00.000Z',
    }),
    intent({
      id: 'int-filled',
      state: 'FILLED',
      canonicalHash: 'c3'.repeat(32),
      filledQuantity: 4,
      fill: { price: 101.0505, feesEur: 0.4, filledAt: '2026-10-11T08:05:00.000Z' },
      reconciled: false,
    }),
    intent({
      id: 'int-rejected',
      state: 'RISK_REJECTED',
      canonicalHash: 'd4'.repeat(32),
      events: [
        { from: null, to: 'PROPOSED', at: '2026-10-11T09:00:00.000Z', reason: null },
        {
          from: 'PROPOSED',
          to: 'RISK_REJECTED',
          at: '2026-10-11T09:00:01.000Z',
          reason: '1 contrôle refusé',
        },
      ],
      checks: [
        { check: 'kill_switch_armed', passed: true, detail: 'coupe-circuit armé' },
        { check: 'venue_authorized', passed: false, detail: 'plateforme unknown' },
      ],
    }),
  ],
  shadowPositions: [{ instrumentId: 'isin:IE00B4L5Y983', quantity: 4, costEur: 404.5 }],
}

const recommendation = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  book: 'core',
  action: 'BUY',
  priority: 10,
  accountId: 'pea',
  wrapper: 'PEA',
  instrument: { id: 'isin:IE00B4L5Y983', name: 'ETF Monde (fictif)', isin: 'IE00B4L5Y983' },
  amountEur: 500,
  sizing: null,
  timing: { mode: 'now', notAfter: null, condition: null },
  priceGuard: { referenceEur: 100, collarPct: 0.01, asOf: '2026-10-10' },
  executionMode: 'human',
  summary: 'Acheter 500 € d’ETF Monde.',
  why: [],
  attribution: [],
  expectedImpact: { deltaCeNetEur: 10, deltaCeSeEur: 1, taxEur: 0, feesEur: 1 },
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

const decision = {
  mode: 'admin',
  status: 'ready',
  accounts: [
    {
      accountId: 'pea',
      wrapper: 'PEA',
      displayName: 'PEA principal',
      venueName: null,
      venueStatus: null,
      executionMode: 'human',
      valueEur: 10_000,
      recommendations: [
        recommendation('ep-10:BUY:pea:etf'),
        recommendation('ep-10:CONTRIBUTE:pea', { action: 'CONTRIBUTE', summary: 'Verser 200 €.' }),
      ],
    },
  ],
  general: [],
}

type Responder = (path: string, init?: RequestInit) => Promise<unknown> | undefined

const respondWith =
  (mode: 'demo' | 'admin', answer: Responder) => (path: string, init?: RequestInit) => {
    if (path === '/auth/me') {
      return Promise.resolve({
        mode,
        user: mode === 'admin' ? { email: 'owner@example.test', displayName: 'Owner' } : null,
      })
    }
    return answer(path, init) ?? Promise.reject(new Error(`Unexpected API call: ${path}`))
  }

const reads =
  (state: SimulationStateDto, onPost: Responder = () => undefined): Responder =>
  (path, init) => {
    if (init?.method === 'POST') return onPost(path, init)
    if (path === STATE_PATH) return Promise.resolve(state)
    if (path === DECISION_PATH) return Promise.resolve(decision)
    return undefined
  }

const createQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })

const renderPage = (queryClient = createQueryClient()) => {
  const Page = Route.options.component as ComponentType
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>
  )
  return queryClient
}

const posts = () =>
  apiFetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')

const postedBody = (index: number): unknown =>
  JSON.parse(String((posts()[index]?.[1] as RequestInit | undefined)?.body))

const readsOf = (path: string) => apiFetchMock.mock.calls.filter(([called]) => called === path)

describe('Simulation page: simulation only, on every state', () => {
  it('says so while the state is loading', async () => {
    apiFetchMock.mockImplementation(
      respondWith('admin', path => (path === STATE_PATH ? new Promise(() => {}) : undefined))
    )
    renderPage()

    expect(await screen.findByText('Chargement de la simulation')).toBeTruthy()
    expect(screen.getByRole('note').textContent).toContain(BANNER)
  })

  it('says so when the state cannot be read, with a retry and no figures', async () => {
    apiFetchMock.mockImplementation(
      respondWith('admin', path =>
        path === STATE_PATH
          ? Promise.reject(
              new ApiRequestError({
                message: 'Database query failed',
                status: 500,
                url: `http://api-internal:3001${path}`,
                path,
              })
            )
          : path === DECISION_PATH
            ? Promise.resolve(decision)
            : undefined
      )
    )
    renderPage()

    expect(await screen.findByText('Simulation indisponible')).toBeTruthy()
    expect(screen.getByText(BANNER)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Ordres simulés' })).toBeNull()
    expect(document.body.textContent).not.toMatch(/api-internal/)
  })

  it('shows the demo state read-only: banner, never armed, limits, no control and no write', async () => {
    apiFetchMock.mockImplementation(respondWith('demo', reads({ ...emptyState, mode: 'demo' })))
    renderPage()

    expect(await screen.findByText('Jamais armé')).toBeTruthy()
    expect(screen.getByText(BANNER)).toBeTruthy()
    expect(screen.getByText(/Démo en lecture seule/)).toBeTruthy()
    expect(screen.getByText('Aucun ordre simulé.')).toBeTruthy()
    expect(screen.getByText('Aucune position simulée.')).toBeTruthy()
    const limits = screen.getByRole('region', { name: 'Limites' })
    expect(within(limits).getByText(/2\s000/)).toBeTruthy()

    expect(screen.queryByRole('form')).toBeNull()
    expect(
      screen.queryByRole('button', { name: /Armer|Couper|Simuler|Proposer|Approuver|Exécuter/ })
    ).toBeNull()
    expect(screen.queryByRole('region', { name: 'Simuler une recommandation' })).toBeNull()
    expect(readsOf(DECISION_PATH)).toHaveLength(0)
    expect(posts()).toHaveLength(0)
  })

  it('treats a demo answer to an admin session as a lost session, never as the owner state', async () => {
    apiFetchMock.mockImplementation(respondWith('admin', reads({ ...emptyState, mode: 'demo' })))
    renderPage()

    expect(await screen.findByText('Simulation indisponible')).toBeTruthy()
    expect(screen.getByText(BANNER)).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Ordres simulés' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Armer|Couper/ })).toBeNull()
  })
})

describe('Simulation page in admin mode', () => {
  it('lists each order with its state, names, audit trail, fills and reconciliation', async () => {
    apiFetchMock.mockImplementation(respondWith('admin', reads(adminState)))
    renderPage()

    const orders = await screen.findByRole('region', { name: 'Ordres simulés' })
    const cards = within(orders).getAllByRole('article')
    expect(cards).toHaveLength(4)
    expect(await within(cards[0] as HTMLElement).findByText('ETF Monde (fictif)')).toBeTruthy()
    expect(
      within(cards[0] as HTMLElement).getByText('En attente de votre approbation')
    ).toBeTruthy()
    expect(within(cards[0] as HTMLElement).getByText('PEA principal')).toBeTruthy()
    expect(within(cards[0] as HTMLElement).getByText('Journal (2)')).toBeTruthy()
    expect(within(cards[1] as HTMLElement).getByText('Vente')).toBeTruthy()
    expect(within(cards[2] as HTMLElement).getByText('Exécuté en simulation')).toBeTruthy()
    expect(within(cards[2] as HTMLElement).getByText('Écart de rapprochement')).toBeTruthy()
    expect(within(cards[2] as HTMLElement).getByText(/Prix simulé/)).toBeTruthy()
    expect(within(cards[2] as HTMLElement).getByText(/Frais/)).toBeTruthy()
    expect(within(cards[1] as HTMLElement).getByText(/^Approuvé jusqu’au /)).toBeTruthy()
    // A refused order says why: the reason in its journal and the blocking check.
    const rejected = cards[3] as HTMLElement
    expect(within(rejected).getByText('Contrôles avant ordre : 1 bloquant')).toBeTruthy()
    expect(within(rejected).getByText('1 contrôle refusé')).toBeTruthy()
    expect(within(rejected).getByText('plateforme unknown')).toBeTruthy()

    const shadow = screen.getByRole('region', { name: 'Portefeuille fictif' })
    expect(within(shadow).getByText('ETF Monde (fictif)')).toBeTruthy()
    expect(screen.getByText('Armé')).toBeTruthy()
    expect(screen.getByText('Raison : Essai du simulateur')).toBeTruthy()
  })

  it('approves an order with its own canonical hash, shown next to the action', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        reads(adminState, path =>
          path.endsWith('/approve')
            ? Promise.resolve({ ok: true, expiresAt: '2026-10-11T08:15:00.000Z', requestId: 'r' })
            : undefined
        )
      )
    )
    const queryClient = renderPage()

    const orders = await screen.findByRole('region', { name: 'Ordres simulés' })
    const awaiting = within(orders).getAllByRole('article')[0] as HTMLElement
    expect(within(awaiting).getByText(HASH_AWAITING)).toBeTruthy()
    // Only the order awaiting approval can be approved, only the approved one executed.
    expect(
      within(orders).getAllByRole('button', { name: 'Approuver l’ordre simulé' })
    ).toHaveLength(1)
    expect(within(orders).getAllByRole('button', { name: 'Exécuter en simulation' })).toHaveLength(
      1
    )

    fireEvent.click(within(awaiting).getByRole('button', { name: 'Approuver l’ordre simulé' }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.[0]).toBe('/dashboard/simulation/intents/int-awaiting/approve')
    expect(postedBody(0)).toEqual({ challengeHash: HASH_AWAITING })
    await waitFor(() => expect(readsOf(STATE_PATH).length).toBeGreaterThanOrEqual(2))
    expect(queryClient.getQueryState(simulationQueryKeys.state('admin'))?.status).toBe('success')
  })

  it('executes an approved order in the simulator only', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        reads(adminState, path =>
          path.endsWith('/execute')
            ? Promise.resolve({ ok: true, state: 'FILLED', requestId: 'r' })
            : undefined
        )
      )
    )
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Exécuter en simulation' }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]).toEqual([
      '/dashboard/simulation/intents/int-approved/execute',
      { method: 'POST' },
    ])
    await waitFor(() => expect(readsOf(STATE_PATH).length).toBeGreaterThanOrEqual(2))
  })

  it('arms or trips the kill switch only with a reason', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        reads(emptyState, path =>
          path === '/dashboard/simulation/kill-switch'
            ? Promise.resolve({ ok: true, state: 'ARMED', requestId: 'r' })
            : undefined
        )
      )
    )
    renderPage()

    const panel = await screen.findByRole('region', { name: 'Coupe-circuit' })
    expect(await within(panel).findByText('Jamais armé')).toBeTruthy()
    // Tripping a switch that was never armed stays possible; arming needs a reason.
    fireEvent.click(within(panel).getByRole('button', { name: 'Armer' }))
    expect(within(panel).getByText('La raison compte de 3 à 280 caractères.')).toBeTruthy()
    expect(posts()).toHaveLength(0)

    fireEvent.change(within(panel).getByLabelText('Raison (obligatoire)'), {
      target: { value: '  Essai du simulateur ' },
    })
    fireEvent.click(within(panel).getByRole('button', { name: 'Armer' }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.[0]).toBe('/dashboard/simulation/kill-switch')
    expect(postedBody(0)).toEqual({ state: 'ARMED', reason: 'Essai du simulateur' })
    expect(await within(panel).findByText('Coupe-circuit armé')).toBeTruthy()
    await waitFor(() => expect(readsOf(STATE_PATH).length).toBeGreaterThanOrEqual(2))
  })

  it('proposes an order from an eligible recommendation and shows its hash and checks', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        reads(emptyState, path =>
          path === '/dashboard/simulation/intents'
            ? Promise.resolve({
                ok: true,
                intentId: 'int-new',
                state: 'RISK_REJECTED',
                canonicalHash: 'd4'.repeat(32),
                checks: [
                  {
                    check: 'kill_switch_armed',
                    passed: false,
                    detail: 'coupe-circuit jamais armé',
                  },
                  {
                    check: 'order_limit',
                    passed: true,
                    detail: '505 EUR pour un plafond de 2000 EUR',
                  },
                ],
                requestId: 'r',
              })
            : undefined
        )
      )
    )
    renderPage()

    const panel = await screen.findByRole('region', { name: 'Simuler une recommandation' })
    // A contribution is not an order: only the buy is offered.
    const offered = await within(panel).findAllByRole('button', { name: /^Simuler/ })
    expect(offered).toHaveLength(1)
    fireEvent.click(offered[0] as HTMLElement)

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(postedBody(0)).toEqual({ recommendationId: 'ep-10:BUY:pea:etf' })
    expect(await within(panel).findByText('d4'.repeat(32))).toBeTruthy()
    expect(within(panel).getByText('Coupe-circuit armé : bloquant')).toBeTruthy()
    expect(within(panel).getByText('coupe-circuit jamais armé')).toBeTruthy()
    expect(within(panel).getByText('Plafond par ordre : validé')).toBeTruthy()
  })

  it('explains a refused proposal typed by identifier', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        reads(emptyState, path =>
          path === '/dashboard/simulation/intents'
            ? Promise.reject(
                new ApiRequestError({
                  message: 'HTTP 400',
                  status: 400,
                  code: 'NOT_AN_ORDER',
                  url: `http://api-internal:3001${path}`,
                  path,
                })
              )
            : undefined
        )
      )
    )
    renderPage()

    const form = await screen.findByRole('form', { name: 'Simuler par identifiant' })
    fireEvent.click(within(form).getByRole('button', { name: 'Proposer' }))
    expect(screen.getByText('Indiquez l’identifiant d’une recommandation.')).toBeTruthy()
    expect(posts()).toHaveLength(0)

    fireEvent.change(within(form).getByLabelText('Identifiant de recommandation'), {
      target: { value: ' ep-10:CONTRIBUTE:pea ' },
    })
    fireEvent.click(within(form).getByRole('button', { name: 'Proposer' }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(postedBody(0)).toEqual({ recommendationId: 'ep-10:CONTRIBUTE:pea' })
    expect(
      await screen.findByText(
        'Cette recommandation ne correspond à aucun ordre (ni achat ni vente).'
      )
    ).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/api-internal/)
  })
})
