// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardManualAssetResponse } from '@/features/dashboard-types'
import {
  LEDGER_WRAPPER_OPTIONS,
  ledgerSyncStatus,
  ledgerWrapperHelp,
  toLedgerWrapper,
} from './manual-asset-ledger-wrapper'
import { ManualAssetsEditor } from './manual-assets-editor'

const api = vi.hoisted(() => ({
  fetchDashboardManualAssets: vi.fn(),
  postDashboardManualAsset: vi.fn(),
  patchDashboardManualAsset: vi.fn(),
  deleteDashboardManualAsset: vi.fn(),
}))

vi.mock('@/features/dashboard-api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/dashboard-api')>()),
  ...api,
}))

const ldds: DashboardManualAssetResponse = {
  assetId: 7,
  type: 'cash',
  origin: 'manual',
  source: 'manual',
  name: 'LDDS Banque',
  currency: 'EUR',
  valuation: 9000,
  valuationAsOf: '2026-12-01T00:00:00.000Z',
  enabled: true,
  note: null,
  category: 'Épargne réglementée',
  ledgerWrapper: 'LDDS',
  metadata: { category: 'Épargne réglementée', ledgerWrapper: 'LDDS' },
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

beforeAll(() => {
  // Radix Select relies on pointer capture and scrolling, absent from jsdom.
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => undefined
  Element.prototype.scrollIntoView ??= () => undefined
})

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset()
})

afterEach(cleanup)

const renderEditor = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ManualAssetsEditor range="30d" />
    </QueryClientProvider>
  )

const wrapperTrigger = () =>
  screen.getByRole('combobox', { name: 'Enveloppe (pour le conseiller)' })

const chooseWrapper = async (label: string) => {
  fireEvent.keyDown(wrapperTrigger(), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('option', { name: label }))
}

describe('manual asset advisor wrapper helpers', () => {
  it('offers the French wrappers in order, without OTHER', () => {
    expect(LEDGER_WRAPPER_OPTIONS.map(option => option.label)).toEqual([
      'Livret A',
      'LDDS',
      'LEP',
      'Compte courant',
      'Autre épargne',
      'Assurance-vie',
      'PER',
      'PEA',
      'PEA-PME',
      'CTO',
      'Crypto',
    ])
    expect(toLedgerWrapper('LDDS')).toBe('LDDS')
    expect(toLedgerWrapper('none')).toBeNull()
    expect(toLedgerWrapper('OTHER')).toBeNull()
  })

  it('explains what the advisor does with each kind of wrapper', () => {
    expect(ledgerWrapperHelp(null)).toContain('ne le voit pas')
    expect(ledgerWrapperHelp('LDDS')).toContain('plafond')
    expect(ledgerWrapperHelp('CURRENT')).toContain('liquidités')
    expect(ledgerWrapperHelp('PEA')).toContain('s’abstient sur sa répartition')
  })

  it('reports only a synced or failed advisor update', () => {
    expect(ledgerSyncStatus('synced')?.tone).toBe('neutral')
    expect(ledgerSyncStatus('failed')?.tone).toBe('attention')
    expect(ledgerSyncStatus('not_shared')).toBeNull()
    expect(ledgerSyncStatus(undefined)).toBeNull()
  })
})

describe('ManualAssetsEditor advisor wrapper', () => {
  it('defaults a new asset to not shared and sends the chosen LDDS wrapper', async () => {
    api.fetchDashboardManualAssets.mockResolvedValue({ items: [] })
    api.postDashboardManualAsset.mockResolvedValue({ ...ldds, ledger: 'synced' })
    renderEditor()

    fireEvent.click(await screen.findByRole('button', { name: 'Ajouter un actif' }))
    expect(wrapperTrigger().textContent).toBe('Ne pas transmettre au conseiller')
    expect(screen.getByText(/le conseiller ne le voit pas/)).toBeTruthy()

    await chooseWrapper('LDDS')
    expect(wrapperTrigger().textContent).toBe('LDDS')
    expect(screen.getByText(/plafond et du taux/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'LDDS Banque' } })
    fireEvent.change(screen.getByLabelText('Valorisation'), { target: { value: '9000' } })
    // The free-text category stays available next to the wrapper.
    fireEvent.change(screen.getByLabelText('Catégorie'), {
      target: { value: 'Épargne réglementée' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => expect(api.postDashboardManualAsset).toHaveBeenCalledTimes(1))
    expect(api.postDashboardManualAsset.mock.calls[0]?.[0]).toMatchObject({
      name: 'LDDS Banque',
      valuation: 9000,
      category: 'Épargne réglementée',
      ledgerWrapper: 'LDDS',
    })
    expect(await screen.findByText('Conseiller mis à jour')).toBeTruthy()
  })

  it('shows the stored wrapper and can stop sharing an existing asset', async () => {
    api.fetchDashboardManualAssets.mockResolvedValue({ items: [ldds] })
    api.patchDashboardManualAsset.mockResolvedValue({
      ...ldds,
      ledgerWrapper: null,
      ledger: 'failed',
    })
    renderEditor()

    const row = (await screen.findByText('LDDS Banque')).closest('article')
    if (!row) throw new Error('missing asset row')
    expect(within(row).getByText('Conseiller : LDDS')).toBeTruthy()

    fireEvent.click(within(row).getByRole('button', { name: 'Modifier' }))
    expect(wrapperTrigger().textContent).toBe('LDDS')
    await chooseWrapper('Ne pas transmettre au conseiller')
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => expect(api.patchDashboardManualAsset).toHaveBeenCalledTimes(1))
    expect(api.patchDashboardManualAsset.mock.calls[0]?.[0]).toMatchObject({
      assetId: 7,
      ledgerWrapper: null,
    })
    // A ledger failure does not fail the save: it is reported discreetly.
    expect(await screen.findByText(/Conseiller non mis à jour/)).toBeTruthy()
  })
})
