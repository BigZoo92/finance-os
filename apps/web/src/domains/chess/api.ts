import type { journeyDto, openingsDto, trainingDto, transferReport } from '@finance-os/chess'
import type { ChessGameDetailDto, ChessGameSummaryDto } from '@finance-os/chess/contracts'
import type { ChessStoryDto } from '@finance-os/chess/story-contract'
import { queryOptions } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { type ChessSearch, toQueryString } from './search'

/**
 * Query factories of CHESS LAB. Public reads are the same in demo and admin mode
 * (provenance comes from the server), so the mode is not part of the key; owner
 * reads are keyed separately and only enabled for the admin session.
 */

type Payload<T extends (...args: never[]) => unknown> = ReturnType<T>
export type ChessOpenings = Payload<typeof openingsDto>
export type ChessTraining = Payload<typeof trainingDto>
export type ChessJourney = Payload<typeof journeyDto>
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
  story: () => section<ChessStoryDto>('story'),
  games: (search: ChessSearch = {}) => section<ChessGameList>('games', { ...search, limit: '100' }),
  game: (gameId: string) =>
    queryOptions({
      queryKey: ['chess', 'game', gameId],
      queryFn: () => apiFetch<ChessGameDetailDto>(`/chess/games/${encodeURIComponent(gameId)}`),
      staleTime: STALE,
    }),
  openings: (search: ChessSearch = {}) => section<ChessOpenings>('openings', search),
  training: () => section<ChessTraining>('training'),
  journey: () => section<ChessJourney>('journey'),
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
