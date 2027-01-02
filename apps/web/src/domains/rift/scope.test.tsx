// @vitest-environment jsdom

import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authQueryKeys } from '@/features/auth-query-options'
import { DEMO_AUTH_RESPONSE } from '@/features/demo-data'

const apiFetch = vi.fn()
vi.mock('@/lib/api', () => ({
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  ApiRequestError: class extends Error {},
}))

const { riftKeys, riftQueries, useRiftScope } = await import('./api')

afterEach(cleanup)

function OverviewTitle() {
  const scope = useRiftScope()
  const overview = useQuery(riftQueries.overview(scope))
  return (
    <p>{overview.data ? (overview.data as unknown as { title: string }).title : 'Chargement'}</p>
  )
}

describe('rift access scope in the browser cache', () => {
  it('drops the owner view once the session is lost, without waiting for a 401', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const admin = { ...DEMO_AUTH_RESPONSE, mode: 'admin' as const }
    let session: typeof DEMO_AUTH_RESPONSE = admin
    client.setQueryData(authQueryKeys.me(), admin)
    client.setQueryData(riftKeys.overview('owner'), { title: 'Vue privée' } as never)
    // Public reads never fail with 401: the visitor read resolves with the public projection.
    apiFetch.mockImplementation(async (path: string) =>
      path === '/auth/me' ? session : { title: 'Vue publique' }
    )

    render(
      <QueryClientProvider client={client}>
        <OverviewTitle />
      </QueryClientProvider>
    )
    expect(screen.getByText('Vue privée')).toBeTruthy()

    // The session expires server side, then the shared /auth/me query refetches (focus, mount).
    session = DEMO_AUTH_RESPONSE
    await act(async () => {
      await client.refetchQueries({ queryKey: authQueryKeys.me() })
    })

    // The owner entry is never reused for the visitor scope: the next render is the public read.
    expect(await screen.findByText('Vue publique')).toBeTruthy()
    expect(screen.queryByText('Vue privée')).toBeNull()
    expect(client.getQueryData(riftKeys.overview('owner'))).toEqual({ title: 'Vue privée' })
    expect(apiFetch).toHaveBeenCalledWith('/rift/overview')
  })
})
