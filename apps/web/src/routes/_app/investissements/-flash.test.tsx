// @vitest-environment jsdom

import type { FlashItemDto } from '@finance-os/api-contract/intelligence'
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

import { Route } from './flash'

afterEach(cleanup)
beforeEach(() => {
  apiFetchMock.mockReset()
})

const FLASH_PATH = '/dashboard/intelligence/flash'

const item = (overrides: Partial<FlashItemDto> & Pick<FlashItemDto, 'id'>): FlashItemDto => ({
  flashClass: 'OPPORTUNITY',
  severity: 'info',
  state: 'emitted',
  title: 'Excédent à investir selon la politique.',
  deadline: null,
  createdAt: '2026-10-01T06:00:00.000Z',
  episodeId: null,
  suppressionReason: null,
  ...overrides,
})

const list = {
  mode: 'admin',
  items: [
    item({
      id: 'f-old',
      state: 'acted',
      title: 'Rééquilibrage effectué.',
      createdAt: '2026-09-02T06:00:00.000Z',
    }),
    item({
      id: 'f-critical',
      flashClass: 'REGULATORY',
      severity: 'critical',
      state: 'emitted',
      title: 'Sortie à organiser : une position n’est plus conforme.',
      deadline: '2026-12-31',
      createdAt: '2026-10-05T06:00:00.000Z',
      episodeId: 'ep-10',
    }),
    item({
      id: 'f-held',
      state: 'suppressed',
      suppressionReason: 'monthly_budget_exhausted',
      createdAt: '2026-10-04T06:00:00.000Z',
    }),
    item({ id: 'f-ignored', state: 'ignored', createdAt: '2026-10-03T06:00:00.000Z' }),
    item({ id: 'f-seen', state: 'acknowledged', createdAt: '2026-10-02T06:00:00.000Z' }),
  ],
  budgetUsedThisMonth: 4,
  budgetMonthly: 4,
  budgetExemptClasses: ['LIQUIDITY', 'REGULATORY', 'PLATFORM'],
}

const answer = (mode: 'demo' | 'admin', read: () => Promise<unknown>) => (path: string) => {
  if (path === '/auth/me') {
    return Promise.resolve({
      mode,
      user: mode === 'admin' ? { email: 'owner@example.test', displayName: 'Owner' } : null,
    })
  }
  if (path === FLASH_PATH) return read()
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

describe('Flash page', () => {
  it('lists every alert newest first with its class, severity, state, dates and decision', async () => {
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(list)))
    renderPage()

    const alerts = await screen.findByRole('region', { name: 'Alertes récentes' })
    const rows = within(alerts).getAllByRole('listitem')
    expect(rows).toHaveLength(5)
    const [critical, held, ignored, seen, acted] = rows as HTMLElement[]

    expect(within(critical as HTMLElement).getByText('Critique, réglementaire')).toBeTruthy()
    expect(within(critical as HTMLElement).getByText('Émise')).toBeTruthy()
    expect(within(critical as HTMLElement).getByText('Échéance 31 déc. 2026')).toBeTruthy()
    expect(within(critical as HTMLElement).getByText('Créée le 5 oct. 2026')).toBeTruthy()
    expect(
      within(critical as HTMLElement)
        .getByRole('link', { name: 'Voir la décision' })
        .getAttribute('href')
    ).toBe('/investissements?decision=ep-10')

    expect(within(held as HTMLElement).getByText('Retenue')).toBeTruthy()
    expect(within(held as HTMLElement).getByText('Budget d’attention du mois épuisé')).toBeTruthy()
    expect(within(held as HTMLElement).queryByRole('link')).toBeNull()
    expect(within(ignored as HTMLElement).getByText('Ignorée')).toBeTruthy()
    expect(within(seen as HTMLElement).getByText('Vue')).toBeTruthy()
    expect(within(acted as HTMLElement).getByText('Traitée')).toBeTruthy()
    expect(within(acted as HTMLElement).getByText('Sans échéance')).toBeTruthy()
  })

  it('shows the monthly attention budget and when it is exhausted', async () => {
    apiFetchMock.mockImplementation(answer('admin', () => Promise.resolve(list)))
    renderPage()

    const budget = await screen.findByRole('region', { name: 'Budget d’attention du mois' })
    expect(budget.textContent).toMatch(/4\s*sur\s*4/)
    expect(within(budget).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('4')
    expect(
      within(budget).getByText('Budget épuisé : les alertes discrétionnaires sont retenues')
    ).toBeTruthy() // Regulatory, platform and liquidity alerts are always sent: the page says so.
    expect(
      within(budget).getByText(
        'Hors budget, toujours envoyées : liquidité, réglementaire, plateforme.'
      )
    ).toBeTruthy()
  })

  it('reads the demo list and says it is fictional', async () => {
    apiFetchMock.mockImplementation(
      answer('demo', () =>
        Promise.resolve({
          ...list,
          mode: 'demo',
          items: [],
          budgetUsedThisMonth: 0,
        })
      )
    )
    renderPage()

    expect(await screen.findByText('Aucune alerte Flash sur la période.')).toBeTruthy()
    expect(screen.getByText('Démo')).toBeTruthy()
    expect(screen.queryByText(/Budget épuisé/)).toBeNull()
  })

  it('renders a failed admin read as unavailable with a retry', async () => {
    apiFetchMock.mockImplementation(
      answer('admin', () =>
        Promise.reject(
          new ApiRequestError({
            message: 'Database query failed',
            status: 500,
            url: `http://api-internal:3001${FLASH_PATH}`,
            path: FLASH_PATH,
          })
        )
      )
    )
    renderPage()

    expect(await screen.findByText('Alertes Flash indisponibles')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Alertes récentes' })).toBeNull()
    expect(document.body.textContent).not.toMatch(/api-internal/)
  })
})
