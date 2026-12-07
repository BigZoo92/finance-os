import { environmentManager, QueryClient, skipToken } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

import {
  postDecisionCycle,
  postHouseholdProfile,
  postHypothesis,
  postHypothesisResolution,
  postInstrumentClassification,
  postInvestmentPolicy,
  postRecommendationResponse,
  postThesis,
} from './api'
import {
  decisionEpisodesQueryOptions,
  decisionSettingsQueryOptions,
  decisionViewQueryOptions,
  flashListQueryOptions,
  graphChangesQueryOptions,
  graphEntityQueryOptions,
  graphExposureQueryOptions,
  graphStatusQueryOptions,
  heldInstrumentsQueryOptions,
  intelligenceQueryKeys,
  labQueryOptions,
  monthlyReportQueryOptions,
  performanceQueryOptions,
  retryGraphRead,
  retryTransient,
} from './query-options'

const initialIsServer = environmentManager.isServer()

const view = (mode: 'demo' | 'admin') => ({ mode, status: 'ready' })
const episodes = (mode: 'demo' | 'admin') => ({
  mode,
  items: [],
  chain: { verified: true, checked: 0, problems: 0 },
})

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

beforeEach(() => {
  apiFetchMock.mockReset()
})
afterEach(() => environmentManager.setIsServer(() => initialIsServer))

describe('intelligence query keys', () => {
  it('carry the mode so demo and admin decisions never share a cache entry', () => {
    expect(decisionViewQueryOptions({ mode: 'demo' }).queryKey).toEqual([
      'intelligence',
      'investments',
      'demo',
    ])
    expect(decisionViewQueryOptions({ mode: 'admin' }).queryKey).toEqual([
      'intelligence',
      'investments',
      'admin',
    ])
    expect(decisionViewQueryOptions({ mode: 'admin', episodeId: 'ep-1' }).queryKey).toEqual([
      'intelligence',
      'episode',
      'ep-1',
      'admin',
    ])
    expect(decisionEpisodesQueryOptions({ mode: 'demo' }).queryKey).toEqual([
      'intelligence',
      'episodes',
      12,
      'demo',
    ])
    expect(intelligenceQueryKeys.investments('admin').slice(0, 1)).toEqual(
      intelligenceQueryKeys.all
    )
  })

  it('does not read anything before the mode is resolved', () => {
    expect(decisionViewQueryOptions({ mode: undefined }).queryFn).toBe(skipToken)
    expect(decisionEpisodesQueryOptions({ mode: undefined }).queryFn).toBe(skipToken)
  })
})

describe('intelligence fetchers', () => {
  it.each(['demo', 'admin'] as const)(
    'reads the %s decision from the API, the single source of the demo too',
    async mode => {
      apiFetchMock.mockResolvedValueOnce(view(mode))

      const data = await createQueryClient().fetchQuery(decisionViewQueryOptions({ mode }))

      expect(apiFetchMock).toHaveBeenCalledWith('/dashboard/intelligence/investments')
      expect(data).toEqual(view(mode))
    }
  )

  it('reads one episode by its encoded id and the history with its limit', async () => {
    apiFetchMock.mockResolvedValueOnce(view('admin')).mockResolvedValueOnce(episodes('admin'))
    const queryClient = createQueryClient()

    await queryClient.fetchQuery(decisionViewQueryOptions({ mode: 'admin', episodeId: 'a/b c' }))
    await queryClient.fetchQuery(decisionEpisodesQueryOptions({ mode: 'admin', limit: 5 }))

    expect(apiFetchMock).toHaveBeenNthCalledWith(1, '/dashboard/intelligence/episodes/a%2Fb%20c')
    expect(apiFetchMock).toHaveBeenNthCalledWith(2, '/dashboard/intelligence/episodes?limit=5')
  })

  it('refuses the demo decision on an admin read, as a lost session', async () => {
    apiFetchMock.mockResolvedValueOnce(view('demo'))

    const read = createQueryClient().fetchQuery(decisionViewQueryOptions({ mode: 'admin' }))

    await expect(read).rejects.toMatchObject({ status: 401, code: 'MODE_MISMATCH' })
  })

  it('refuses an admin history on a demo read', async () => {
    apiFetchMock.mockResolvedValueOnce(episodes('admin'))

    const read = createQueryClient().fetchQuery(decisionEpisodesQueryOptions({ mode: 'demo' }))

    await expect(read).rejects.toBeInstanceOf(ApiRequestError)
  })

  it('posts the owner response to the encoded recommendation', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: true, responseId: 1, requestId: 'req-1' })

    await postRecommendationResponse({
      recommendationId: 'ep-1:MOVE:acc:crypto:USDX',
      body: { response: 'executed', quantity: 2 },
    })

    expect(apiFetchMock).toHaveBeenCalledWith(
      '/dashboard/intelligence/recommendations/ep-1%3AMOVE%3Aacc%3Acrypto%3AUSDX/response',
      { method: 'POST', body: JSON.stringify({ response: 'executed', quantity: 2 }) }
    )
  })

  it('runs a manual decision cycle', async () => {
    apiFetchMock.mockResolvedValueOnce({
      ok: true,
      requestId: 'req',
      status: 'unchanged',
      episodeId: 'ep-1',
    })

    await postDecisionCycle()

    expect(apiFetchMock).toHaveBeenCalledWith('/dashboard/intelligence/cycle', {
      method: 'POST',
      body: JSON.stringify({ cadence: 'manual' }),
    })
  })
})

