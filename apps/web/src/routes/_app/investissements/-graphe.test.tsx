// @vitest-environment jsdom

import type {
  GraphChangesDto,
  GraphEntityDto,
  GraphExposureDto,
  GraphStatementDto,
  GraphStatusDto,
} from '@finance-os/api-contract/intelligence'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps, ComponentType, ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authQueryKeys } from '@/features/auth-query-options'
import {
  graphChangesQueryOptions,
  graphExposureQueryOptions,
  graphStatusQueryOptions,
} from '@/features/intelligence/query-options'
import { ApiRequestError } from '@/lib/api'

const { apiFetchMock, navigateMock, searchState } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  navigateMock: vi.fn(),
  searchState: { current: {} as Record<string, unknown> },
}))

vi.mock('@/lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}))

// The page runs without a router: the file route exposes its options, search and navigation.
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: object) => ({
    options,
    useSearch: () => searchState.current,
    useNavigate: () => navigateMock,
  }),
  Link: ({
    children,
    to,
    search,
    hash,
    resetScroll: _resetScroll,
    ...props
  }: ComponentProps<'a'> & {
    to?: string
    search?: Record<string, unknown>
    hash?: string
    resetScroll?: boolean
    children?: ReactNode
  }) => {
    const query = new URLSearchParams(
      Object.entries(search ?? {}).flatMap(([name, value]) =>
        value === undefined ? [] : [[name, String(value)]]
      )
    ).toString()
    return (
      <a href={`${to}${query ? `?${query}` : ''}${hash ? `#${hash}` : ''}`} {...props}>
        {children}
      </a>
    )
  },
}))

import { Route } from './graphe'

afterEach(() => {
  cleanup()
  searchState.current = {}
  vi.useRealTimers()
})
beforeEach(() => {
  apiFetchMock.mockReset()
  navigateMock.mockReset()
})

type Mode = 'demo' | 'admin'
const GRAPH = '/dashboard/intelligence/graph'
const NOW = '2026-10-01T07:00:00.000Z'

const entity = (type: string, id: string, name: string | null = null) => ({
  key: `${type}:${id}`,
  type,
  id,
  name,
})

const statusOf = (mode: Mode, overrides: Partial<GraphStatusDto> = {}): GraphStatusDto => ({
  mode,
  engine: mode === 'demo' ? 'memory' : 'neo4j',
  enabled: true,
  lastAssertionId: 48,
  journalHeadId: 48,
  lag: 0,
  rebuildRequired: false,
  lastSnapshot: null,
  entitiesTruncated: false,
  entities: [
    entity('Account', 'demo-crypto', 'Portefeuille crypto'),
    entity('Account', 'demo-cto', 'Compte-titres'),
    entity('Venue', 'demo-platform-c', 'Plateforme C (fictive)'),
    entity('Venue', 'demo-broker-b', 'Courtier B (fictif)'),
    entity('Instrument', 'crypto:BTC', 'Bitcoin'),
    entity('Instrument', 'crypto:USDX', 'Stablecoin USDX (fictif)'),
    entity('Instrument', 'demo:stock-a', 'Action A'),
    entity('Recommendation', 'demo-2026-10:MOVE:demo-crypto:crypto:USDX'),
    entity('RegulatoryStatus', 'authorized'),
    entity('Wrapper', 'CRYPTO'),
  ],
  ...overrides,
})

const demoExposure = (knownAt = NOW): GraphExposureDto => ({
  mode: 'demo',
  knownAt,
  day: knownAt.slice(0, 10),
  accounts: [
    {
      id: 'demo-crypto',
      name: 'Portefeuille crypto',
      wrapper: 'CRYPTO',
      venue: {
        id: 'demo-platform-c',
        name: 'Plateforme C (fictive)',
        authorization: 'authorized',
        evidenceStatus: 'VERIFIED_FACT',
      },
      holdings: [
        {
          instrumentId: 'crypto:BTC',
          name: 'Bitcoin',
          quantity: '0.05',
          assetClass: 'crypto',
          classificationStatus: 'VERIFIED_FACT',
        },
        {
          instrumentId: 'crypto:USDX',
          name: 'Stablecoin USDX (fictif)',
          quantity: '900',
          assetClass: 'stablecoin',
          classificationStatus: 'VERIFIED_FACT',
        },
      ],
    },
    { id: 'demo-current', name: 'Compte courant', wrapper: 'CURRENT', venue: null, holdings: [] },
  ],
  venuesAtRisk: [],
  unclassifiedInstrumentIds: [],
  statementCount: 48,
})

