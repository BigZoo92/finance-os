/**
 * RIFT//OS data access: TanStack Query factories over the `/rift/*` API.
 * Public reads work in both modes (the API decides published, showcase or
 * private from the session); owner mutations are admin-only on the server.
 */
import type { CoachQuestionId, HeatmapKind } from '@finance-os/rift/analytics'
import type { RiftViews } from '@finance-os/rift/dto'
import type { RankTier, Role } from '@finance-os/rift/static'
import { mutationOptions, type QueryClient, queryOptions } from '@tanstack/react-query'
import { authMeQueryOptions } from '@/features/auth-query-options'
import { type AuthViewState, resolveAuthViewState } from '@/features/auth-view-state'
import { apiFetch } from '@/lib/api'
import { useAuthViewState } from '../shared/use-shell-state'

/** `degraded` is set by the API for the owner only, when storage failed and the showcase is served. */
export type RiftOverview = ReturnType<RiftViews['overview']> & { degraded?: boolean }
export type RiftGames = ReturnType<RiftViews['games']>
export type RiftGame = NonNullable<ReturnType<RiftViews['game']>>
export type RiftIdentity = ReturnType<RiftViews['identity']>
export type RiftChampions = ReturnType<RiftViews['champions']>
export type RiftChampion = ReturnType<RiftViews['champion']>
export type RiftMeta = ReturnType<RiftViews['meta']>
export type RiftBuilds = ReturnType<RiftViews['builds']>
export type RiftPatches = ReturnType<RiftViews['patches']>
export type RiftDiscoveries = ReturnType<RiftViews['discoveries']>
export type RiftCoach = ReturnType<RiftViews['coach']>
export type RiftProgression = ReturnType<RiftViews['progression']>
export type RiftMuseum = ReturnType<RiftViews['museum']>
export type RiftLab = ReturnType<RiftViews['lab']>
export type RiftNotebookResult = ReturnType<RiftViews['notebook']>
export type RiftHeatmap = ReturnType<RiftViews['heatmap']>
export type RiftDuo = ReturnType<RiftViews['duo']>

export type GamesSearch = {
  championId?: number | undefined
  role?: Role | undefined
  patch?: string | undefined
  result?: 'win' | 'loss' | undefined
  offset?: number | undefined
}
export type MetaSearch = {
  patch?: string | undefined
  tier?: RankTier | undefined
  role?: Role | undefined
}

const toQuery = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params))
    if (value !== undefined) search.set(key, String(value))
  const text = search.toString()
  return text ? `?${text}` : ''
}

/**
 * Access scope of a Rift read, carried by every query key. The API picks published, showcase or
 * private data from the session, so the same URL answers differently for the owner and a
 * visitor: without the scope in the key, a cached owner view would stay rendered after the
 * session expires (public reads never fail with 401). `pending` (auth not resolved yet) never
 * shares an entry with a resolved scope. A cache label only: the server still decides the data.
 */
export type RiftScope = 'owner' | 'public' | 'pending'

export const riftScopeFromView = (view: AuthViewState): RiftScope =>
  view === 'admin' ? 'owner' : view === 'demo' ? 'public' : 'pending'

/** Scope of the current session, from the shared `/auth/me` query (SSR prewarmed). */
export const useRiftScope = (): RiftScope => riftScopeFromView(useAuthViewState())

