import { Chess } from 'chess.js'

/**
 * Position reached by playing `sans` from `fen` (precomputed engine lines only,
 * server side). Returns null when a move is not legal there, so a corrupt line
 * never draws a made-up board.
 */
export const positionAfter = (fen: string, sans: readonly string[]): string | null => {
  try {
    const board = new Chess(fen)
    for (const san of sans) board.move(san)
    return board.fen()
  } catch {
    return null
  }
}
