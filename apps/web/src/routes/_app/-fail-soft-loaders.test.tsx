// @vitest-environment jsdom

import { dehydrate, environmentManager, QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

// Loaders run directly, without a router: a file route only needs to expose its options.
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({ options }),
}))

import { authQueryKeys } from '@/features/auth-query-options'
import { Route as CoutsRoute } from './couts'
import { Route as ChatRoute } from './ia/chat'
import { Route as AdvisorRoute } from './ia/index'
import { Route as LaboratoireRoute } from './ia/laboratoire'
import { Route as MemoireRoute } from './ia/memoire/index'
import { Route as TradingLabRoute } from './ia/trading-lab'
import { Route as FlashRoute } from './investissements/flash'
import { Route as GraphRoute } from './investissements/graphe'
import { Route as PerformanceRoute } from './investissements/performance'
import { Route as RapportRoute } from './investissements/rapport'
import { Route as SimulationRoute } from './investissements/simulation'
import { Route as SocialIntelligenceRoute } from './social-intelligence'

const initialIsServer = environmentManager.isServer()

afterEach(() => {
  environmentManager.setIsServer(() => initialIsServer)
})

// What an SSR read failure carries: the internal API URL and a response preview, which must
// never be serialized into the page through the dehydrated query cache.
const failure = (path: string) =>
  new ApiRequestError({
    message: 'Database query failed',
    status: 500,
    code: 'DATABASE_ERROR',
    url: `http://api-internal:3001${path}`,
    path,
    bodyPreview: '{"code":"DATABASE_ERROR","message":"relation does not exist"}',
  })

// Admin session whose every panel read fails.
const respond = (path: string) => {
  if (path === '/auth/me') {
    return Promise.resolve({
      mode: 'admin',
      user: { email: 'owner@example.test', displayName: 'Owner' },
    })
  }
  return Promise.reject(failure(path))
}

type PageCase = {
  page: string
  loader: unknown
  /** Each panel endpoint the loader must have tried (prefix match). */
  panels: string[]
  /** The auth read stays strict and cached when the loader resolves the mode. */
  readsAuth: boolean
}

const PAGES: PageCase[] = [
  {
    page: 'Coûts',
    loader: CoutsRoute.options.loader,
    panels: ['/dashboard/advisor/spend', '/dashboard/costs/overview'],
    readsAuth: true,
  },
  {
    page: 'IA (Advisor)',
    loader: AdvisorRoute.options.loader,
    // The current decision leads; the legacy plan is read as history (no strategy prefetch).
    panels: ['/dashboard/intelligence/investments', '/dashboard/advisor/investment-plan/latest'],
    readsAuth: true,
  },
  {
    page: 'Chat',
    loader: ChatRoute.options.loader,
    panels: ['/dashboard/advisor?', '/dashboard/advisor/chat?'],
    readsAuth: true,
  },
  {
    page: 'Mémoire',
    loader: MemoireRoute.options.loader,
    panels: ['/dashboard/advisor/knowledge/graph'],
    readsAuth: true,
  },
  {
    page: 'Social Intelligence',
    loader: SocialIntelligenceRoute.options.loader,
    panels: ['/dashboard/signals/sources', '/dashboard/signals/items'],
    readsAuth: true,
  },
  {
    page: 'Trading Lab',
    loader: TradingLabRoute.options.loader,
    panels: [
      '/dashboard/trading-lab/strategies',
      '/dashboard/trading-lab/backtests',
      '/dashboard/trading-lab/scenarios',
      '/dashboard/trading-lab/capabilities',
      '/dashboard/trading-lab/attention',
    ],
    readsAuth: false,
  },
  {
    page: 'Performance',
    loader: PerformanceRoute.options.loader,
    panels: ['/dashboard/intelligence/performance'],
    readsAuth: true,
  },
  {
    page: 'Rapport mensuel',
    loader: RapportRoute.options.loader,
    panels: ['/dashboard/intelligence/report'],
    readsAuth: true,
  },
  {
    page: 'Flash',
    loader: FlashRoute.options.loader,
    panels: ['/dashboard/intelligence/flash'],
    readsAuth: true,
  },
  {
    page: 'Simulation',
    loader: SimulationRoute.options.loader,
    panels: ['/dashboard/simulation/state', '/dashboard/intelligence/investments'],
    readsAuth: true,
  },
  {
    page: 'Graphe du foyer',
    loader: GraphRoute.options.loader,
    // The changes window ends at the instant of the exposure answer: no exposure, no changes read.
    panels: ['/dashboard/intelligence/graph/status', '/dashboard/intelligence/graph/exposure'],
    readsAuth: true,
  },
  {
    page: 'Laboratoire',
    loader: LaboratoireRoute.options.loader,
    panels: ['/dashboard/intelligence/lab'],
    readsAuth: true,
  },
]

const runLoader = (loader: unknown, queryClient: QueryClient) => {
  if (typeof loader !== 'function') throw new Error('The route has no loader function')
  // `deps` is empty: search-driven loaders (the monthly report) read their defaults.
  return (
    loader as (match: {
      context: { queryClient: QueryClient }
      deps: Record<string, never>
    }) => Promise<unknown>
  )({ context: { queryClient }, deps: {} })
}

describe('fail-soft loaders on the server', () => {
  beforeEach(() => {
    apiFetchMock.mockReset()
    apiFetchMock.mockImplementation(respond)
    environmentManager.setIsServer(() => true)
  })

  it.each(PAGES)(
    '$page resolves when its panels fail and dehydrates no failed query',
    async ({ loader, panels, readsAuth }) => {
      const queryClient = new QueryClient()

      await expect(runLoader(loader, queryClient)).resolves.toBeUndefined()

      const requested = apiFetchMock.mock.calls.map(([path]) => String(path))
      for (const panel of panels) {
        expect(requested.some(path => path.startsWith(panel))).toBe(true)
      }
      // The router SSR integration dehydrates every cached query, errored ones included.
      const dehydrated = dehydrate(queryClient, { shouldDehydrateQuery: () => true })
      expect(dehydrated.queries.filter(query => query.state.status === 'error')).toEqual([])
      expect(JSON.stringify(dehydrated)).not.toMatch(/api-internal|DATABASE_ERROR/)
      expect(dehydrated.queries.map(query => query.queryKey)).toEqual(
        readsAuth ? [authQueryKeys.me()] : []
      )
    }
  )
})