describe('decision settings reads', () => {
  const settings = (mode: 'demo' | 'admin') => ({ mode, household: null, policy: null })
  const instruments = (mode: 'demo' | 'admin') => ({ mode, items: [] })

  it('key the settings and instruments by mode, under the intelligence invalidation root', () => {
    expect(decisionSettingsQueryOptions({ mode: 'admin' }).queryKey).toEqual([
      'intelligence',
      'settings',
      'admin',
    ])
    expect(heldInstrumentsQueryOptions({ mode: 'demo' }).queryKey).toEqual([
      'intelligence',
      'instruments',
      'demo',
    ])
    expect(decisionSettingsQueryOptions({ mode: undefined }).queryFn).toBe(skipToken)
    expect(heldInstrumentsQueryOptions({ mode: undefined }).queryFn).toBe(skipToken)
  })

  it.each(['demo', 'admin'] as const)('reads the %s settings and instruments', async mode => {
    apiFetchMock.mockResolvedValueOnce(settings(mode)).mockResolvedValueOnce(instruments(mode))
    const queryClient = createQueryClient()

    await expect(queryClient.fetchQuery(decisionSettingsQueryOptions({ mode }))).resolves.toEqual(
      settings(mode)
    )
    await expect(queryClient.fetchQuery(heldInstrumentsQueryOptions({ mode }))).resolves.toEqual(
      instruments(mode)
    )
    expect(apiFetchMock).toHaveBeenNthCalledWith(1, '/dashboard/intelligence/settings')
    expect(apiFetchMock).toHaveBeenNthCalledWith(2, '/dashboard/intelligence/instruments')
  })

  it('refuses demo settings or instruments answered to an admin session', async () => {
    apiFetchMock.mockResolvedValueOnce(settings('demo')).mockResolvedValueOnce(instruments('demo'))
    const queryClient = createQueryClient()

    await expect(
      queryClient.fetchQuery(decisionSettingsQueryOptions({ mode: 'admin' }))
    ).rejects.toMatchObject({ status: 401, code: 'MODE_MISMATCH' })
    await expect(
      queryClient.fetchQuery(heldInstrumentsQueryOptions({ mode: 'admin' }))
    ).rejects.toMatchObject({ status: 401, code: 'MODE_MISMATCH' })
  })
})

describe('decision settings mutations', () => {
  it('posts a household version, a policy and an encoded instrument classification', async () => {
    apiFetchMock.mockResolvedValue({ ok: true, requestId: 'req' })
    const household = {
      essentialMonthlySpendEur: 2_200,
      monthlyNetIncomeEur: null,
      incomeStability: 'stable' as const,
      bufferMonthsOverride: null,
      riskTolerance: null,
      maxDrawdownTolerance: null,
      marginalTaxRate: null,
      taxParts: null,
      lepEligible: null,
    }
    const policy = {
      coreTargets: { equity: 1 },
      bands: {},
      singleLineCap: 0.1,
      singleLineBand: 0.02,
      cryptoCap: 0.05,
      satelliteCap: 0 as const,
      minActionGainEur: 20,
      rationale: 'Tout en actions mondiales.',
    }

    await postHouseholdProfile(household)
    await postInvestmentPolicy(policy)
    await postInstrumentClassification({
      instrumentId: 'isin:FR 0011/X',
      body: { assetClass: 'equity', isBroadIndex: true },
    })

    expect(apiFetchMock.mock.calls).toEqual([
      [
        '/dashboard/intelligence/settings/household',
        { method: 'POST', body: JSON.stringify(household) },
      ],
      ['/dashboard/intelligence/settings/policy', { method: 'POST', body: JSON.stringify(policy) }],
      [
        '/dashboard/intelligence/instruments/isin%3AFR%200011%2FX/classification',
        { method: 'POST', body: JSON.stringify({ assetClass: 'equity', isBroadIndex: true }) },
      ],
    ])
  })
})

