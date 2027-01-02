import type {
  ChessStoryDto,
  ChessStoryGame,
  ChessStoryMateSquare,
} from '@finance-os/chess/story-contract'

export type Outcome = ChessStoryGame['outcome']
export type Side = ChessStoryGame['color']
export type PieceLetter = 'p' | 'n' | 'b' | 'r' | 'q' | 'k'
export type MateExample = ChessStoryMateSquare['examples'][number]
export type Turnaround = ChessStoryDto['turnarounds'][number]
export type TurnaroundKind = Turnaround['kind']
/** Whose king falls: the player's or the opponent's. */
export type MateSide = 'suffered' | 'given'
