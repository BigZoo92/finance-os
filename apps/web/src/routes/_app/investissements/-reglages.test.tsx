// @vitest-environment jsdom

import type {
  DecisionSettingsDto,
  HeldInstrumentListDto,
} from '@finance-os/api-contract/intelligence'
import {
  dehydrate,
  environmentManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
    search: _search,
    ...props
  }: ComponentProps<'a'> & { to?: string; search?: unknown; children?: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))

import { intelligenceQueryKeys } from '@/features/intelligence/query-options'
import { Route } from './reglages'

const initialIsServer = environmentManager.isServer()

afterEach(() => {
  cleanup()
  environmentManager.setIsServer(() => initialIsServer)
})

beforeEach(() => {
  apiFetchMock.mockReset()
})

const SETTINGS_PATH = '/dashboard/intelligence/settings'
const INSTRUMENTS_PATH = '/dashboard/intelligence/instruments'
const ETF_NAME = 'ETF Monde (fictif)'
const ETF_ID = 'isin:IE00B4L5Y983'

const settingsFor = (
  mode: 'demo' | 'admin',
  overrides: Partial<DecisionSettingsDto> = {}
): DecisionSettingsDto => ({
  mode,
  household: {
    effectiveFrom: '2026-01-01',
    declaredBy: 'owner',
    essentialMonthlySpendEur: 2_200,
    monthlyNetIncomeEur: null,
    incomeStability: 'stable',
    bufferMonthsOverride: null,
    riskTolerance: null,
    maxDrawdownTolerance: null,
    marginalTaxRate: 0.3,
    taxParts: 1,
    lepEligible: false,
  },
  policy: {
    coreTargets: { equity: 0.6, bond: 0.3, money_market: 0.1 },
    bands: { equity: 0.05, bond: 0.05, money_market: 0.05 },
    singleLineCap: 0.1,
    singleLineBand: 0.02,
    cryptoCap: 0.05,
    satelliteCap: 0,
    minActionGainEur: 20,
    rationale: 'Politique par défaut, pas encore validée par le propriétaire.',
    effectiveFrom: null,
    approvedBy: 'seed',
  },
  ...overrides,
})

const instrumentsFor = (
  mode: 'demo' | 'admin',
  items?: HeldInstrumentListDto['items']
): HeldInstrumentListDto => ({
  mode,
  items: items ?? [
    {
      instrumentId: ETF_ID,
      name: ETF_NAME,
      isin: 'IE00B4L5Y983',
      kind: 'etf',
      assetClass: 'unclassified',
      isBroadIndex: false,
      peaEligible: null,
      source: 'inferred',
      accountIds: ['cto'],
    },
    {
      instrumentId: 'isin:FR0000000001',
      name: 'Action B (fictive)',
      isin: 'FR0000000001',
      kind: 'equity',
      assetClass: 'equity',
      isBroadIndex: false,
      peaEligible: true,
      source: 'owner',
      accountIds: ['cto', 'pea'],
    },
  ],
})

const failure = (path: string, status = 500) =>
  new ApiRequestError({
    message: 'Database query failed',
    status,
    code: 'DATABASE_ERROR',
    url: `http://api-internal:3001${path}`,
    path,
    bodyPreview: '{"code":"DATABASE_ERROR"}',
  })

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