describe('performance, report, Flash and lab reads', () => {
  const performance = (mode: 'demo' | 'admin') => ({ mode, edgeStatus: 'NO_DEMONSTRATED_EDGE' })
  const report = (mode: 'demo' | 'admin', month = '2026-10') => ({ mode, month, status: 'ready' })
  const lab = (mode: 'demo' | 'admin') => ({ mode, isolation: 'Isolé.' })
  const flash = (mode: 'demo' | 'admin') => ({
    mode,
    items: [],
    budgetUsedThisMonth: 1,
    budgetMonthly: 4,
    budgetExemptClasses: ['LIQUIDITY', 'REGULATORY', 'PLATFORM'],
  })

  it('key every read by mode under the intelligence root, and the report by month', () => {
    expect(performanceQueryOptions({ mode: 'admin' }).queryKey).toEqual([
      'intelligence',
      'performance',
      'admin',
    ])
    expect(monthlyReportQueryOptions({ mode: 'demo' }).queryKey).toEqual([
      'intelligence',
      'report',
      'current',
      'demo',
    ])
    expect(monthlyReportQueryOptions({ mode: 'admin', month: '2026-09' }).queryKey).toEqual([
      'intelligence',
      'report',
      '2026-09',
      'admin',
    ])
    expect(flashListQueryOptions({ mode: 'demo' }).queryKey).toEqual([
      'intelligence',
      'flash',
      'demo',
    ])
    expect(labQueryOptions({ mode: 'admin' }).queryKey).toEqual(['intelligence', 'lab', 'admin'])
    for (const options of [
      performanceQueryOptions({ mode: undefined }),
      monthlyReportQueryOptions({ mode: undefined }),
      flashListQueryOptions({ mode: undefined }),
      labQueryOptions({ mode: undefined }),
    ]) {
      expect(options.queryFn).toBe(skipToken)
    }
  })

  it.each(['demo', 'admin'] as const)(
    'reads the %s performance, report, Flash and lab',
    async mode => {
      apiFetchMock
        .mockResolvedValueOnce(performance(mode))
        .mockResolvedValueOnce(report(mode))
        .mockResolvedValueOnce(report(mode, '2026-09'))
        .mockResolvedValueOnce(flash(mode))
        .mockResolvedValueOnce(lab(mode))
      const queryClient = createQueryClient()

      await expect(queryClient.fetchQuery(performanceQueryOptions({ mode }))).resolves.toEqual(
        performance(mode)
      )
      await expect(queryClient.fetchQuery(monthlyReportQueryOptions({ mode }))).resolves.toEqual(
        report(mode)
      )
      await queryClient.fetchQuery(monthlyReportQueryOptions({ mode, month: '2026-09' }))
      await expect(queryClient.fetchQuery(flashListQueryOptions({ mode }))).resolves.toEqual(
        flash(mode)
      )
      await expect(queryClient.fetchQuery(labQueryOptions({ mode }))).resolves.toEqual(lab(mode))

      expect(apiFetchMock.mock.calls.map(([path]) => path)).toEqual([
        '/dashboard/intelligence/performance',
        '/dashboard/intelligence/report',
        '/dashboard/intelligence/report?month=2026-09',
        '/dashboard/intelligence/flash',
        '/dashboard/intelligence/lab',
      ])
    }
  )

  it('refuses a demo performance, report or lab answered to an admin session', async () => {
    apiFetchMock
      .mockResolvedValueOnce(performance('demo'))
      .mockResolvedValueOnce(report('demo'))
      .mockResolvedValueOnce(lab('demo'))
    const queryClient = createQueryClient()

    const lostSession = { status: 401, code: 'MODE_MISMATCH' }
    await expect(
      queryClient.fetchQuery(performanceQueryOptions({ mode: 'admin' }))
    ).rejects.toMatchObject(lostSession)
    await expect(
      queryClient.fetchQuery(monthlyReportQueryOptions({ mode: 'admin' }))
    ).rejects.toMatchObject(lostSession)
    await expect(queryClient.fetchQuery(labQueryOptions({ mode: 'admin' }))).rejects.toMatchObject(
      lostSession
    )
  })

  it('refuses a demo Flash list answered to an admin session', async () => {
    apiFetchMock.mockResolvedValueOnce(flash('demo'))

    await expect(
      createQueryClient().fetchQuery(flashListQueryOptions({ mode: 'admin' }))
    ).rejects.toMatchObject({ status: 401, code: 'MODE_MISMATCH' })
  })
})

