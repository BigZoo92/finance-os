/**
 * RIFT//OS data access: TanStack Query factories over the `/rift/*` API.
 * Public reads work in both modes (the API decides published, showcase or
 * private from the session); owner mutations are admin-only on the server.
 */
import type { CoachQuestionId, HeatmapKind } from '@finance-os/rift/analytics'
import type { RiftViews } from '@finance-os/rift/dto'
import type { RankTier, Role } from '@finance-os/rift/static'
import { mutationOptions, type QueryClient, queryOptions } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'

export type RiftOverview = ReturnType<RiftViews['overview']>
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

export const riftKeys = {
  all: ['rift'] as const,
  overview: () => [...riftKeys.all, 'overview'] as const,
  games: (search: GamesSearch) => [...riftKeys.all, 'games', search] as const,
  game: (matchId: string, minute: number) => [...riftKeys.all, 'game', matchId, minute] as const,
  identity: () => [...riftKeys.all, 'identity'] as const,
  champions: (role?: Role) => [...riftKeys.all, 'champions', role ?? null] as const,
  champion: (championId: number) => [...riftKeys.all, 'champion', championId] as const,
  meta: (search: MetaSearch) => [...riftKeys.all, 'meta', search] as const,
  builds: (championId?: number, role?: Role) =>
    [...riftKeys.all, 'builds', championId ?? null, role ?? null] as const,
  patches: () => [...riftKeys.all, 'patches'] as const,
  discoveries: () => [...riftKeys.all, 'discoveries'] as const,
  coach: (question: CoachQuestionId, championId?: number) =>
    [...riftKeys.all, 'coach', question, championId ?? null] as const,
  progression: () => [...riftKeys.all, 'progression'] as const,
  museum: () => [...riftKeys.all, 'museum'] as const,
  lab: () => [...riftKeys.all, 'lab'] as const,
  heatmap: (kind: HeatmapKind, championId?: number) =>
    [...riftKeys.all, 'heatmap', kind, championId ?? null] as const,
  duo: () => [...riftKeys.all, 'duo'] as const,
  owner: () => [...riftKeys.all, 'owner'] as const,
}

const STALE = 60_000
const read =
  <T>(path: string) =>
  () =>
    apiFetch<T>(`/rift${path}`)

export const riftQueries = {
  overview: () =>
    queryOptions({
      queryKey: riftKeys.overview(),
      queryFn: read<RiftOverview>('/overview'),
      staleTime: STALE,
    }),
  games: (search: GamesSearch) =>
    queryOptions({
      queryKey: riftKeys.games(search),
      queryFn: read<RiftGames>(`/games${toQuery({ ...search, limit: 30 })}`),
      staleTime: STALE,
    }),
  game: (matchId: string, minute: number) =>
    queryOptions({
      queryKey: riftKeys.game(matchId, minute),
      queryFn: read<RiftGame>(`/games/${encodeURIComponent(matchId)}${toQuery({ minute })}`),
      staleTime: STALE,
    }),
  identity: () =>
    queryOptions({
      queryKey: riftKeys.identity(),
      queryFn: read<RiftIdentity>('/identity'),
      staleTime: STALE,
    }),
  champions: (role?: Role) =>
    queryOptions({
      queryKey: riftKeys.champions(role),
      queryFn: read<RiftChampions>(`/champions${toQuery({ role })}`),
      staleTime: STALE,
    }),
  champion: (championId: number) =>
    queryOptions({
      queryKey: riftKeys.champion(championId),
      queryFn: read<RiftChampion>(`/champions/${championId}`),
      staleTime: STALE,
    }),
  meta: (search: MetaSearch) =>
    queryOptions({
      queryKey: riftKeys.meta(search),
      queryFn: read<RiftMeta>(`/meta${toQuery(search)}`),
      staleTime: STALE,
    }),
  builds: (championId?: number, role?: Role) =>
    queryOptions({
      queryKey: riftKeys.builds(championId, role),
      queryFn: read<RiftBuilds>(`/meta/builds${toQuery({ championId, role })}`),
      staleTime: STALE,
    }),
  patches: () =>
    queryOptions({
      queryKey: riftKeys.patches(),
      queryFn: read<RiftPatches>('/meta/patches'),
      staleTime: STALE,
    }),
  discoveries: () =>
    queryOptions({
      queryKey: riftKeys.discoveries(),
      queryFn: read<RiftDiscoveries>('/discoveries'),
      staleTime: STALE,
    }),
  coach: (question: CoachQuestionId, championId?: number) =>
    queryOptions({
      queryKey: riftKeys.coach(question, championId),
      queryFn: read<RiftCoach>(`/coach${toQuery({ question, championId })}`),
      staleTime: STALE,
    }),
  progression: () =>
    queryOptions({
      queryKey: riftKeys.progression(),
      queryFn: read<RiftProgression>('/progression'),
      staleTime: STALE,
    }),
  museum: () =>
    queryOptions({
      queryKey: riftKeys.museum(),
      queryFn: read<RiftMuseum>('/museum'),
      staleTime: STALE,
    }),
  lab: () =>
    queryOptions({ queryKey: riftKeys.lab(), queryFn: read<RiftLab>('/lab'), staleTime: STALE }),
  heatmap: (kind: HeatmapKind, championId?: number) =>
    queryOptions({
      queryKey: riftKeys.heatmap(kind, championId),
      queryFn: read<RiftHeatmap>(`/heatmap${toQuery({ kind, championId })}`),
      staleTime: STALE,
    }),
  duo: () =>
    queryOptions({ queryKey: riftKeys.duo(), queryFn: read<RiftDuo>('/duo'), staleTime: STALE }),
}

/** Loader helper: prefetch without throwing, so each page renders its own error state. */
export const prefetchRift = async (
  queryClient: QueryClient,
  ...options: { queryKey: readonly unknown[] }[]
) => {
  await Promise.all(
    options.map(option =>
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
    queryKey: riftKeys.owner(),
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
