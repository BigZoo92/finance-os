import type {
  discoveriesDto,
  endgamesDto,
  galleryDto,
  identityDto,
  journeyDto,
  mindLabDto,
  openingsDto,
  spaceDto,
  trainingDto,
  transferReport,
} from '@finance-os/chess'
import type {
  ChessGameDetailDto,
  ChessGameSummaryDto,
  ChessOverviewDto,
} from '@finance-os/chess/contracts'
import { queryOptions } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { type ChessSearch, toQueryString } from './search'

/**
 * Query factories of CHESS LAB. Public reads are the same in demo and admin mode
 * (provenance comes from the server), so the mode is not part of the key; owner
 * reads are keyed separately and only enabled for the admin session.
 */

type Payload<T extends (...args: never[]) => unknown> = ReturnType<T>

export type ChessIdentity = Payload<typeof identityDto>
export type ChessMindLab = Payload<typeof mindLabDto>
export type ChessOpenings = Payload<typeof openingsDto>
export type ChessSpace = Payload<typeof spaceDto>
export type ChessEndgames = Payload<typeof endgamesDto>
export type ChessDiscoveries = Payload<typeof discoveriesDto>
export type ChessTraining = Payload<typeof trainingDto>
export type ChessJourney = Payload<typeof journeyDto>
export type ChessGallery = Payload<typeof galleryDto>
export type ChessTransferRow = ReturnType<typeof transferReport>[number]
export type ChessOwnerTraining = {
  provenance: string
  mastery: { total: number; mastered: number; share: number | null }
  transfer?: ChessTransferRow[]
}
export type ChessGameList = {
  provenance: 'published' | 'showcase' | 'private'
  total: number
  items: ChessGameSummaryDto[]
}

const STALE = 5 * 60_000

const section = <T>(name: string, search: ChessSearch = {}) =>
  queryOptions({
    queryKey: ['chess', name, search],
    queryFn: () => apiFetch<T>(`/chess/${name}${toQueryString(search)}`),
    staleTime: STALE,
  })

export const chessQueries = {
  overview: (search: ChessSearch = {}) => section<ChessOverviewDto>('overview', search),
  games: (search: ChessSearch = {}) => section<ChessGameList>('games', { ...search, limit: '100' }),
  game: (gameId: string) =>
    queryOptions({
      queryKey: ['chess', 'game', gameId],
      queryFn: () => apiFetch<ChessGameDetailDto>(`/chess/games/${encodeURIComponent(gameId)}`),
      staleTime: STALE,
    }),
  identity: (search: ChessSearch = {}) => section<ChessIdentity>('identity', search),
  mind: (search: ChessSearch = {}) => section<ChessMindLab>('mind', search),
  openings: (search: ChessSearch = {}) => section<ChessOpenings>('openings', search),
  space: (search: ChessSearch = {}) => section<ChessSpace>('space', search),
  endgames: (search: ChessSearch = {}) => section<ChessEndgames>('endgames', search),
  discoveries: (search: ChessSearch = {}) => section<ChessDiscoveries>('discoveries', search),
  training: () => section<ChessTraining>('training'),
  journey: () => section<ChessJourney>('journey'),
  gallery: () => section<ChessGallery>('gallery'),
  ownerSettings: () =>
    queryOptions({
      queryKey: ['chess', 'owner', 'settings'],
      queryFn: () =>
        apiFetch<{
          chesscomUsername: string | null
          syncEnabled: boolean
          publicationEnabled: boolean
          timezone: string
        }>('/chess/owner/settings'),
      staleTime: 0,
    }),
  ownerCoach: () =>
    queryOptions({
      queryKey: ['chess', 'owner', 'coach'],
      queryFn: () =>
        apiFetch<{
          provenance: string
          llm: 'disabled'
          answers: {
            id: string
            question: string
            answer: string
            evidence: { gameId: string; ply?: number }[]
            n: number
            limits: string
          }[]
        }>('/chess/owner/coach'),
      staleTime: STALE,
    }),
  /** Owner training state; `transfer` appears once the API ships transferReport (C-21). */
  ownerTraining: () =>
    queryOptions({
      queryKey: ['chess', 'owner', 'training'],
      queryFn: () => apiFetch<ChessOwnerTraining>('/chess/owner/training'),
      staleTime: 0,
    }),
  ownerJournal: () =>
    queryOptions({
      queryKey: ['chess', 'owner', 'journal'],
      queryFn: () =>
        apiFetch<{
          items: {
            id: string
            entryDate: string
            gameId: string | null
            note: string
            tags: string[]
          }[]
        }>('/chess/owner/journal'),
      staleTime: 0,
    }),
}

export const chessMutations = {
  saveSettings: (body: {
    chesscomUsername: string | null
    syncEnabled: boolean
    timezone: string
  }) =>
    apiFetch('/chess/owner/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  setPublication: (enabled: boolean) =>
    apiFetch('/chess/owner/publication', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled }),
    }),
  addJournal: (body: { entryDate: string; gameId: string | null; note: string; tags: string[] }) =>
    apiFetch('/chess/owner/journal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  reviewExercise: (exerciseId: string, grade: number) =>
    apiFetch('/chess/owner/training/review', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ exerciseId, grade }),
    }),
  requestAnalysis: (gameId: string, depth: 'fast' | 'deep') =>
    apiFetch('/chess/owner/analysis-requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gameId, depth }),
    }),
}