describe('lab mutations', () => {
  it('posts a hypothesis, an encoded resolution and a thesis', async () => {
    apiFetchMock.mockResolvedValue({ ok: true, requestId: 'req' })
    const hypothesis = {
      title: 'Taux du livret',
      statement: 'Le taux baisse à la prochaine révision.',
      falsification: 'Le taux publié est égal ou supérieur.',
      probability: 0.7,
      resolvesOn: '2027-02-01',
      resolutionCriterion: 'Taux publié au Journal officiel.',
    }
    const thesis = {
      claim: 'Les frais de conversion baissent d’ici un an.',
      subject: 'Plateformes',
      assumptions: ['Les autorisations continuent.'],
      invalidation: ['Moins de trois plateformes autorisées.'],
      catalysts: [],
      evidenceFor: [],
      evidenceAgainst: [],
      reviewBy: '2027-01-15',
    }

    await postHypothesis(hypothesis)
    await postHypothesisResolution({
      hypothesisId: 'h 1/2',
      body: { occurred: true, evidence: 'Publié le 1er février.' },
    })
    await postThesis(thesis)

    expect(apiFetchMock.mock.calls).toEqual([
      [
        '/dashboard/intelligence/lab/hypotheses',
        { method: 'POST', body: JSON.stringify(hypothesis) },
      ],
      [
        '/dashboard/intelligence/lab/hypotheses/h%201%2F2/resolution',
        {
          method: 'POST',
          body: JSON.stringify({ occurred: true, evidence: 'Publié le 1er février.' }),
        },
      ],
      ['/dashboard/intelligence/lab/theses', { method: 'POST', body: JSON.stringify(thesis) }],
    ])
  })
})

