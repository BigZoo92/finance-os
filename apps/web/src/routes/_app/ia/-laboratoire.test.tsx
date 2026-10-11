// @vitest-environment jsdom

import type { LabViewDto } from '@finance-os/api-contract/intelligence'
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

import { intelligenceQueryKeys } from '@/features/intelligence/query-options'
import { Route } from './laboratoire'

const ISOLATION =
  'Le laboratoire n’influence aucune décision du cœur : ses idées sont notées, jamais exécutées.'
const LAB_PATH = '/dashboard/intelligence/lab'

beforeEach(() => {
  apiFetchMock.mockReset()
  // Only the clock is faked: "today" decides which hypotheses can be resolved.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-11T10:00:00.000Z'))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const labFor = (mode: 'demo' | 'admin'): LabViewDto => ({
  mode,
  isolation: ISOLATION,
  hypotheses: [
    {
      hypothesisId: 'h-due',
      version: 1,
      title: 'Taux du Livret A',
      statement: 'Le taux baisse à la prochaine révision.',
      falsification: 'Le taux publié est égal ou supérieur.',
      status: 'testing',
      probability: 0.7,
      resolvesOn: '2026-08-01',
      outcome: null,
      brier: null,
    },
    {
      hypothesisId: 'h-later',
      version: 1,
      title: 'Stablecoin USDX',
      statement: 'L’émetteur obtient une autorisation avant la fin de la période transitoire.',
      falsification: 'Le registre ne liste toujours pas USDX à la date limite.',
      status: 'testing',
      probability: 0.2,
      resolvesOn: '2026-12-31',
      outcome: null,
      brier: null,
    },
    {
      hypothesisId: 'h-done',
      version: 2,
      title: 'Frais de garde',
      statement: 'Le courtier supprime ses frais de garde.',
      falsification: 'Les frais restent au barème.',
      status: 'supported',
      probability: 0.6,
      resolvesOn: '2026-06-30',
      outcome: true,
      brier: 0.16,
    },
  ],
  calibration: { resolved: 1, meanBrier: 0.16, referenceBrier: 0.25 },
  theses: [
    {
      thesisId: 't1',
      version: 1,
      book: 'research',
      subject: 'Plateformes crypto',
      claim: 'La concentration des plateformes autorisées réduit les frais.',
      assumptions: ['Les autorisations se poursuivent.'],
      invalidation: ['Moins de trois plateformes autorisées.'],
      catalysts: [{ date: '2026-12-31', label: 'Fin de la période transitoire' }],
      evidenceFor: ['Deux plateformes autorisées ce trimestre.'],
      evidenceAgainst: ['Les frais n’ont pas baissé.'],
      status: 'ACTIVE',
      reviewBy: '2027-01-15',
    },
  ],
  opportunities: [
    {
      id: 'o1',
      detectedAt: '2026-10-01T06:00:00.000Z',
      scanner: 'core_candidates',
      subject: 'Action B',
      disposition: 'discarded',
      reason: 'Gain estimé sous le seuil de 20 €.',
    },
  ],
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

const reads =
  (lab: LabViewDto, onPost: Responder = () => undefined): Responder =>
  (path, init) => {
    if (init?.method === 'POST') return onPost(path, init)
    if (path === LAB_PATH) return Promise.resolve(lab)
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

const hypothesisCard = (title: string) => screen.getByRole('article', { name: title })

describe('Research lab in demo mode', () => {
  it('states its isolation first and shows hypotheses, calibration, theses and opportunities read-only', async () => {
    apiFetchMock.mockImplementation(respondWith('demo', reads(labFor('demo'))))
    renderPage()

    expect(await screen.findByText(ISOLATION)).toBeTruthy()
    expect(screen.getByRole('note').textContent).toBe(ISOLATION)

    const due = hypothesisCard('Taux du Livret A')
    expect(within(due).getByText('70 %')).toBeTruthy()
    expect(within(due).getByText('1 août 2026')).toBeTruthy()
    expect(within(due).getByText('En test')).toBeTruthy()
    expect(within(due).getByText('En attente')).toBeTruthy()
    expect(within(due).getByText('Non noté')).toBeTruthy()
    const done = hypothesisCard('Frais de garde')
    expect(within(done).getByText('Confirmée')).toBeTruthy()
    expect(within(done).getByText('Réalisé')).toBeTruthy()
    expect(within(done).getByText('0,16')).toBeTruthy()

    const calibration = screen.getByRole('region', { name: 'Calibration' })
    expect(within(calibration).getByText('Brier moyen').nextElementSibling?.textContent).toBe(
      '0,16'
    )
    expect(within(calibration).getByText('Référence (50 %)').nextElementSibling?.textContent).toBe(
      '0,25'
    )

    const thesis = screen.getByRole('article', { name: 'Plateformes crypto' })
    for (const text of [
      'Les autorisations se poursuivent.',
      'Moins de trois plateformes autorisées.',
      'Deux plateformes autorisées ce trimestre.',
      'Les frais n’ont pas baissé.',
      'Fin de la période transitoire',
      'Active',
      'Recherche',
    ]) {
      expect(within(thesis).getByText(text)).toBeTruthy()
    }

    const opportunities = screen.getByRole('region', { name: 'Journal des opportunités' })
    expect(within(opportunities).getByText('Gain estimé sous le seuil de 20 €.')).toBeTruthy()
    expect(within(opportunities).getByText('Écartée')).toBeTruthy()
    expect(within(opportunities).getByText('Candidats du cœur')).toBeTruthy()

    expect(screen.getByText(/Démo en lecture seule/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Résoudre|Nouvelle/ })).toBeNull()
    expect(screen.queryByRole('form')).toBeNull()
    expect(posts()).toHaveLength(0)
  })
})

describe('Research lab in admin mode', () => {
  it('offers a resolution only once the date has come, then sends it and refreshes the lab only', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        reads(labFor('admin'), path =>
          path === `${LAB_PATH}/hypotheses/h-due/resolution`
            ? Promise.resolve({ ok: true, brier: 0.09, requestId: 'r' })
            : undefined
        )
      )
    )
    const queryClient = createQueryClient()
    queryClient.setQueryData(intelligenceQueryKeys.investments('admin'), { mode: 'admin' })
    renderPage(queryClient)

    await screen.findByText(ISOLATION)
    expect(
      within(hypothesisCard('Stablecoin USDX')).queryByRole('button', { name: /Résoudre/ })
    ).toBeNull()
    expect(
      within(hypothesisCard('Frais de garde')).queryByRole('button', { name: /Résoudre/ })
    ).toBeNull()

    const due = hypothesisCard('Taux du Livret A')
    fireEvent.click(within(due).getByRole('button', { name: 'Résoudre Taux du Livret A' }))
    const form = within(due).getByRole('form', { name: 'Résoudre Taux du Livret A' })
    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer la résolution' }))
    expect(within(form).getByText('Indiquez si l’énoncé s’est réalisé.')).toBeTruthy()
    expect(posts()).toHaveLength(0)

    fireEvent.click(within(form).getByRole('radio', { name: 'Réalisé' }))
    fireEvent.change(within(form).getByLabelText('Preuve'), {
      target: { value: 'Taux publié le 1er août.' },
    })
    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer la résolution' }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(postedBody(0)).toEqual({ occurred: true, evidence: 'Taux publié le 1er août.' })
    expect(await within(due).findByText('Résolution enregistrée')).toBeTruthy()
    await waitFor(() => expect(readsOf(LAB_PATH).length).toBeGreaterThanOrEqual(2))
    // The lab never changes a decision: the decision read is left alone.
    expect(
      queryClient.getQueryState(intelligenceQueryKeys.investments('admin'))?.isInvalidated
    ).toBe(false)
  })

  it('says when the API finds the resolution too early', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        reads(labFor('admin'), path =>
          path.endsWith('/resolution')
            ? Promise.reject(
                new ApiRequestError({
                  message: 'HTTP 409',
                  status: 409,
                  code: 'TOO_EARLY',
                  url: `http://api-internal:3001${path}`,
                  path,
                })
              )
            : undefined
        )
      )
    )
    renderPage()

    await screen.findByText(ISOLATION)
    const due = hypothesisCard('Taux du Livret A')
    fireEvent.click(within(due).getByRole('button', { name: 'Résoudre Taux du Livret A' }))
    const form = within(due).getByRole('form', { name: 'Résoudre Taux du Livret A' })
    fireEvent.click(within(form).getByRole('radio', { name: 'Non réalisé' }))
    fireEvent.change(within(form).getByLabelText('Preuve'), { target: { value: 'Inchangé.' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer la résolution' }))

    expect(
      await within(form).findByText('Trop tôt : la date de résolution n’est pas encore arrivée.')
    ).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/api-internal/)
  })

  it('registers a hypothesis after validation, with the probability as a ratio', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        reads(labFor('admin'), path =>
          path === `${LAB_PATH}/hypotheses`
            ? Promise.resolve({ ok: true, hypothesisId: 'h-new', requestId: 'r' })
            : undefined
        )
      )
    )
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Nouvelle hypothèse' }))
    const form = screen.getByRole('form', { name: 'Nouvelle hypothèse' })
    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer l’hypothèse' }))
    expect(within(form).getByText('Corrigez les champs signalés.')).toBeTruthy()
    expect(within(form).getByLabelText('Titre').getAttribute('aria-invalid')).toBe('true')
    expect(posts()).toHaveLength(0)

    fireEvent.change(within(form).getByLabelText('Titre'), { target: { value: 'Taux directeur' } })
    fireEvent.change(within(form).getByLabelText('Énoncé'), {
      target: { value: 'La banque centrale baisse son taux en décembre.' },
    })
    fireEvent.change(within(form).getByLabelText('Réfutée si'), {
      target: { value: 'Le taux reste inchangé ou monte en décembre.' },
    })
    fireEvent.change(within(form).getByLabelText('Probabilité que l’énoncé se réalise'), {
      target: { value: '62,5' },
    })
    fireEvent.change(within(form).getByLabelText('Date de résolution'), {
      target: { value: '2026-12-20' },
    })
    fireEvent.change(within(form).getByLabelText('Critère de résolution'), {
      target: { value: 'Communiqué officiel de la réunion de décembre.' },
    })
    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer l’hypothèse' }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.[0]).toBe(`${LAB_PATH}/hypotheses`)
    expect(postedBody(0)).toEqual({
      title: 'Taux directeur',
      statement: 'La banque centrale baisse son taux en décembre.',
      falsification: 'Le taux reste inchangé ou monte en décembre.',
      probability: 0.625,
      resolvesOn: '2026-12-20',
      resolutionCriterion: 'Communiqué officiel de la réunion de décembre.',
    })
    expect(await screen.findByText('Hypothèse enregistrée')).toBeTruthy()
    await waitFor(() => expect(readsOf(LAB_PATH).length).toBeGreaterThanOrEqual(2))
  })

  it('adds a thesis with one item per line and its catalysts', async () => {
    apiFetchMock.mockImplementation(
      respondWith(
        'admin',
        reads(labFor('admin'), path =>
          path === `${LAB_PATH}/theses`
            ? Promise.resolve({ ok: true, thesisId: 't-new', requestId: 'r' })
            : undefined
        )
      )
    )
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Nouvelle thèse' }))
    const form = screen.getByRole('form', { name: 'Nouvelle thèse' })
    fireEvent.change(within(form).getByLabelText('Sujet'), { target: { value: 'Obligations' } })
    fireEvent.change(within(form).getByLabelText('Revue au plus tard le'), {
      target: { value: '2027-03-31' },
    })
    fireEvent.change(within(form).getByLabelText('Thèse'), {
      target: { value: 'Les taux longs baissent d’ici six mois.' },
    })
    fireEvent.change(within(form).getByLabelText('Hypothèses'), {
      target: { value: 'L’inflation ralentit.\nLa croissance reste faible.\n' },
    })
    fireEvent.change(within(form).getByLabelText('Invalidée si'), {
      target: { value: 'Inflation au-dessus de 3 %.' },
    })
    fireEvent.click(within(form).getByRole('button', { name: 'Ajouter un catalyseur' }))
    fireEvent.change(within(form).getByLabelText('Date du catalyseur 1'), {
      target: { value: '2026-12-15' },
    })
    fireEvent.change(within(form).getByLabelText('Libellé du catalyseur 1'), {
      target: { value: 'Réunion de politique monétaire' },
    })
    fireEvent.click(within(form).getByRole('button', { name: 'Enregistrer la thèse' }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.[0]).toBe(`${LAB_PATH}/theses`)
    expect(postedBody(0)).toEqual({
      claim: 'Les taux longs baissent d’ici six mois.',
      subject: 'Obligations',
      assumptions: ['L’inflation ralentit.', 'La croissance reste faible.'],
      invalidation: ['Inflation au-dessus de 3 %.'],
      catalysts: [{ date: '2026-12-15', label: 'Réunion de politique monétaire' }],
      evidenceFor: [],
      evidenceAgainst: [],
      reviewBy: '2027-03-31',
    })
    expect(await screen.findByText('Thèse enregistrée')).toBeTruthy()
  })

  it('keeps the isolation statement on a failed read, with a retry and no demo content', async () => {
    apiFetchMock.mockImplementation(
      respondWith('admin', path =>
        path === LAB_PATH
          ? Promise.reject(
              new ApiRequestError({
                message: 'Database query failed',
                status: 500,
                url: `http://api-internal:3001${path}`,
                path,
              })
            )
          : undefined
      )
    )
    renderPage()

    expect(await screen.findByText('Laboratoire indisponible')).toBeTruthy()
    expect(screen.getByRole('note').textContent).toBe('Le laboratoire n’influence aucune décision.')
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Nouvelle/ })).toBeNull()
    expect(document.body.textContent).not.toMatch(/api-internal/)
  })

  it('refuses the demo lab answered to the admin session', async () => {
    apiFetchMock.mockImplementation(respondWith('admin', reads(labFor('demo'))))
    renderPage()

    expect(await screen.findByText('Laboratoire indisponible')).toBeTruthy()
    expect(screen.queryByText('Taux du Livret A')).toBeNull()
  })
})