export const riftKeys = {
  all: ['rift'] as const,
  scope: (scope: RiftScope) => [...riftKeys.all, scope] as const,
  overview: (scope: RiftScope) => [...riftKeys.scope(scope), 'overview'] as const,
  games: (scope: RiftScope, search: GamesSearch) =>
    [...riftKeys.scope(scope), 'games', search] as const,
  game: (scope: RiftScope, matchId: string, minute: number) =>
    [...riftKeys.scope(scope), 'game', matchId, minute] as const,
  identity: (scope: RiftScope) => [...riftKeys.scope(scope), 'identity'] as const,
  champions: (scope: RiftScope, role?: Role) =>
    [...riftKeys.scope(scope), 'champions', role ?? null] as const,
  champion: (scope: RiftScope, championId: number) =>
    [...riftKeys.scope(scope), 'champion', championId] as const,
  meta: (scope: RiftScope, search: MetaSearch) =>
    [...riftKeys.scope(scope), 'meta', search] as const,
  builds: (scope: RiftScope, championId?: number, role?: Role) =>
    [...riftKeys.scope(scope), 'builds', championId ?? null, role ?? null] as const,
  patches: (scope: RiftScope) => [...riftKeys.scope(scope), 'patches'] as const,
  discoveries: (scope: RiftScope) => [...riftKeys.scope(scope), 'discoveries'] as const,
  coach: (scope: RiftScope, question: CoachQuestionId, championId?: number) =>
    [...riftKeys.scope(scope), 'coach', question, championId ?? null] as const,
  progression: (scope: RiftScope) => [...riftKeys.scope(scope), 'progression'] as const,
  museum: (scope: RiftScope) => [...riftKeys.scope(scope), 'museum'] as const,
  lab: (scope: RiftScope) => [...riftKeys.scope(scope), 'lab'] as const,
  heatmap: (scope: RiftScope, kind: HeatmapKind, championId?: number) =>
    [...riftKeys.scope(scope), 'heatmap', kind, championId ?? null] as const,
  duo: (scope: RiftScope) => [...riftKeys.scope(scope), 'duo'] as const,
  /** Owner-only reads (settings, publication preview), enabled for the admin session alone. */
  ownerSettings: () => [...riftKeys.scope('owner'), 'settings'] as const,
  ownerPreview: () => [...riftKeys.scope('owner'), 'settings', 'preview'] as const,
}

const STALE = 60_000
const read =
  <T>(path: string) =>
  () =>
    apiFetch<T>(`/rift${path}`)

export const riftQueries = {
  overview: (scope: RiftScope) =>
    queryOptions({
      queryKey: riftKeys.overview(scope),
      queryFn: read<RiftOverview>('/overview'),
      staleTime: STALE,
    }),
  games: (scope: RiftScope, search: GamesSearch) =>
    queryOptions({
      queryKey: riftKeys.games(scope, search),
      queryFn: read<RiftGames>(`/games${toQuery({ ...search, limit: 30 })}`),
      staleTime: STALE,
    }),
  game: (scope: RiftScope, matchId: string, minute: number) =>
    queryOptions({
      queryKey: riftKeys.game(scope, matchId, minute),
      queryFn: read<RiftGame>(`/games/${encodeURIComponent(matchId)}${toQuery({ minute })}`),
      staleTime: STALE,
    }),
  identity: (scope: RiftScope) =>
    queryOptions({
      queryKey: riftKeys.identity(scope),
      queryFn: read<RiftIdentity>('/identity'),
      staleTime: STALE,
    }),
  champions: (scope: RiftScope, role?: Role) =>
    queryOptions({
      queryKey: riftKeys.champions(scope, role),
      queryFn: read<RiftChampions>(`/champions${toQuery({ role })}`),
      staleTime: STALE,
    }),
  champion: (scope: RiftScope, championId: number) =>
    queryOptions({
      queryKey: riftKeys.champion(scope, championId),
      queryFn: read<RiftChampion>(`/champions/${championId}`),
      staleTime: STALE,
    }),
  meta: (scope: RiftScope, search: MetaSearch) =>
    queryOptions({
      queryKey: riftKeys.meta(scope, search),
      queryFn: read<RiftMeta>(`/meta${toQuery(search)}`),
      staleTime: STALE,
    }),
  builds: (scope: RiftScope, championId?: number, role?: Role) =>
    queryOptions({
      queryKey: riftKeys.builds(scope, championId, role),
      queryFn: read<RiftBuilds>(`/meta/builds${toQuery({ championId, role })}`),
      staleTime: STALE,
    }),
  patches: (scope: RiftScope) =>
    queryOptions({
      queryKey: riftKeys.patches(scope),
      queryFn: read<RiftPatches>('/meta/patches'),
      staleTime: STALE,
    }),
  discoveries: (scope: RiftScope) =>
    queryOptions({
      queryKey: riftKeys.discoveries(scope),
      queryFn: read<RiftDiscoveries>('/discoveries'),
      staleTime: STALE,
    }),
  coach: (scope: RiftScope, question: CoachQuestionId, championId?: number) =>
    queryOptions({
      queryKey: riftKeys.coach(scope, question, championId),
      queryFn: read<RiftCoach>(`/coach${toQuery({ question, championId })}`),
      staleTime: STALE,
    }),
  progression: (scope: RiftScope) =>
    queryOptions({
      queryKey: riftKeys.progression(scope),
      queryFn: read<RiftProgression>('/progression'),
      staleTime: STALE,
    }),
  museum: (scope: RiftScope) =>
    queryOptions({
      queryKey: riftKeys.museum(scope),
      queryFn: read<RiftMuseum>('/museum'),
      staleTime: STALE,
    }),
  lab: (scope: RiftScope) =>
    queryOptions({
      queryKey: riftKeys.lab(scope),
      queryFn: read<RiftLab>('/lab'),
      staleTime: STALE,
    }),
  heatmap: (scope: RiftScope, kind: HeatmapKind, championId?: number) =>
    queryOptions({
      queryKey: riftKeys.heatmap(scope, kind, championId),
      queryFn: read<RiftHeatmap>(`/heatmap${toQuery({ kind, championId })}`),
      staleTime: STALE,
    }),
  duo: (scope: RiftScope) =>
    queryOptions({
      queryKey: riftKeys.duo(scope),
      queryFn: read<RiftDuo>('/duo'),
      staleTime: STALE,
    }),
}