describe('graph reads', () => {
  const KNOWN_AT = '2026-09-15T21:59:59.000Z'
  const status = (mode: 'demo' | 'admin') => ({ mode, enabled: true, entities: [] })
  const exposure = (mode: 'demo' | 'admin') => ({ mode, knownAt: KNOWN_AT, accounts: [] })
  const entity = (mode: 'demo' | 'admin') => ({ mode, statements: [], reach: [] })
  const changes = (mode: 'demo' | 'admin') => ({ mode, changes: [], truncated: false })

  it('key every read by instant, entity, distance or window and by mode, under the intelligence root', () => {
    expect(graphStatusQueryOptions({ mode: 'admin' }).queryKey).toEqual([
      'intelligence',
      'graph',
      'status',
      'admin',
    ])
    expect(graphExposureQueryOptions({ mode: 'demo', knownAt: undefined }).queryKey).toEqual([
      'intelligence',
      'graph',
      'exposure',
      'now',
      'demo',
    ])
    expect(
      graphEntityQueryOptions({
        mode: 'admin',
        entityKey: 'Venue:v1',
        knownAt: KNOWN_AT,
        hops: 3,
      }).queryKey
    ).toEqual(['intelligence', 'graph', 'entity', 'Venue:v1', KNOWN_AT, 3, 'admin'])
    expect(
      graphChangesQueryOptions({ mode: 'demo', from: 'a', to: 'b' }).queryKey.slice(0, 1)
    ).toEqual(intelligenceQueryKeys.all)
    for (const options of [
      graphStatusQueryOptions({ mode: undefined }),
      graphExposureQueryOptions({ mode: undefined, knownAt: undefined }),
      graphEntityQueryOptions({
        mode: undefined,
        entityKey: 'Venue:v1',
        knownAt: undefined,
        hops: 2,
      }),
      graphChangesQueryOptions({ mode: undefined, from: 'a', to: 'b' }),
    ]) {
      expect(options.queryFn).toBe(skipToken)
    }
  })

  it.each(['demo', 'admin'] as const)(
    'reads the %s graph with the encoded questions',
    async mode => {
      apiFetchMock
        .mockResolvedValueOnce(status(mode))
        .mockResolvedValueOnce(exposure(mode))
        .mockResolvedValueOnce(exposure(mode))
        .mockResolvedValueOnce(entity(mode))
        .mockResolvedValueOnce(changes(mode))
      const queryClient = createQueryClient()

      await queryClient.fetchQuery(graphStatusQueryOptions({ mode }))
      await queryClient.fetchQuery(graphExposureQueryOptions({ mode, knownAt: undefined }))
      await queryClient.fetchQuery(graphExposureQueryOptions({ mode, knownAt: KNOWN_AT }))
      await queryClient.fetchQuery(
        graphEntityQueryOptions({
          mode,
          entityKey: 'Instrument:crypto:USDX',
          knownAt: undefined,
          hops: 2,
        })
      )
      await queryClient.fetchQuery(
        graphChangesQueryOptions({ mode, from: '2026-08-16T21:59:59.000Z', to: KNOWN_AT })
      )

      expect(apiFetchMock.mock.calls.map(([path]) => path)).toEqual([
        '/dashboard/intelligence/graph/status',
        '/dashboard/intelligence/graph/exposure',
        '/dashboard/intelligence/graph/exposure?knownAt=2026-09-15T21%3A59%3A59.000Z',
        '/dashboard/intelligence/graph/entity?key=Instrument%3Acrypto%3AUSDX&hops=2',
        '/dashboard/intelligence/graph/changes?from=2026-08-16T21%3A59%3A59.000Z&to=2026-09-15T21%3A59%3A59.000Z',
      ])
    }
  )

  it('refuses a demo graph answered to an admin session', async () => {
    apiFetchMock
      .mockResolvedValueOnce(status('demo'))
      .mockResolvedValueOnce(exposure('demo'))
      .mockResolvedValueOnce(entity('demo'))
      .mockResolvedValueOnce(changes('demo'))
    const queryClient = createQueryClient()
    const lostSession = { status: 401, code: 'MODE_MISMATCH' }

    await expect(
      queryClient.fetchQuery(graphStatusQueryOptions({ mode: 'admin' }))
    ).rejects.toMatchObject(lostSession)
    await expect(
      queryClient.fetchQuery(graphExposureQueryOptions({ mode: 'admin', knownAt: undefined }))
    ).rejects.toMatchObject(lostSession)
    await expect(
      queryClient.fetchQuery(
        graphEntityQueryOptions({
          mode: 'admin',
          entityKey: 'Venue:v1',
          knownAt: undefined,
          hops: 1,
        })
      )
    ).rejects.toMatchObject(lostSession)
    await expect(
      queryClient.fetchQuery(graphChangesQueryOptions({ mode: 'admin', from: 'a', to: 'b' }))
    ).rejects.toMatchObject(lostSession)
  })

  it('never retries a switched-off projection, and retries an unreachable graph like any outage', () => {
    environmentManager.setIsServer(() => false)
    const failure = (code: string) =>
      new ApiRequestError({ message: 'x', status: 503, code, url: '/x', path: '/x' })

    expect(retryGraphRead(0, failure('GRAPH_PROJECTION_DISABLED'))).toBe(false)
    expect(retryGraphRead(0, failure('GRAPH_UNAVAILABLE'))).toBe(true)
    expect(retryGraphRead(3, failure('GRAPH_UNAVAILABLE'))).toBe(false)
  })
})

describe('retryTransient', () => {
  const failure = (status: number) =>
    new ApiRequestError({ message: 'x', status, url: '/x', path: '/x' })

  it('never retries a client error such as an unknown episode', () => {
    environmentManager.setIsServer(() => false)

    expect(retryTransient(0, failure(404))).toBe(false)
    expect(retryTransient(0, failure(401))).toBe(false)
  })

  it('retries a server failure in the browser only', () => {
    environmentManager.setIsServer(() => false)
    expect(retryTransient(0, failure(503))).toBe(true)
    expect(retryTransient(3, failure(503))).toBe(false)

    environmentManager.setIsServer(() => true)
    expect(retryTransient(0, failure(503))).toBe(false)
  })
})
