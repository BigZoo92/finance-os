// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentType } from 'react'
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
}))

import { Route } from './lab'

const authMe = (mode: 'demo' | 'admin') => ({
  mode,
  user: mode === 'admin' ? { email: 'owner@example.test', displayName: 'Owner' } : null,
})

const transaction = (id: number, bookingDate: string, amount: number) => ({
  id,
  bookingDate,
  amount,
})

const renderPage = () => {
  const Page = Route.options.component as ComponentType
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Page />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  apiFetchMock.mockReset()
})
afterEach(cleanup)

describe('Creative Lab recurrence spiral', () => {
  it('demo renders fictional flows without any data request', async () => {
    apiFetchMock.mockImplementation((path: unknown) =>
      String(path) === '/auth/me'
        ? Promise.resolve(authMe('demo'))
        : Promise.reject(new Error(String(path)))
    )
    renderPage()

    expect(await screen.findByText('Démo')).toBeTruthy()
    expect(await screen.findByRole('img', { name: /Rythme des flux/ })).toBeTruthy()
    expect(screen.getByText(/3 cycles observés/)).toBeTruthy()
    expect(screen.getByText(/reviennent chaque mois sur 3 jours/)).toBeTruthy()
    expect(screen.getAllByText(/le 28/).length).toBeGreaterThan(0)
    expect(apiFetchMock.mock.calls.map(([path]) => path)).toEqual(['/auth/me'])
  })

  it('switching to weeks recomputes the headline with weekday names', async () => {
    apiFetchMock.mockImplementation(() => Promise.resolve(authMe('demo')))
    renderPage()
    await screen.findByText(/cycles observés/)

    fireEvent.click(screen.getByRole('radio', { name: 'Par semaine' }))

    expect(screen.getByText(/reviennent chaque semaine/)).toBeTruthy()
    expect(
      screen.getAllByText(/samedi|lundi|mardi|mercredi|jeudi|vendredi|dimanche/).length
    ).toBeGreaterThan(0)
  })

  it('admin pages through 90 days of transactions, read-only', async () => {
    apiFetchMock.mockImplementation((path: unknown) => {
      if (String(path) === '/auth/me') return Promise.resolve(authMe('admin'))
      if (String(path).includes('cursor=')) {
        return Promise.resolve({ items: [transaction(1, '2026-01-05', -900)], nextCursor: null })
      }
      return Promise.resolve({
        items: [transaction(3, '2026-02-05', -900), transaction(2, '2026-01-28', 2400)],
        nextCursor: '2026-01-28|2',
      })
    })
    renderPage()

    expect(await screen.findByText(/2 cycles observés/)).toBeTruthy()
    const transactionCalls = apiFetchMock.mock.calls.filter(([path]) =>
      String(path).startsWith('/dashboard/transactions')
    )
    expect(transactionCalls).toHaveLength(2)
    expect(String(transactionCalls[0]?.[0])).toContain('range=90d')
    expect(transactionCalls.every(([, init]) => !(init as RequestInit | undefined)?.method)).toBe(
      true
    )
    fireEvent.click(screen.getByText('Voir les données'))
    expect(within(screen.getByRole('table')).getAllByRole('row').length).toBeGreaterThan(1)
  })

  it('says the data is partial when the page cap is reached, and uses the singular', async () => {
    let page = 0
    apiFetchMock.mockImplementation((path: unknown) => {
      if (String(path) === '/auth/me') return Promise.resolve(authMe('admin'))
      page += 1
      return Promise.resolve({
        items: [transaction(page, '2026-02-05', -10)],
        nextCursor: `2026-02-05|${page}`,
      })
    })
    renderPage()

    expect(await screen.findByText(/Données partielles/)).toBeTruthy()
    expect(screen.getByText(/1 cycle observé\./)).toBeTruthy()
    expect(page).toBe(20)
  })

  it('a failed read shows the retry state instead of a broken chart', async () => {
    apiFetchMock.mockImplementation((path: unknown) =>
      String(path) === '/auth/me'
        ? Promise.resolve(authMe('admin'))
        : Promise.reject(
            new ApiRequestError({
              message: 'Database query failed',
              status: 500,
              url: '/api/dashboard/transactions',
              path: '/dashboard/transactions',
            })
          )
    )
    renderPage()

    expect(await screen.findByText('Flux indisponibles')).toBeTruthy()
    expect(screen.queryByRole('img', { name: /Rythme des flux/ })).toBeNull()
  })

  it('arrow keys walk the days and reveal the amounts', async () => {
    apiFetchMock.mockImplementation(() => Promise.resolve(authMe('demo')))
    renderPage()
    const chart = await screen.findByRole('slider', { name: /Spirale des flux/ })

    fireEvent.keyDown(chart, { key: 'ArrowRight' })

    // The tooltip is visual only (aria-hidden); the slider value announces the same text.
    expect(screen.getByText(/^Entrées :/)).toBeTruthy()
    expect(chart.getAttribute('aria-valuetext')).toMatch(/entrées .*sorties /)
    fireEvent.keyDown(chart, { key: 'End' })
    expect(chart.getAttribute('aria-valuenow')).toBe(chart.getAttribute('aria-valuemax'))
  })
})