/**
 * Loader helper. Resolves the request's own scope from its QueryClient (one per SSR request,
 * filled by the root loader, or fetched here since loaders run in parallel), then prefetches
 * without throwing, so each page renders its own error state. Never a module-level scope:
 * concurrent SSR requests must not share it.
 */
export const prefetchRift = async (
  queryClient: QueryClient,
  build: (scope: RiftScope) => { queryKey: readonly unknown[] }[]
) => {
  const auth = await queryClient.ensureQueryData(authMeQueryOptions())
  const scope = riftScopeFromView(resolveAuthViewState({ mode: auth.mode, isPending: false }))
  await Promise.all(
    build(scope).map(option =>
      queryClient
        .prefetchQuery(option as Parameters<QueryClient['prefetchQuery']>[0])
        .catch(() => undefined)
    )
  )
}

export type NotebookFilter = {
  championId?: number
  role?: Role
  patch?: string
  minSessionIndex?: number
  maxSessionIndex?: number
  minDurationMin?: number
  maxDurationMin?: number
}

export const fetchNotebookRun = (input: {
  title: string
  metric: string
  left: NotebookFilter
  right: NotebookFilter
}) =>
  apiFetch<RiftNotebookResult>(
    `/rift/lab/notebook${toQuery({ title: input.title, metric: input.metric, left: JSON.stringify(input.left), right: JSON.stringify(input.right) })}`
  )

// Owner (admin session). The server rejects these for visitors with DEMO_MODE_FORBIDDEN.

export type OwnerSettings = {
  publicationEnabled: boolean
  publishedAt: string | null
  preferences: {
    mutedCategories: ('pattern' | 'patch' | 'meta' | 'progress')[]
    minStrength: 'low' | 'medium' | 'high'
  }
  target: {
    gameName: string
    tagLine: string
    platform: string
    region: string
    enabled: boolean
    resolved: boolean
    updatedAt: string
  } | null
  duoConsents: {
    id: number
    label: string
    gameName: string
    tagLine: string
    resolved: boolean
    consentRecordedAt: string
  }[]
}

export const ownerSettingsQuery = (enabled: boolean) =>
  queryOptions({
    queryKey: riftKeys.ownerSettings(),
    queryFn: () => apiFetch<OwnerSettings>('/rift/owner/settings'),
    enabled,
    staleTime: 0,
    retry: false,
  })

const send = <T>(method: 'PUT' | 'POST' | 'DELETE', path: string, body?: unknown) =>
  apiFetch<T>(`/rift${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

export const ownerMutations = {
  target: () =>
    mutationOptions({
      mutationFn: (input: {
        gameName: string
        tagLine: string
        platform: string
        enabled: boolean
      }) => send('PUT', '/owner/target', input),
    }),
  publication: () =>
    mutationOptions({
      mutationFn: (enabled: boolean) => send('PUT', '/owner/publication', { enabled }),
    }),
  preferences: () =>
    mutationOptions({
      mutationFn: (input: OwnerSettings['preferences']) => send('PUT', '/owner/preferences', input),
    }),
  note: () =>
    mutationOptions({
      mutationFn: (input: { matchId: string; body: string }) => send('POST', '/owner/notes', input),
    }),
  notebook: () =>
    mutationOptions({
      mutationFn: (input: {
        title: string
        metric: string
        left: NotebookFilter
        right: NotebookFilter
      }) => send('POST', '/owner/notebook', input),
    }),
  duoConsent: () =>
    mutationOptions({
      mutationFn: (input: {
        gameName: string
        tagLine: string
        label: string
        consentRecordedAt: string
      }) => send('POST', '/owner/duo-consent', input),
    }),
}
