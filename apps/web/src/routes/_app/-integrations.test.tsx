// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({ options }),
}))

import { getDemoPowensStatus } from '@/features/demo-data'
import type { PowensStatusResponse } from '@/features/powens/types'
import { Route } from './integrations'

const CONNECT_URL = 'https://webview.powens.test/connect?state=signed'

const connectedPowensStatus = (overrides: Partial<PowensStatusResponse> = {}) => {
  const demo = getDemoPowensStatus()
  return {
    ...demo,
    connections: demo.connections
      .slice(0, 1)
      .map(connection => ({ ...connection, status: 'connected' as const })),
    ...overrides,
  }
}

const respondAs =
  ({ mode, powens }: { mode: 'admin' | 'demo'; powens?: PowensStatusResponse }) =>
  (path: string) => {
    if (path === '/auth/me') return Promise.resolve({ mode, user: null })
    if (path === '/integrations/powens/status') return Promise.resolve(powens)
    if (path === '/integrations/external-investments/status') {
      return Promise.resolve({
        providerConfigured: { ibkr: false, binance: false },
        safeModeActive: false,
        health: [],
        connections: [],
      })
    }
    if (path === '/integrations/powens/connect-url') return Promise.resolve({ url: CONNECT_URL })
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

const powensCard = async () => {
  const label = await screen.findByText('Powens')
  const card = label.closest('article')
  if (!card) throw new Error('Powens card not found')
  return card as HTMLElement
}

describe('Integrations page: adding another bank', () => {
  const assignMock = vi.fn()

  beforeEach(() => {
    apiFetchMock.mockReset()
    assignMock.mockReset()
    vi.stubGlobal('location', {
      href: 'http://localhost/integrations',
      origin: 'http://localhost',
      assign: assignMock,
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('offers "Ajouter une banque" next to "Synchroniser" and opens the Powens connect flow', async () => {
    apiFetchMock.mockImplementation(respondAs({ mode: 'admin', powens: connectedPowensStatus() }))
    renderPage()

    const card = await powensCard()
    const addBank = await within(card).findByRole('button', { name: 'Ajouter une banque' })
    expect(within(card).getByRole('button', { name: 'Synchroniser' })).toBeTruthy()

    fireEvent.click(addBank)

    await waitFor(() => expect(assignMock).toHaveBeenCalledWith(CONNECT_URL))
    expect(apiFetchMock).toHaveBeenCalledWith(
      '/integrations/powens/connect-url',
      expect.objectContaining({ headers: expect.any(Object) })
    )
    expect(apiFetchMock).not.toHaveBeenCalledWith('/integrations/powens/sync', expect.anything())
  })

  it('keeps "Reconnecter" when a bank needs it and still allows adding another bank', async () => {
    apiFetchMock.mockImplementation(respondAs({ mode: 'admin', powens: getDemoPowensStatus() }))
    renderPage()

    const card = await powensCard()
    expect(await within(card).findByRole('button', { name: 'Reconnecter' })).toBeTruthy()
    expect(within(card).getByRole('button', { name: 'Ajouter une banque' })).toBeTruthy()
  })

  it('hides the action in safe mode', async () => {
    apiFetchMock.mockImplementation(
      respondAs({ mode: 'admin', powens: connectedPowensStatus({ safeModeActive: true }) })
    )
    renderPage()

    const card = await powensCard()
    await within(card).findByRole('button', { name: 'Synchroniser' })
    expect(within(card).queryByRole('button', { name: 'Ajouter une banque' })).toBeNull()
  })

  it('never shows the action in demo mode and never calls the connect URL', async () => {
    apiFetchMock.mockImplementation(respondAs({ mode: 'demo' }))
    renderPage()

    const card = await powensCard()
    await within(card).findByText(/banques? suivies?|Une banque doit être reconnectée/)
    expect(within(card).queryByRole('button', { name: 'Ajouter une banque' })).toBeNull()
    expect(apiFetchMock).not.toHaveBeenCalledWith(
      '/integrations/powens/connect-url',
      expect.anything()
    )
  })
})
