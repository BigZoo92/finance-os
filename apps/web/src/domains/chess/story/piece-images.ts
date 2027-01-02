import blackBishop from './assets/black-bishop.webp?url'
import blackKing from './assets/black-king.webp?url'
import blackKnight from './assets/black-knight.webp?url'
import blackPawn from './assets/black-pawn.webp?url'
import blackQueen from './assets/black-queen.webp?url'
import blackRook from './assets/black-rook.webp?url'
import whiteBishop from './assets/white-bishop.webp?url'
import whiteKing from './assets/white-king.webp?url'
import whiteKnight from './assets/white-knight.webp?url'
import whitePawn from './assets/white-pawn.webp?url'
import whiteQueen from './assets/white-queen.webp?url'
import whiteRook from './assets/white-rook.webp?url'
import type { PieceLetter, Side } from './model/types'

/** Marble pieces photographed from the same models as the 3D ones. */

const IMAGES: Readonly<Record<Side, Readonly<Record<PieceLetter, string>>>> = {
  white: {
    p: whitePawn,
    n: whiteKnight,
    b: whiteBishop,
    r: whiteRook,
    q: whiteQueen,
    k: whiteKing,
  },
  black: {
    p: blackPawn,
    n: blackKnight,
    b: blackBishop,
    r: blackRook,
    q: blackQueen,
    k: blackKing,
  },
}

/** Height of each piece against its square. */
export const PIECE_HEIGHTS = {
  k: 1.18,
  q: 1.1,
  b: 0.98,
  n: 0.96,
  r: 0.86,
  p: 0.76,
} as const satisfies Record<PieceLetter, number>

export const pieceImage = (side: Side, piece: PieceLetter) => IMAGES[side][piece]