const adminExposure = (): GraphExposureDto => ({
  mode: 'admin',
  knownAt: NOW,
  day: '2026-10-01',
  accounts: [
    {
      id: 'demo-cto',
      name: 'Compte-titres',
      wrapper: 'CTO',
      venue: {
        id: 'demo-broker-b',
        name: 'Courtier B (fictif)',
        authorization: 'struck_off',
        evidenceStatus: 'VERIFIED_FACT',
      },
      holdings: [
        {
          instrumentId: 'demo:stock-a',
          name: 'Action A',
          quantity: '60',
          assetClass: 'equity',
          classificationStatus: 'HYPOTHESIS',
        },
      ],
    },
    {
      id: 'demo-crypto',
      name: 'Portefeuille crypto',
      wrapper: 'CRYPTO',
      venue: {
        id: 'demo-platform-c',
        name: 'Plateforme C (fictive)',
        authorization: null,
        evidenceStatus: null,
      },
      holdings: [],
    },
  ],
  venuesAtRisk: [
    {
      venueId: 'demo-broker-b',
      authorization: 'struck_off',
      accountIds: ['demo-cto'],
      instrumentIds: ['demo:stock-a'],
    },
  ],
  unclassifiedInstrumentIds: ['demo:stock-a'],
  statementCount: 7,
})

const statement = (
  overrides: Pick<GraphStatementDto, 'assertionId' | 'predicate' | 'subject' | 'object'> &
    Partial<GraphStatementDto>
): GraphStatementDto => ({
  version: 1,
  status: 'AUTHORITATIVE_FACT',
  method: 'ledger',
  confidence: null,
  validFrom: null,
  validTo: null,
  recordedFrom: '2026-09-01T06:00:00.000Z',
  recordedTo: null,
  episodeId: 'decision:demo-2026-09',
  properties: null,
  change: 'added',
  ...overrides,
})

const venueEntity = (mode: Mode, knownAt = NOW): GraphEntityDto => ({
  mode,
  entity: entity('Venue', 'demo-platform-c', 'Plateforme C (fictive)'),
  statements: [
    statement({
      assertionId: 8,
      predicate: 'CUSTODIED_AT',
      subject: { type: 'Account', id: 'demo-crypto' },
      object: { type: 'Venue', id: 'demo-platform-c' },
    }),
    statement({
      assertionId: 21,
      predicate: 'HAS_AUTHORIZATION',
      subject: { type: 'Venue', id: 'demo-platform-c' },
      object: { type: 'RegulatoryStatus', id: 'authorized' },
      status: 'VERIFIED_FACT',
      method: 'registry',
      recordedFrom: '2026-10-01T06:00:00.020Z',
    }),
  ],
  sources: [
    {
      id: 'decision:demo-2026-09',
      sourceKind: 'ledger',
      title: 'Décision du 2026-09-01',
      url: null,
      availableAt: '2026-09-01T06:00:00.000Z',
    },
  ],
  knownAt,
  reach: [
    { key: 'Account:demo-crypto', type: 'Account', id: 'demo-crypto', hops: 1 },
    { key: 'RegulatoryStatus:authorized', type: 'RegulatoryStatus', id: 'authorized', hops: 1 },
    { key: 'Instrument:crypto:USDX', type: 'Instrument', id: 'crypto:USDX', hops: 2 },
  ],
})

