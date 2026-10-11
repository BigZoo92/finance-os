import type { RecommendationViewDto } from '@finance-os/api-contract/intelligence'
import { QueryClient, skipToken } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

import {
  postIntentApproval,
  postIntentExecution,
  postKillSwitch,
  postSimulationIntent,
} from './api'
import { simulationQueryKeys, simulationStateQueryOptions } from './query-options'
import {
  buildKillSwitchBody,
  isSimulable,
  killSwitchView,
  simulationErrorMessage,
} from './simulation'

beforeEach(() => {
  apiFetchMock.mockReset()
})

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

describe('simulation state reads', () => {
  it('key the state by mode and stay idle until the mode is known', () => {
    expect(simulationStateQueryOptions({ mode: 'demo' }).queryKey).toEqual([
      'simulation',
      'state',
      'demo',
    ])
    expect(simulationStateQueryOptions({ mode: 'admin' }).queryKey.slice(0, 1)).toEqual(
      simulationQueryKeys.all
    )
    expect(simulationStateQueryOptions({ mode: undefined }).queryFn).toBe(skipToken)
  })

  it.each(['demo', 'admin'] as const)('reads the %s state from the API', async mode => {
    const state = { mode, environment: 'simulation', killSwitch: null, intents: [] }
    apiFetchMock.mockResolvedValueOnce(state)

    await expect(
      createQueryClient().fetchQuery(simulationStateQueryOptions({ mode }))
    ).resolves.toEqual(state)
    expect(apiFetchMock).toHaveBeenCalledWith('/dashboard/simulation/state')
  })

  it('refuses a demo state answered to an admin session', async () => {
    apiFetchMock.mockResolvedValueOnce({ mode: 'demo', environment: 'simulation', intents: [] })

    await expect(
      createQueryClient().fetchQuery(simulationStateQueryOptions({ mode: 'admin' }))
    ).rejects.toMatchObject({ status: 401, code: 'MODE_MISMATCH' })
  })
})

describe('simulation writes', () => {
  it('post the kill switch, a proposal, the approval with the hash and the execution', async () => {
    apiFetchMock.mockResolvedValue({ ok: true, requestId: 'req' })

    await postKillSwitch({ state: 'ARMED', reason: 'Essai du simulateur' })
    await postSimulationIntent('ep-1:BUY:pea:etf')
    await postIntentApproval({ intentId: 'int/1', challengeHash: 'a'.repeat(64) })
    await postIntentExecution('int/1')

    expect(apiFetchMock.mock.calls).toEqual([
      [
        '/dashboard/simulation/kill-switch',
        { method: 'POST', body: JSON.stringify({ state: 'ARMED', reason: 'Essai du simulateur' }) },
      ],
      [
        '/dashboard/simulation/intents',
        { method: 'POST', body: JSON.stringify({ recommendationId: 'ep-1:BUY:pea:etf' }) },
      ],
      [
        '/dashboard/simulation/intents/int%2F1/approve',
        { method: 'POST', body: JSON.stringify({ challengeHash: 'a'.repeat(64) }) },
      ],
      ['/dashboard/simulation/intents/int%2F1/execute', { method: 'POST' }],
    ])
  })
})

describe('kill switch', () => {
  it('requires a reason of 3 to 280 characters and trims it', () => {
    expect(buildKillSwitchBody('TRIPPED', '  ok ')).toEqual({
      ok: false,
      error: 'La raison compte de 3 à 280 caractères.',
    })
    expect(buildKillSwitchBody('TRIPPED', ' Fin du test ')).toEqual({
      ok: true,
      body: { state: 'TRIPPED', reason: 'Fin du test' },
    })
    expect(buildKillSwitchBody('ARMED', 'x'.repeat(281)).ok).toBe(false)
  })

  it('never presents a switch that was never armed as armed', () => {
    expect(killSwitchView(null)).toMatchObject({ label: 'Jamais armé', tone: 'neutral' })
    expect(killSwitchView('TRIPPED')).toMatchObject({ label: 'Coupé', tone: 'negative' })
    expect(killSwitchView('ARMED')).toMatchObject({ label: 'Armé', tone: 'positive' })
  })
})

describe('isSimulable', () => {
  const recommendation = (overrides: Partial<RecommendationViewDto>) =>
    ({
      status: 'open',
      action: 'BUY',
      instrument: { id: 'isin:X', name: 'ETF', isin: 'X' },
      accountId: 'pea',
      amountEur: 500,
      priceGuard: { referenceEur: 100, collarPct: 0.01, asOf: '2026-10-01' },
      ...overrides,
    }) as RecommendationViewDto

  it('offers only open buys and sells with instrument, account, amount and reference price', () => {
    expect(isSimulable(recommendation({}))).toBe(true)
    expect(isSimulable(recommendation({ action: 'REDUCE' }))).toBe(true)
    expect(isSimulable(recommendation({ action: 'CONTRIBUTE' }))).toBe(false)
    expect(isSimulable(recommendation({ amountEur: null }))).toBe(false)
    expect(isSimulable(recommendation({ priceGuard: null }))).toBe(false)
    expect(isSimulable(recommendation({ status: 'executed' }))).toBe(false)
  })
})

describe('simulationErrorMessage', () => {
  it('explains each refusal code without the API details', () => {
    const refusal = (status: number, code: string) =>
      new ApiRequestError({ message: 'x', status, code, url: 'http://api-internal/x', path: '/x' })

    expect(simulationErrorMessage(refusal(409, 'DUPLICATE'))).toBe(
      'Un ordre simulé existe déjà pour cette recommandation.'
    )
    expect(simulationErrorMessage(refusal(400, 'NOT_AN_ORDER'))).toMatch(/aucun ordre/)
    expect(simulationErrorMessage(refusal(400, 'HASH_MISMATCH'))).toMatch(/empreinte/i)
    expect(simulationErrorMessage(refusal(403, 'DEMO_MODE_FORBIDDEN'))).toBe(
      'Action réservée au mode admin.'
    )
  })
})
