// @vitest-environment jsdom

import type { HomeEnergyOverview } from '@finance-os/home/contracts'
import { buildDemoHomeOverview } from '@finance-os/home/demo'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { apiFetchMock, apiRequestMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  apiRequestMock: vi.fn(),
}))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}))

vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({ options }),
}))

import { Route } from './index'

const privateOverview = (patch: Partial<HomeEnergyOverview> = {}): HomeEnergyOverview => {
  const demo = buildDemoHomeOverview()
  return {
    ...demo,
    provenance: 'private',
    integration: {
      ...demo.integration,
      state: 'healthy',
      manualRefresh: { allowed: true, reason: null, nextAllowedAt: null },
    },
    ...patch,
  }
}

const emptyOverview = (): HomeEnergyOverview => {
  const demo = buildDemoHomeOverview()
  return {
    ...demo,
    provenance: 'private',
    integration: {
      ...demo.integration,
      state: 'not_configured',
      lastSuccessAt: null,
      lastAttemptAt: null,
      loadCurveEnabled: false,
      manualRefresh: { allowed: false, reason: 'not_configured', nextAllowedAt: null },
    },
    freshness: {
      ...demo.freshness,
      state: 'empty',
      latestDay: null,
      delayDays: null,
      missingDaysLast90: [],
      correctedDaysLast90: 0,
    },
    days: demo.days.map(day => ({
      ...day,
      energyWh: null,
      status: 'pending' as const,
      revision: null,
      costMicroEur: null,
    })),
    months: [],
    intraday: null,
    latest: {
      day: null,
      energyWh: null,
      previousDay: null,
      previousEnergyWh: null,
      weekAgoEnergyWh: null,
    },
  }
}

const respondAs = (mode: 'admin' | 'demo', overview?: HomeEnergyOverview) => (path: string) => {
  if (path === '/auth/me') return Promise.resolve({ mode, user: null })
  if (path.startsWith('/home/energy/overview') && overview) return Promise.resolve(overview)
  if (path === '/home/tariffs') return Promise.resolve({ provenance: 'private', versions: [] })
  return Promise.reject(new Error(`Unexpected API call: ${path}`))
}

const renderPage = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const Page = Route.options.component as ComponentType
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  apiFetchMock.mockReset()
  apiRequestMock.mockReset()
})

afterEach(() => cleanup())

describe('/maison', () => {
  it('declares the home domain for the shell', () => {
    expect((Route.options as { staticData?: unknown }).staticData).toEqual({ domain: 'home' })
  })

  it('renders the demo from local fixtures without calling /home', async () => {
    apiFetchMock.mockImplementation(respondAs('demo'))
    renderPage()
    expect(await screen.findByText('Données de démonstration')).toBeTruthy()
    // The shell owns the persistent `Mode démo` badge (top bar and mobile nav), never the page.
    expect(screen.queryByText('Mode démo')).toBeNull()
    expect(await screen.findByText('Par jour')).toBeTruthy()
    expect(screen.getByText('Coût estimé du mois')).toBeTruthy()
    expect((await screen.findAllByText('Tarifs fictifs de démonstration')).length).toBeGreaterThan(
      0
    )
    expect(screen.queryByRole('button', { name: 'Actualiser' })).toBeNull()
    expect(
      apiFetchMock.mock.calls.map(call => call[0]).filter(path => String(path).startsWith('/home'))
    ).toEqual([])
  })

  it('renders private data for the owner and queues a refresh', async () => {
    apiFetchMock.mockImplementation(respondAs('admin', privateOverview()))
    apiRequestMock.mockResolvedValue({
      ok: true,
      data: { ok: true, status: 'queued', nextAllowedAt: null },
    })
    renderPage()
    expect(await screen.findByText('Données privées')).toBeTruthy()
    expect(screen.queryByText('Mode démo')).toBeNull()
    const button = await screen.findByRole('button', { name: 'Actualiser' })
    fireEvent.click(button)
    await waitFor(() =>
      expect(apiRequestMock).toHaveBeenCalledWith('/home/energy/refresh', { method: 'POST' })
    )
    expect(await screen.findByText('Demande envoyée, synchro au prochain passage')).toBeTruthy()
  })

  it('reads a short history (42 days) without a year of blanks or a misleading change', async () => {
    const demo = buildDemoHomeOverview()
    const first = demo.days.length - 43
    const days = demo.days.map((day, index) =>
      index < first
        ? { ...day, energyWh: null, status: 'missing' as const, revision: null, costMicroEur: null }
        : day
    )
    apiFetchMock.mockImplementation(respondAs('admin', privateOverview({ days })))
    renderPage()
    expect(await screen.findByText('Historique insuffisant')).toBeTruthy()
    expect(screen.queryByText(/vs 30 jours précédents/)).toBeNull()
    // The calendar starts on the Monday of the first reading: at most 49 cells, one missing.
    const calendar = await screen.findByRole('img', { name: /Calendrier de la consommation/ })
    expect(calendar.querySelectorAll('rect[data-status]').length).toBeLessThanOrEqual(49)
    expect(calendar.querySelectorAll('rect[data-status="missing"]')).toHaveLength(1)
    // The noisy freshness strip is gone: one status line.
    expect(screen.queryByText(/publié demain par Enedis/)).toBeNull()
    expect(screen.getByText(/^À jour au /)).toBeTruthy()
  })

  it('shows Non configuré for the owner without falling back to fixtures', async () => {
    apiFetchMock.mockImplementation(respondAs('admin', emptyOverview()))
    renderPage()
    expect(await screen.findByText('Électricité non configurée')).toBeTruthy()
    expect(screen.getAllByText('Non configuré').length).toBeGreaterThan(0)
    expect(screen.queryByText('Par jour')).toBeNull()
    expect(screen.queryByText('Mode démo')).toBeNull()
  })

  it('shows an explicit alert when the consent expired', async () => {
    const overview = privateOverview()
    apiFetchMock.mockImplementation(
      respondAs('admin', {
        ...overview,
        integration: {
          ...overview.integration,
          state: 'auth_required',
          lastErrorCode: 'ConsentExpired',
        },
      })
    )
    renderPage()
    expect(await screen.findByText(/Le consentement Enedis a expiré/)).toBeTruthy()
  })

  it('keeps the page usable when the overview fails', async () => {
    apiFetchMock.mockImplementation((path: string) =>
      path === '/auth/me'
        ? Promise.resolve({ mode: 'admin', user: null })
        : Promise.reject(new Error('boom'))
    )
    renderPage()
    expect(await screen.findByText('Données électricité indisponibles')).toBeTruthy()
  })
})
