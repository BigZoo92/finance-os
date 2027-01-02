// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authQueryKeys } from '@/features/auth-query-options'
import { DEMO_AUTH_RESPONSE } from '@/features/demo-data'

const apiFetch = vi.fn()
vi.mock('@/lib/api', () => ({
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  ApiRequestError: class extends Error {},
}))

const { RiftDegradedNotice } = await import('./rift-degraded-notice')

afterEach(() => {
  cleanup()
  apiFetch.mockReset()
})

const renderNotice = (mode: 'admin' | 'demo', overview: Record<string, unknown>) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(authQueryKeys.me(), { ...DEMO_AUTH_RESPONSE, mode })
  apiFetch.mockImplementation(async (path: string) =>
    path === '/auth/me' ? { ...DEMO_AUTH_RESPONSE, mode } : overview
  )
  render(
    <QueryClientProvider client={client}>
      <RiftDegradedNotice />
    </QueryClientProvider>
  )
}

describe('RiftDegradedNotice', () => {
  it('tells the owner when the stored data is unavailable', async () => {
    renderNotice('admin', { provenance: 'showcase', degraded: true })
    expect(await screen.findByText('Stockage indisponible, vitrine affichée')).toBeTruthy()
  })

  it('stays silent for the owner when storage is healthy', async () => {
    renderNotice('admin', { provenance: 'private' })
    await vi.waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/rift/overview'))
    expect(screen.queryByText('Stockage indisponible, vitrine affichée')).toBeNull()
  })

  it('never shows to a visitor and never reads the overview for it', () => {
    renderNotice('demo', { provenance: 'showcase', degraded: true })
    expect(screen.queryByText('Stockage indisponible, vitrine affichée')).toBeNull()
    expect(apiFetch).not.toHaveBeenCalledWith('/rift/overview')
  })
})
