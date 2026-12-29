import type { PieceChar, Side } from '../contracts/records'
import type { ChessStoryMateMap, ChessStoryMateSquare } from '../contracts/story'
import { endingOf, fullMoves, type StoryView } from './window'

/** Where kings get mated, and by what. */

type Mate = {
  readonly view: StoryView
  readonly square: string
  readonly piece: PieceChar
  readonly uci: string
  readonly castled: boolean
  readonly backRank: boolean
  readonly queenContact: boolean
}

const FILES = 'abcdefgh'

const kingSquare = (placement: string, side: Side): string | null => {
  const king = side === 'white' ? 'K' : 'k'
  for (const [row, content] of placement.split('/').entries()) {
    let file = 0
    for (const char of content) {
      if (char === king) return `${FILES[file]}${8 - row}`
      file += /\d/.test(char) ? Number(char) : 1
    }
  }
  return null
}

const mateOf = (view: StoryView): Mate | null => {
  const last = view.moves.at(-1)
  if (!last || endingOf(view) !== 'checkmate') return null
  const loser: Side = last.color === 'white' ? 'black' : 'white'
  const square = kingSquare(view.finalFen.split(' ')[0] ?? '', loser)
  if (!square) return null
  const piece = (last.promotion ?? last.piece) as PieceChar
  const firstRank = loser === 'white' ? '1' : '8'
  return {
    view,
    square,
    piece,
    uci: last.uci,
    castled: view.moves.some(move => move.color === loser && move.castle !== null),
    backRank:
      square[1] === firstRank && (piece === 'r' || piece === 'q') && last.to[1] === firstRank,
    queenContact:
      piece === 'q' &&
      Math.abs(last.to.charCodeAt(0) - square.charCodeAt(0)) <= 1 &&
      Math.abs(Number(last.to[1]) - Number(square[1])) <= 1,
  }
}

const squareOf = (square: string, mates: readonly Mate[]): ChessStoryMateSquare => {
  const byPiece = new Map<PieceChar, number>()
  for (const mate of mates) byPiece.set(mate.piece, (byPiece.get(mate.piece) ?? 0) + 1)
  return {
    square,
    count: mates.length,
    byPiece: [...byPiece]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([piece, count]) => ({ piece, count })),
    castled: mates.filter(mate => mate.castled).length,
    backRank: mates.filter(mate => mate.backRank).length,
    queenContact: mates.filter(mate => mate.queenContact).length,
    averageMoves: Math.round(
      mates.reduce((sum, mate) => sum + fullMoves(mate.view), 0) / mates.length
    ),
    examples: [...mates]
      .reverse()
      .slice(0, mates.length > 20 ? 10 : 5)
      .map(({ view, piece, uci }) => ({
        gameId: view.id,
        playedAt: view.playedAt,
        fen: view.finalFen.split(' ')[0] ?? '',
        move: uci,
        piece,
        color: view.playerColor,
        opponentRating: view.opponentRating === null ? null : Math.round(view.opponentRating),
        moves: fullMoves(view),
      })),
  }
}

const mapOf = (mates: readonly Mate[]): ChessStoryMateMap => {
  const squares = new Map<string, Mate[]>()
  for (const mate of mates) {
    const list = squares.get(mate.square)
    if (list) list.push(mate)
    else squares.set(mate.square, [mate])
  }
  return {
    total: mates.length,
    backRank: mates.filter(mate => mate.backRank).length,
    squares: [...squares]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([square, list]) => squareOf(square, list)),
  }
}

/** `views` oldest first. */
export const mateMaps = (views: readonly StoryView[]) => {
  const mates = views.flatMap(view => mateOf(view) ?? [])
  return {
    suffered: mapOf(mates.filter(mate => mate.view.outcome === 'loss')),
    given: mapOf(mates.filter(mate => mate.view.outcome === 'win')),
  }
}
