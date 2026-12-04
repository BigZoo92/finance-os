// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'
import { AddSourceDialog } from './add-source-dialog'

const lookupXHandle = vi.hoisted(() => vi.fn())
vi.mock('@/features/x-twitter-api', () => ({ lookupXHandle }))

afterEach(() => {
  cleanup()
  lookupXHandle.mockReset()
})

const renderDialog = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      <AddSourceDialog open onOpenChange={() => {}} defaultGroup="finance" onCreated={() => {}} />
    </QueryClientProvider>
  )

const verify = (handle: string) => {
  fireEvent.change(screen.getByLabelText('Identifiant'), { target: { value: handle } })
  fireEvent.click(screen.getByTestId('x-account-verify'))
}

describe('AddSourceDialog X verification', () => {
  it('names depleted X credits instead of a generic failure', async () => {
    lookupXHandle.mockRejectedValue(
      new ApiRequestError({
        message: 'X profile lookup failed with status 402 (credits-depleted).',
        status: 402,
        url: '/api/dashboard/signals/sources/x-twitter/lookup-handle',
        path: '/dashboard/signals/sources/x-twitter/lookup-handle',
        code: 'PAYMENT_REQUIRED',
      })
    )
    renderDialog()

    verify('  @aleabitoreddit ')

    expect(
      await screen.findByText(
        'Crédits API X épuisés : rechargez le solde du compte développeur X, puis réessayez'
      )
    ).toBeTruthy()
    expect(lookupXHandle).toHaveBeenCalledWith({
      handle: '@aleabitoreddit',
      persist: false,
      forceRefresh: false,
    })
    expect(document.body.textContent).not.toMatch(/402|credits-depleted/)
  })

  it('shows the verified profile on success', async () => {
    lookupXHandle.mockResolvedValue({
      ok: true,
      verificationStatus: 'verified',
      profile: {
        id: '1',
        username: 'aleabitoreddit',
        name: 'Alea',
        description: null,
        profileImageUrl: null,
        profileBannerUrl: null,
        verified: false,
        verifiedType: null,
        protected: false,
        publicMetrics: {
          followersCount: null,
          followingCount: null,
          tweetCount: null,
          listedCount: null,
        },
        createdAt: null,
      },
    })
    renderDialog()

    verify('@aleabitoreddit')

    expect(await screen.findByText('Compte vérifié sur X')).toBeTruthy()
    expect(screen.getByText('@aleabitoreddit')).toBeTruthy()
  })
})
