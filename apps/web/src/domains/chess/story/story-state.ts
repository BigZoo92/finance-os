import type { ChessStoryDto } from '@finance-os/chess/story-contract'
import { createStoryStore, type StoryStore } from '@/domains/shared/story/store'
import { busiestHour } from './model/dial'
import { firstMateSide } from './model/mates'
import type { MateSide, PieceLetter, TurnaroundKind } from './model/types'

/**
 * State shared by the engine and the panels. The engine writes what the pointer or the clock
 * reveals, the panels write what a control picks. `*Pick` holds the control's choice until the
 * pointer takes the stage back.
 */

export interface ReplayRequest {
  readonly gameId: string
  readonly title: string
  readonly detail: string
  /** Half-move to stop on; the game plays from the start when absent. */
  readonly ply?: number
}

export type TipKind = 'session' | 'square' | 'turnaround'

export interface ChessStoryState {
  /** Hammer blows received by the king. */
  readonly blows: number
  readonly sessionGame: number
  readonly sessionPick: number | null
  readonly hour: number
  readonly hourPick: number | null
  readonly mateSide: MateSide
  readonly mateSquare: string
  readonly matePiece: PieceLetter | null
  readonly mateExample: number
  /** The king visits the deadliest squares until someone picks one. */
  readonly touring: boolean
  readonly turnaroundKind: TurnaroundKind | null
  readonly turnaroundPick: number | null
  readonly ratingGame: number
  readonly ratingPick: number | null
  readonly tip: TipKind | null
  readonly tipIndex: number
  /** Invitation carried by the pointer, null when there is nothing to do. */
  readonly invitation: string | null
  readonly replay: ReplayRequest | null
  /** Puzzles solved so far: each one makes the page burst. */
  readonly solved: number
}
export type ChessStoryStore = StoryStore<ChessStoryState>

export const createChessStoryStore = (story: ChessStoryDto): ChessStoryStore => {
  const mateSide = firstMateSide(story)
  return createStoryStore<ChessStoryState>({
    blows: 0,
    sessionGame: 0,
    sessionPick: null,
    hour: busiestHour(story.hours),
    hourPick: null,
    mateSide,
    mateSquare: story.mates[mateSide].squares[0]?.square ?? 'g8',
    matePiece: null,
    mateExample: 0,
    touring: true,
    turnaroundKind: null,
    turnaroundPick: null,
    ratingGame: 0,
    ratingPick: null,
    tip: null,
    tipIndex: -1,
    invitation: null,
    replay: null,
    solved: 0,
  })
}
