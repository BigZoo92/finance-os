import type { ChessStoryDto, ChessStoryMateSquare } from '@finance-os/chess/story-contract'
import { formatCount, PIECE_NAMES } from './format'
import type { MateExample, MateSide, PieceLetter } from './types'

export const MATING_PIECES = ['q', 'r', 'n', 'b', 'p'] as const satisfies readonly PieceLetter[]

export const mateSquare = (story: ChessStoryDto, side: MateSide, square: string) =>
  story.mates[side].squares.find(entry => entry.square === square) ?? null

/** Mates on a square, all pieces or only those given by one of them. */
export const mateCount = (entry: ChessStoryMateSquare | null, piece: PieceLetter | null) => {
  if (!entry) return 0
  if (piece === null) return entry.count
  return entry.byPiece.find(row => row.piece === piece)?.count ?? 0
}

export const mateExamples = (
  entry: ChessStoryMateSquare | null,
  piece: PieceLetter | null
): readonly MateExample[] =>
  (entry?.examples ?? []).filter(example => piece === null || example.piece === piece)

export const matesByPiece = (story: ChessStoryDto, side: MateSide, piece: PieceLetter) =>
  story.mates[side].squares.reduce((sum, entry) => sum + mateCount(entry, piece), 0)

/** Side shown first: the player's own king, unless it never fell. */
export const firstMateSide = (story: ChessStoryDto): MateSide =>
  story.mates.suffered.total > 0 ? 'suffered' : 'given'

const LUFT_MOVES: Readonly<Record<string, string>> = { g8: 'h6', h8: 'h6', g1: 'h3', h1: 'h3' }
/** Mates on one square from which its two usual patterns are worth telling. */
const PATTERN_MIN = 10

export const describeSquare = (
  story: ChessStoryDto,
  side: MateSide,
  square: string,
  piece: PieceLetter | null
) => {
  const entry = mateSquare(story, side, square)
  if (!entry || mateCount(entry, piece) === 0) {
    const nobody = side === 'suffered' ? 'Aucun de tes rois' : 'Aucun roi adverse'
    return `${nobody} n’est tombé ici${piece ? ' sous cette pièce' : ''}.`
  }
  const luft = LUFT_MOVES[square]
  if (
    side === 'suffered' &&
    piece === null &&
    luft &&
    entry.count >= PATTERN_MIN &&
    entry.queenContact > 0 &&
    entry.backRank > 0
  ) {
    return `Sur ${entry.count} mats, la dame s’est collée au roi ${formatCount(entry.queenContact)} fois et ${formatCount(entry.backRank)} sont venus par la dernière rangée. Joue ${luft} avant de lâcher tes tours.`
  }
  const [first] = [...entry.byPiece].sort((a, b) => b.count - a.count)
  const killer = first
    ? `${formatCount(first.count)} fois sur ${entry.count}, ${PIECE_NAMES[first.piece]} donne le mat. `
    : ''
  const backRank =
    entry.backRank > 0 ? ` Par la dernière rangée, ${formatCount(entry.backRank)} fois.` : ''
  return `${killer}En moyenne au coup ${entry.averageMoves}.${backRank}`
}