const readAnswers =
  (
    settings: DecisionSettingsDto,
    instruments: HeldInstrumentListDto,
    onPost: Responder = () => undefined
  ): Responder =>
  (path, init) => {
    if (init?.method === 'POST') return onPost(path, init)
    if (path === SETTINGS_PATH) return Promise.resolve(settings)
    if (path === INSTRUMENTS_PATH) return Promise.resolve(instruments)
    return undefined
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

const runLoader = (queryClient: QueryClient) =>
  (
    Route.options.loader as unknown as (match: {
      context: { queryClient: QueryClient }
    }) => Promise<unknown>
  )({ context: { queryClient } })

const posts = () =>
  apiFetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')

const postedBody = (index: number): unknown =>
  JSON.parse(String((posts()[index]?.[1] as RequestInit | undefined)?.body))

const readsOf = (path: string) => apiFetchMock.mock.calls.filter(([called]) => called === path)

const section = (name: RegExp) => screen.getByRole('region', { name })

const ok = () => Promise.resolve({ ok: true, requestId: 'req-1', profileVersionId: 7 })

describe('Decision settings in demo mode', () => {
  it('shows the settings and instruments read-only, explains why, and never posts', async () => {
    const demo = settingsFor('demo')
    const approved: DecisionSettingsDto = {
      ...demo,
      policy: demo.policy && { ...demo.policy, approvedBy: 'owner', effectiveFrom: '2026-01-01' },
    }
    apiFetchMock.mockImplementation(
      respondWith('demo', readAnswers(approved, instrumentsFor('demo')))
    )
    renderPage(createQueryClient())

    expect(await screen.findByText('Déclaré le 1 janv. 2026')).toBeTruthy()
    expect(screen.getByText('Validée par vous le 1 janv. 2026')).toBeTruthy()
    expect(await screen.findByText(ETF_NAME)).toBeTruthy()
    expect(screen.getByText(/Démo en lecture seule/)).toBeTruthy()

    expect(screen.queryByRole('button', { name: /Déclarer/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Valider/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Classer/ })).toBeNull()
    expect(screen.queryByRole('form')).toBeNull()
    expect(posts()).toHaveLength(0)
  })
})

describe('Decision settings in admin mode', () => {
  it('shows what each value changes, the default policy as not approved and unclassified lines first', async () => {
    apiFetchMock.mockImplementation(
      respondWith('admin', readAnswers(settingsFor('admin'), instrumentsFor('admin')))
    )
    renderPage(createQueryClient())

    const household = await screen.findByRole('region', { name: /Foyer/ })
    expect(await within(household).findByText(/Fixe le tampon de sécurité/)).toBeTruthy()
    expect(within(household).getByText('Automatique')).toBeTruthy()
    expect(
      within(household).getByText('Enregistré, pas encore utilisé par la décision.')
    ).toBeTruthy()

    const policy = section(/Politique d’investissement/)
    expect(within(policy).getByText('Politique par défaut, non validée')).toBeTruthy()
    expect(
      within(policy).getByText('Aucune stratégie satellite n’a encore fait ses preuves.')
    ).toBeTruthy()
    expect(within(policy).getByText('toléré jusqu’à 12 %')).toBeTruthy()

    const instruments = await screen.findByRole('region', { name: /Instruments détenus/ })
    expect(within(instruments).getByText('1 non classé')).toBeTruthy()
    const rows = within(instruments).getAllByRole('listitem')
    expect(within(rows[0] as HTMLElement).getByText(ETF_NAME)).toBeTruthy()
    expect(within(rows[0] as HTMLElement).getByText('Non classé')).toBeTruthy()
    expect(within(rows[0] as HTMLElement).getByText('Éligibilité PEA inconnue')).toBeTruthy()
    expect(within(rows[0] as HTMLElement).getByText('Source : Déduit du type')).toBeTruthy()
    expect(within(rows[1] as HTMLElement).getByText('Source : Déclaré par vous')).toBeTruthy()
    expect(within(rows[1] as HTMLElement).getByText('2 comptes')).toBeTruthy()
  })

  it('declares a first household version after validation, then refreshes settings, instruments and decision', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        readAnswers(settingsFor('admin', { household: null }), instrumentsFor('admin'), path =>
          path === `${SETTINGS_PATH}/household`
            ? ok()
            : path === '/dashboard/intelligence/cycle'
              ? Promise.resolve({ ok: true, requestId: 'req', status: 'unchanged', episodeId: 'e' })
              : undefined
        )
      )
    )
    const queryClient = createQueryClient()
    queryClient.setQueryData(intelligenceQueryKeys.investments('admin'), { mode: 'admin' })
    renderPage(queryClient)

    const household = await screen.findByRole('region', { name: /Foyer/ })
    expect(await within(household).findByText('Non déclaré')).toBeTruthy()
    expect(within(household).getByText(/la décision s’abstient sur la liquidité/)).toBeTruthy()

    fireEvent.click(within(household).getByRole('button', { name: 'Déclarer le foyer' }))
    const form = within(household).getByRole('form', { name: 'Nouvelle version du foyer' })
    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer la version' }))

    expect(within(form).getByRole('alert').textContent).toBe('Corrigez les champs signalés.')
    expect(
      within(form).getByText('Indiquez vos dépenses essentielles mensuelles (montant positif).')
    ).toBeTruthy()
    expect(within(form).getByText('Choisissez la stabilité de vos revenus.')).toBeTruthy()
    expect(
      within(form).getByLabelText('Dépenses essentielles par mois').getAttribute('aria-invalid')
    ).toBe('true')
    expect(posts()).toHaveLength(0)

    fireEvent.change(within(form).getByLabelText('Dépenses essentielles par mois'), {
      target: { value: '2 400' },
    })
    fireEvent.click(within(form).getByRole('radio', { name: 'Irréguliers' }))
    fireEvent.click(within(form).getByRole('radio', { name: 'Oui' }))
    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer la version' }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.[0]).toBe(`${SETTINGS_PATH}/household`)
    expect(postedBody(0)).toEqual({
      essentialMonthlySpendEur: 2400,
      monthlyNetIncomeEur: null,
      incomeStability: 'irregular',
      bufferMonthsOverride: null,
      riskTolerance: null,
      maxDrawdownTolerance: null,
      marginalTaxRate: null,
      taxParts: null,
      lepEligible: true,
    })

    expect(
      await within(household).findByText(
        'Nouvelle version du foyer enregistrée. Elle s’applique à partir du prochain cycle de décision.'
      )
    ).toBeTruthy()
    await waitFor(() => expect(readsOf(SETTINGS_PATH).length).toBeGreaterThanOrEqual(2))
    await waitFor(() => expect(readsOf(INSTRUMENTS_PATH).length).toBeGreaterThanOrEqual(2))
    expect(
      queryClient.getQueryState(intelligenceQueryKeys.investments('admin'))?.isInvalidated
    ).toBe(true)

    fireEvent.click(within(household).getByRole('button', { name: 'Lancer un cycle' }))
    expect(
      await within(household).findByText(
        'Rien n’a changé depuis la dernière décision : aucun nouvel épisode'
      )
    ).toBeTruthy()
    expect(posts()[1]).toEqual([
      '/dashboard/intelligence/cycle',
      { method: 'POST', body: JSON.stringify({ cadence: 'manual' }) },
    ])
    expect(
      within(household).getByRole('link', { name: 'Voir la décision' }).getAttribute('href')
    ).toBe('/investissements')
  })

  it('refuses a policy whose targets do not total 100 %, then approves it as ratios', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        readAnswers(settingsFor('admin'), instrumentsFor('admin'), path =>
          path === `${SETTINGS_PATH}/policy`
            ? Promise.resolve({ ok: true, requestId: 'req', policyVersionId: 3 })
            : undefined
        )
      )
    )
    renderPage(createQueryClient())

    const policy = await screen.findByRole('region', { name: /Politique d’investissement/ })
    fireEvent.click(await within(policy).findByRole('button', { name: 'Valider une politique' }))
    const form = within(policy).getByRole('form', { name: 'Nouvelle politique' })
    expect(within(form).getByText('Total : 100 %')).toBeTruthy()

    fireEvent.change(within(form).getByLabelText('Cible Actions'), { target: { value: '70' } })
    expect(within(form).getByText('Total : 110 %, il doit faire 100 %')).toBeTruthy()
    fireEvent.change(within(form).getByLabelText('Justification'), {
      target: { value: 'Horizon long, revenus stables.' },
    })
    fireEvent.click(within(form).getByRole('button', { name: 'Valider la politique' }))

    expect(within(form).getByText('Les cibles du socle doivent totaliser 100 %.')).toBeTruthy()
    expect(posts()).toHaveLength(0)

    fireEvent.change(within(form).getByLabelText('Cible Actions'), { target: { value: '55' } })
    fireEvent.change(within(form).getByLabelText('Cible Fonds en euros'), {
      target: { value: '5' },
    })
    fireEvent.change(within(form).getByLabelText('Budget crypto'), { target: { value: '2,5' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Valider la politique' }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.[0]).toBe(`${SETTINGS_PATH}/policy`)
    expect(postedBody(0)).toEqual({
      coreTargets: { equity: 0.55, bond: 0.3, money_market: 0.1, euro_fund: 0.05 },
      bands: { equity: 0.05, bond: 0.05, money_market: 0.05 },
      singleLineCap: 0.1,
      singleLineBand: 0.02,
      cryptoCap: 0.025,
      satelliteCap: 0,
      minActionGainEur: 20,
      rationale: 'Horizon long, revenus stables.',
    })
    expect(
      await within(policy).findByText(
        'Nouvelle politique validée. Elle s’applique à partir du prochain cycle de décision.'
      )
    ).toBeTruthy()
  })

  it('classifies an unclassified line with its class, broad index flag and PEA eligibility', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        readAnswers(settingsFor('admin'), instrumentsFor('admin'), path =>
          path.startsWith(`${INSTRUMENTS_PATH}/`)
            ? Promise.resolve({ ok: true, requestId: 'req', classificationId: 9 })
            : undefined
        )
      )
    )
    const queryClient = createQueryClient()
    queryClient.setQueryData(intelligenceQueryKeys.episodes(12, 'admin'), { mode: 'admin' })
    renderPage(queryClient)

    const instruments = await screen.findByRole('region', { name: /Instruments détenus/ })
    await within(instruments).findByText(ETF_NAME)
    fireEvent.click(within(instruments).getByRole('button', { name: `Classer ${ETF_NAME}` }))
    const form = within(instruments).getByRole('form', { name: `Classer ${ETF_NAME}` })

    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer la classification' }))
    expect(within(form).getByText('Choisissez une classe d’actifs.')).toBeTruthy()
    expect(posts()).toHaveLength(0)

    // Radix keeps a native select in sync inside a form; it drives the same value change.
    const nativeSelect = form.querySelector('select')
    if (!nativeSelect) throw new Error('No native select in the classification form')
    fireEvent.change(nativeSelect, { target: { value: 'equity' } })
    fireEvent.click(within(form).getByRole('radio', { name: 'Oui' }))
    fireEvent.click(within(form).getByRole('radio', { name: 'Éligible' }))
    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer la classification' }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.[0]).toBe(`${INSTRUMENTS_PATH}/${encodeURIComponent(ETF_ID)}/classification`)
    expect(postedBody(0)).toEqual({ assetClass: 'equity', isBroadIndex: true, peaEligible: true })
    expect(
      await within(instruments).findByText(
        'Classification enregistrée. Elle s’applique à partir du prochain cycle de décision.'
      )
    ).toBeTruthy()
    await waitFor(() => expect(readsOf(INSTRUMENTS_PATH).length).toBeGreaterThanOrEqual(2))
    expect(
      queryClient.getQueryState(intelligenceQueryKeys.episodes(12, 'admin'))?.isInvalidated
    ).toBe(true)
  })

  it('says when the API refuses a classification, without internal details', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        readAnswers(settingsFor('admin'), instrumentsFor('admin'), path =>
          path.startsWith(`${INSTRUMENTS_PATH}/`) ? Promise.reject(failure(path, 404)) : undefined
        )
      )
    )
    renderPage(createQueryClient())

    const instruments = await screen.findByRole('region', { name: /Instruments détenus/ })
    await within(instruments).findByText('Action B (fictive)')
    fireEvent.click(
      within(instruments).getByRole('button', { name: 'Reclasser Action B (fictive)' })
    )
    const form = within(instruments).getByRole('form', { name: 'Classer Action B (fictive)' })
    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer la classification' }))

    expect(
      await within(form).findByText('Instrument introuvable. Actualisez la liste.')
    ).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/api-internal|DATABASE_ERROR/)
  })

  it('shows an empty instrument list as such', async () => {
    apiFetchMock.mockImplementation(
      respondWith('admin', readAnswers(settingsFor('admin'), instrumentsFor('admin', [])))
    )
    renderPage(createQueryClient())

    expect(await screen.findByText('Aucun instrument détenu.')).toBeTruthy()
    expect(screen.queryByText('Tous classés')).toBeNull()
  })

  it('renders failed reads as unavailable with a retry, never demo values', async () => {
    apiFetchMock.mockImplementation(
      respondWith('admin', path =>
        path.startsWith('/dashboard/intelligence') ? Promise.reject(failure(path)) : undefined
      )
    )
    const queryClient = createQueryClient()
    await expect(runLoader(queryClient)).resolves.toBeUndefined()

    renderPage(queryClient)

    expect(await screen.findByText('Foyer indisponible')).toBeTruthy()
    expect(await screen.findByText('Politique indisponible')).toBeTruthy()
    expect(await screen.findByText('Instruments indisponibles')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Réessayer' })).toHaveLength(3)
    expect(screen.queryByRole('button', { name: /Déclarer|Valider|Classer/ })).toBeNull()
    expect(screen.queryByText(/Démo/)).toBeNull()
    expect(document.body.textContent).not.toMatch(/api-internal/)
  })

  it('refuses demo settings answered to the admin session', async () => {
    apiFetchMock.mockImplementation(
      respondWith('admin', readAnswers(settingsFor('demo'), instrumentsFor('demo')))
    )
    renderPage(createQueryClient())

    expect(await screen.findByText('Foyer indisponible')).toBeTruthy()
    expect(await screen.findByText('Instruments indisponibles')).toBeTruthy()
    expect(screen.queryByText('Déclaré le 1 janv. 2026')).toBeNull()
    expect(screen.queryByText(ETF_NAME)).toBeNull()
  })

  it('never dehydrates a failed settings read on the server', async () => {
    environmentManager.setIsServer(() => true)
    apiFetchMock.mockImplementation(
      respondWith('admin', path =>
        path === SETTINGS_PATH
          ? Promise.reject(failure(path))
          : readAnswers(settingsFor('admin'), instrumentsFor('admin'))(path)
      )
    )
    const queryClient = createQueryClient()

    await expect(runLoader(queryClient)).resolves.toBeUndefined()

    const dehydrated = dehydrate(queryClient, { shouldDehydrateQuery: () => true })
    expect(dehydrated.queries.some(query => query.state.status === 'error')).toBe(false)
    expect(JSON.stringify(dehydrated)).not.toMatch(/api-internal|DATABASE_ERROR/)
    expect(queryClient.getQueryData(intelligenceQueryKeys.instruments('admin'))).toEqual(
      instrumentsFor('admin')
    )
  })
})