const changesOf = (mode: Mode, path: string, overrides: Partial<GraphChangesDto> = {}) => {
  const params = new URL(path, 'http://web.test').searchParams
  return {
    mode,
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    changes: [
      statement({
        assertionId: 40,
        predicate: 'RECOMMENDS',
        subject: { type: 'DecisionEpisode', id: 'demo-2026-10' },
        object: { type: 'Recommendation', id: 'demo-2026-10:MOVE:demo-crypto:crypto:USDX' },
        method: 'rule',
        recordedFrom: '2026-10-01T06:00:00.040Z',
        episodeId: 'decision:demo-2026-10',
      }),
      statement({
        assertionId: 41,
        version: 2,
        predicate: 'HOLDS',
        subject: { type: 'Account', id: 'demo-crypto' },
        object: { type: 'Instrument', id: 'crypto:BTC' },
        status: 'OUTDATED',
        validTo: '2026-10-01',
        recordedFrom: '2026-10-01T06:00:00.041Z',
        properties: { quantity: '0.05' },
        change: 'ended',
      }),
    ],
    truncated: false,
    ...overrides,
  } satisfies GraphChangesDto
}

type Handlers = Partial<
  Record<'status' | 'exposure' | 'entity' | 'changes', (path: string) => Promise<unknown>>
>

const answer = (mode: Mode, handlers: Handlers) => (path: string) => {
  if (path === '/auth/me') {
    return Promise.resolve({
      mode,
      user: mode === 'admin' ? { email: 'owner@example.test', displayName: 'Owner' } : null,
    })
  }
  const resource = /^\/dashboard\/intelligence\/graph\/(status|exposure|entity|changes)\b/.exec(
    path
  )?.[1] as keyof Handlers | undefined
  const handler = resource ? handlers[resource] : undefined
  return handler ? handler(path) : Promise.reject(new Error(`Unexpected API call: ${path}`))
}

const demoHandlers: Handlers = {
  status: () => Promise.resolve(statusOf('demo')),
  exposure: () => Promise.resolve(demoExposure()),
  entity: () => Promise.resolve(venueEntity('demo')),
  changes: path => Promise.resolve(changesOf('demo', path)),
}

const createClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })

const renderPage = () => {
  const Page = Route.options.component as ComponentType
  render(
    <QueryClientProvider client={createClient()}>
      <Page />
    </QueryClientProvider>
  )
}

const calledPaths = () => apiFetchMock.mock.calls.map(([path]) => String(path))
const graphFailure = (path: string, status: number, code: string, message: string) =>
  new ApiRequestError({
    message,
    status,
    code,
    url: `http://api-internal:3001${path}`,
    path,
    bodyPreview: JSON.stringify({ ok: false, code, message }),
  })

