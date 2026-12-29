import type { PieceLetter, Side } from './types'

/** Sixty-four squares from a8 to h1; a FEN letter each, `''` when empty. */
export type Position = readonly string[]

const FILES = 'abcdefgh'
const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 } as const satisfies Record<
  PieceLetter,
  number
>

export const isWhite = (letter: string) => letter !== '' && letter === letter.toUpperCase()

/** Piece kind of a FEN letter, null on an empty square. */
export const pieceOf = (letter: string): PieceLetter | null => {
  const kind = letter.toLowerCase()
  return kind in PIECE_VALUES ? (kind as PieceLetter) : null
}

export const squareIndex = (square: string) =>
  (8 - Number(square[1])) * 8 + FILES.indexOf(square[0] ?? 'a')

export const squareName = (index: number) => `${FILES[index & 7]}${8 - (index >> 3)}`

export const isDarkSquare = (index: number) => (((index >> 3) + index) & 1) === 1

export const parseFen = (fen: string): Position => {
  const placement = fen.split(' ')[0] ?? ''
  return Array.from(placement.replaceAll('/', '')).flatMap(symbol =>
    /\d/.test(symbol) ? Array.from({ length: Number(symbol) }, () => '') : [symbol]
  )
}

export const START_POSITION = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR')

export const moveSquares = (uci: string) => ({
  from: squareIndex(uci.slice(0, 2)),
  to: squareIndex(uci.slice(2, 4)),
})

/** Plays a legal move: captures, en passant, promotion and castling included. */
export const playMove = (position: Position, uci: string): Position => {
  const next = [...position]
  const { from, to } = moveSquares(uci)
  const moved = position[from] ?? ''
  const kind = pieceOf(moved)
  const promotion = uci[4]
  const isEnPassant = kind === 'p' && !position[to] && (from - to) % 8 !== 0
  if (isEnPassant) next[to + (isWhite(moved) ? 8 : -8)] = ''
  next[to] = promotion ? (isWhite(moved) ? promotion.toUpperCase() : promotion) : moved
  next[from] = ''
  if (kind === 'k' && Math.abs(from - to) === 2) {
    const kingside = to > from
    const rookFrom = kingside ? to + 1 : to - 2
    next[kingside ? to - 1 : to + 1] = position[rookFrom] ?? ''
    next[rookFrom] = ''
  }
  return next
}

/** Material balance in points, seen by `side`. */
export const materialBalance = (position: Position, side: Side) => {
  let balance = 0
  for (const letter of position) {
    const kind = pieceOf(letter)
    if (kind) balance += isWhite(letter) ? PIECE_VALUES[kind] : -PIECE_VALUES[kind]
  }
  return side === 'white' ? balance : -balance
}

/** The mate a player finds by moving `from` to `to`, null when that move does not mate. */
export const findMate = <T extends { readonly uci: string }>(
  mates: readonly T[],
  from: number,
  to: number
): T | null =>
  mates.find(mate => {
    const move = moveSquares(mate.uci)
    return move.from === from && move.to === to
  }) ?? null

/** Half-move played before the given full move of `side`. */
export const plyBefore = (moveNumber: number, side: Side) =>
  Math.max(0, (moveNumber - 1) * 2 + (side === 'black' ? 1 : 0))