describe('Household graph page (demo)', () => {
  it('shows the projection, the exposure of the demo accounts and what changed, as known now', async () => {
    apiFetchMock.mockImplementation(answer('demo', demoHandlers))
    renderPage()

    const exposure = await screen.findByRole('region', { name: 'Exposition du foyer' })
    expect(screen.getByText('Démo')).toBeTruthy()
    expect(
      screen.getByText('Démo : graphe construit à partir des décisions fictives.')
    ).toBeTruthy()

    const projection = screen.getByRole('region', { name: 'Projection' })
    expect(within(projection).getByText('Graphe de démonstration, en mémoire')).toBeTruthy()
    expect(within(projection).getByText('À jour')).toBeTruthy()
    expect(within(projection).getByText('Aucune vérification enregistrée')).toBeTruthy()

    // The instant is the one the API answered for: the page never reads the clock.
    const instant = screen.getByRole('region', { name: 'Tel que connu le' })
    expect(within(instant).getByText(/1 oct\. 2026.*09:00/)).toBeTruthy()
    expect(within(instant).getByText('(maintenant)')).toBeTruthy()
    expect((within(instant).getByLabelText('Date') as HTMLInputElement).value).toBe('2026-10-01')
    expect(calledPaths()).toContain(`${GRAPH}/exposure`)

    expect(within(exposure).getByText('48 énoncés valables')).toBeTruthy()
    expect(
      within(exposure).getByText('Toutes les plateformes connues sont autorisées')
    ).toBeTruthy()
    expect(within(exposure).getByText('Toutes les lignes détenues sont classées')).toBeTruthy()
    expect(within(exposure).getByRole('link', { name: 'Portefeuille crypto' })).toBeTruthy()
    expect(within(exposure).getByText('Conservé chez Plateforme C (fictive)')).toBeTruthy()
    expect(within(exposure).getByText('0,05')).toBeTruthy()
    expect(within(exposure).getByText('Stablecoins')).toBeTruthy()
    expect(within(exposure).getByText('Sans plateforme')).toBeTruthy()
    expect(within(exposure).queryByText(/€/)).toBeNull()

    // The changes window ends at the API's instant and starts 30 days before it.
    const changes = screen.getByRole('region', { name: 'Ce qui a changé' })
    expect(await within(changes).findByText('2 changements')).toBeTruthy()
    expect(calledPaths()).toContain(
      `${GRAPH}/changes?from=2026-09-01T07%3A00%3A00.000Z&to=2026-10-01T07%3A00%3A00.000Z`
    )
    const [recommends, ended] = within(changes).getAllByRole('listitem')
    expect(recommends?.textContent).toContain(
      'Décision demo-2026-10 recommande Déplacer Stablecoin USDX (fictif), décision demo-2026-10'
    )
    expect(ended?.textContent).toContain('Clos')
    expect(ended?.textContent).toContain('Portefeuille crypto détient Bitcoin, quantité 0,05')
    expect(ended?.textContent).toContain('Périmé')
    expect(ended?.textContent).toContain('Fin de validité le 1 oct. 2026')

    expect(
      screen.getByText(
        'Choisissez une entité pour voir son historique, ses sources et son voisinage.'
      )
    ).toBeTruthy()
    expect(calledPaths().some(path => path.startsWith(`${GRAPH}/entity`))).toBe(false)
  })

  it('opens an entity through the URL from the grouped, searchable index', async () => {
    apiFetchMock.mockImplementation(answer('demo', demoHandlers))
    renderPage()

    const index = await screen.findByRole('navigation', { name: 'Entités du graphe' })
    expect(within(index).getByText('Comptes')).toBeTruthy()
    expect(within(index).getByText('Plateformes')).toBeTruthy()
    expect(
      within(index).getByRole('link', { name: 'Plateforme C (fictive)' }).getAttribute('href')
    ).toBe('/investissements/graphe?entity=Venue%3Ademo-platform-c#graph-entity')

    fireEvent.change(screen.getByLabelText('Rechercher une entité'), { target: { value: 'usdx' } })
    expect(within(index).queryByRole('link', { name: 'Bitcoin' })).toBeNull()
    expect(within(index).getByRole('link', { name: 'Stablecoin USDX (fictif)' })).toBeTruthy()
    expect(
      within(index).getByRole('link', {
        name: 'Déplacer Stablecoin USDX (fictif), décision demo-2026-10',
      })
    ).toBeTruthy()
  })

  it('shows the selected entity: history with its known and valid times, sources and reach', async () => {
    searchState.current = { entity: 'Venue:demo-platform-c' }
    apiFetchMock.mockImplementation(answer('demo', demoHandlers))
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Plateforme C (fictive)' })).toBeTruthy()
    expect(calledPaths()).toContain(`${GRAPH}/entity?key=Venue%3Ademo-platform-c&hops=2`)

    const history = screen.getByRole('region', { name: 'Historique des énoncés' })
    const [custody, authorization] = within(history).getAllByRole('listitem')
    expect(custody?.textContent).toContain(
      'Portefeuille crypto conservé chez Plateforme C (fictive)'
    )
    expect(custody?.textContent).toContain('Ajouté')
    expect(custody?.textContent).toContain('Fait de référence')
    expect(custody?.textContent).toContain('Enregistré le 1 sept. 2026')
    // An unbounded validity is the default: only a bounded one is stated.
    expect(custody?.textContent).not.toMatch(/Valable|Fin de validité/)
    expect(authorization?.textContent).toContain(
      'Plateforme C (fictive) statut réglementaire Autorisée'
    )
    expect(authorization?.textContent).toContain('Fait vérifié')
    expect(authorization?.textContent).toContain('Registre')

    const sources = screen.getByRole('region', { name: 'Sources' })
    expect(within(sources).getByText('Décision du 2026-09-01')).toBeTruthy()
    expect(within(sources).queryByRole('link')).toBeNull()

    const reach = screen.getByRole('region', { name: 'Voisinage' })
    expect(within(reach).getByText('À 1 lien')).toBeTruthy()
    expect(within(reach).getByText('À 2 liens')).toBeTruthy()
    expect(
      within(reach).getByRole('link', { name: 'Stablecoin USDX (fictif)' }).getAttribute('href')
    ).toBe('/investissements/graphe?entity=Instrument%3Acrypto%3AUSDX#graph-entity')
    expect(
      within(screen.getByRole('navigation', { name: 'Entités du graphe' }))
        .getByRole('link', { name: 'Plateforme C (fictive)' })
        .getAttribute('aria-current')
    ).toBe('true')

    fireEvent.click(within(reach).getByRole('radio', { name: '3 liens' }))
    expect(navigateMock).toHaveBeenCalledWith({
      search: { entity: 'Venue:demo-platform-c', hops: 3 },
      resetScroll: false,
    })
  })

  it('reads every view as known at the chosen instant and moves it from the date control', async () => {
    const knownAt = '2026-09-15T21:59:59.000Z'
    searchState.current = { knownAt, entity: 'Venue:demo-platform-c', days: 7 }
    apiFetchMock.mockImplementation(
      answer('demo', {
        ...demoHandlers,
        exposure: () => Promise.resolve(demoExposure(knownAt)),
        entity: () => Promise.resolve(venueEntity('demo', knownAt)),
      })
    )
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Plateforme C (fictive)' })).toBeTruthy()
    const encoded = '2026-09-15T21%3A59%3A59.000Z'
    expect(calledPaths()).toEqual(
      expect.arrayContaining([
        `${GRAPH}/exposure?knownAt=${encoded}`,
        `${GRAPH}/entity?key=Venue%3Ademo-platform-c&knownAt=${encoded}&hops=2`,
        `${GRAPH}/changes?from=2026-09-08T21%3A59%3A59.000Z&to=${encoded}`,
      ])
    )
    const instant = screen.getByRole('region', { name: 'Tel que connu le' })
    expect(within(instant).queryByText('(maintenant)')).toBeNull()
    expect((within(instant).getByLabelText('Date') as HTMLInputElement).value).toBe('2026-09-15')

    // A version recorded after the instant read is marked as such.
    const history = screen.getByRole('region', { name: 'Historique des énoncés' })
    expect(within(history).getAllByText('Connu après cette date')).toHaveLength(1)

    fireEvent.change(within(instant).getByLabelText('Date'), { target: { value: '2026-09-01' } })
    fireEvent.click(within(instant).getByRole('button', { name: 'Afficher' }))
    expect(navigateMock).toHaveBeenLastCalledWith({
      search: { knownAt: '2026-09-01T21:59:59.000Z', entity: 'Venue:demo-platform-c', days: 7 },
      resetScroll: false,
    })

    fireEvent.click(within(instant).getByRole('button', { name: 'Revenir à maintenant' }))
    expect(navigateMock).toHaveBeenLastCalledWith({
      search: { entity: 'Venue:demo-platform-c', days: 7 },
      resetScroll: false,
    })
  })

  it('says when an entity is not in the graph', async () => {
    searchState.current = { entity: 'Venue:nowhere' }
    apiFetchMock.mockImplementation(
      answer('demo', {
        ...demoHandlers,
        entity: path =>
          Promise.reject(graphFailure(path, 404, 'NOT_FOUND', 'No such entity in the graph')),
      })
    )
    renderPage()

    expect(await screen.findByText('Entité introuvable dans le graphe')).toBeTruthy()
    expect(screen.getByText('Choisissez une autre entité dans la liste.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/No such entity|api-internal/)
  })
})

describe('Household graph page (admin)', () => {
  it('shows the lag, the last verification, venues at risk and unclassified lines', async () => {
    apiFetchMock.mockImplementation(
      answer('admin', {
        status: () =>
          Promise.resolve(
            statusOf('admin', {
              lastAssertionId: 46,
              lag: 2,
              rebuildRequired: true,
              entitiesTruncated: true,
              lastSnapshot: {
                id: 'snap-1',
                builtAt: '2026-10-01T05:00:00.000Z',
                status: 'ready',
                nodeCount: 30,
                edgeCount: 46,
                fingerprint: 'f'.repeat(64),
              },
            })
          ),
        exposure: () => Promise.resolve(adminExposure()),
        changes: path => Promise.resolve(changesOf('admin', path, { truncated: true })),
      })
    )
    renderPage()

    const projection = await screen.findByRole('region', { name: 'Projection' })
    expect(within(projection).getByText('Neo4j')).toBeTruthy()
    expect(within(projection).getByText('2 énoncés en attente')).toBeTruthy()
    expect(within(projection).getByText('Vérifiée')).toBeTruthy()
    expect(within(projection).getByText('30 entités, 46 relations')).toBeTruthy()
    expect(within(projection).getByText('Reconstruction requise')).toBeTruthy()
    expect(screen.queryByText('Démo')).toBeNull()

    const risk = await screen.findByRole('region', { name: 'Plateformes à risque' })
    expect(within(risk).getByRole('link', { name: 'Courtier B (fictif)' })).toBeTruthy()
    expect(within(risk).getByText('Radiée')).toBeTruthy()
    expect(within(risk).getByText('Comptes : Compte-titres')).toBeTruthy()
    expect(within(risk).getByText('Lignes : Action A')).toBeTruthy()
    // A venue without any authorization statement is listed too, never presented as authorized.
    expect(within(risk).getByRole('link', { name: 'Plateforme C (fictive)' })).toBeTruthy()
    expect(within(risk).getByText('Statut inconnu')).toBeTruthy()
    expect(within(risk).getByText('Comptes : Portefeuille crypto')).toBeTruthy()
    expect(within(risk).getByText('Aucune ligne détenue')).toBeTruthy()

    const unclassified = screen.getByRole('region', { name: 'Lignes non classées' })
    expect(within(unclassified).getByRole('link', { name: 'Action A' })).toBeTruthy()
    expect(within(unclassified).getByText('Actions, hypothèse')).toBeTruthy()
    expect(screen.getByText('hypothèse')).toBeTruthy()

    const changes = screen.getByRole('region', { name: 'Ce qui a changé' })
    expect(
      await within(changes).findByText(
        'Liste tronquée : seuls les premiers changements de la période sont affichés'
      )
    ).toBeTruthy() // A larger graph than the index lists says so.
    expect(screen.getByText(/^Liste partielle du graphe/)).toBeTruthy()
  })

  it.each([
    [
      'the status says the projection is off',
      {
        status: () => Promise.resolve(statusOf('admin', { enabled: false, entities: [] })),
        exposure: (path: string) =>
          Promise.reject(
            graphFailure(
              path,
              503,
              'GRAPH_PROJECTION_DISABLED',
              'The graph projection is switched off'
            )
          ),
      },
    ],
    [
      'a read answers 503 GRAPH_PROJECTION_DISABLED',
      {
        status: () => Promise.resolve(statusOf('admin')),
        exposure: (path: string) =>
          Promise.reject(
            graphFailure(
              path,
              503,
              'GRAPH_PROJECTION_DISABLED',
              'The graph projection is switched off'
            )
          ),
      },
    ],
  ] as const)(
    'shows a disabled projection when %s, and decisions stay usable',
    async (_case, handlers) => {
      apiFetchMock.mockImplementation(answer('admin', handlers))
      renderPage()

      expect(await screen.findByText('Projection du graphe désactivée')).toBeTruthy()
      expect(
        screen.getByText(
          'Les décisions ne dépendent pas du graphe : elles restent calculées et consultables normalement.'
        )
      ).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy()
      expect(screen.queryByRole('region', { name: 'Exposition du foyer' })).toBeNull()
      expect(document.body.textContent).not.toMatch(/switched off|api-internal/)
      // Nothing else is asked from a switched-off graph, and the refusal is not retried.
      expect(calledPaths().filter(path => path.startsWith(`${GRAPH}/exposure`))).toHaveLength(1)
      expect(calledPaths().some(path => /graph\/(entity|changes)/.test(path))).toBe(false)
    }
  )

  it('shows an unreachable graph with a retry and no internal detail', async () => {
    let reachable = false
    const unavailable = (path: string) =>
      Promise.reject(
        graphFailure(path, 503, 'GRAPH_UNAVAILABLE', 'The graph database is unavailable')
      )
    apiFetchMock.mockImplementation(
      answer('admin', {
        status: path => (reachable ? Promise.resolve(statusOf('admin')) : unavailable(path)),
        exposure: path => (reachable ? Promise.resolve(adminExposure()) : unavailable(path)),
        changes: path => Promise.resolve(changesOf('admin', path)),
      })
    )
    renderPage()

    expect(await screen.findByText('Graphe indisponible')).toBeTruthy()
    expect(screen.getByText(/Les décisions ne dépendent pas du graphe/)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/api-internal|graph database|Neo4j|503/)

    reachable = true
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('region', { name: 'Exposition du foyer' })).toBeTruthy()
    expect(screen.queryByText('Graphe indisponible')).toBeNull()
  })

  it('refuses a demo graph answered to the admin session', async () => {
    apiFetchMock.mockImplementation(answer('admin', demoHandlers))
    renderPage()

    expect(await screen.findByText('Exposition indisponible')).toBeTruthy()
    expect(screen.getByText('État de la projection indisponible')).toBeTruthy()
    await waitFor(() => expect(screen.getByText('Changements indisponibles')).toBeTruthy())
    expect(screen.queryByText('Portefeuille crypto')).toBeNull()
    expect(screen.queryByText('Graphe de démonstration, en mémoire')).toBeNull()
  })
})

describe('Household graph page on the server', () => {
  it('renders the same markup whatever the clock says', () => {
    const Page = Route.options.component as ComponentType
    const serverRender = () => {
      const queryClient = createClient()
      queryClient.setQueryData(authQueryKeys.me(), { mode: 'demo', user: null })
      queryClient.setQueryData(graphStatusQueryOptions({ mode: 'demo' }).queryKey, statusOf('demo'))
      queryClient.setQueryData(
        graphExposureQueryOptions({ mode: 'demo', knownAt: undefined }).queryKey,
        demoExposure()
      )
      const window = { from: '2026-09-01T07:00:00.000Z', to: NOW }
      queryClient.setQueryData(
        graphChangesQueryOptions({ mode: 'demo', ...window }).queryKey,
        changesOf('demo', `/x?from=${window.from}&to=${window.to}`)
      )
      return renderToString(
        <QueryClientProvider client={queryClient}>
          <Page />
        </QueryClientProvider>
      )
    }

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-03-01T12:00:00Z'))
    const first = serverRender()
    vi.setSystemTime(new Date('2031-07-14T23:30:00Z'))
    const second = serverRender()

    expect(second).toBe(first)
    expect(first).toContain('Exposition du foyer')
    expect(first).toContain('2 changements')
    // The picker bound needs today's date: it only appears once the client has taken over.
    expect(first).not.toContain('max=')
    expect(apiFetchMock).not.toHaveBeenCalled()
  })
})
