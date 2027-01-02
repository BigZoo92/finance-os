import { css, cx } from '@finance-os/styled-system/css'
import type { CSSProperties } from 'react'
import { isDarkSquare, isWhite, type Position, pieceOf, squareName } from '../model/board'
import { PIECE_HEIGHTS, pieceImage } from '../piece-images'

/** Flat board with the marble pieces standing on it. Colours come from CSS variables. */

export const boardGrid = css({
  position: 'relative',
  display: 'grid',
  gridTemplateColumns: 'repeat(8, 1fr)',
  aspectRatio: '1',
})
export const boardSquare = css({
  position: 'relative',
  display: 'block',
  aspectRatio: '1',
  bg: '#f1edea',
  '&[data-dark]': { bg: 'var(--dark-square, #8f97ea)' },
  '&[data-mark]::before': {
    content: '""',
    position: 'absolute',
    inset: '0',
    bg: 'var(--mark, #fb9cf0)',
    opacity: '0.95',
  },
  '&[data-mark=picked]::before': { bg: 'var(--bronze)', opacity: '1' },
})
const pieceStyle = css({
  position: 'absolute',
  left: '50%',
  bottom: '7%',
  zIndex: '1',
  h: 'calc(var(--piece) * 100%)',
  maxW: 'none',
  transform: 'translateX(-50%)',
  pointerEvents: 'none',
  filter: 'drop-shadow(0 2px 1px #0005)',
})

export function Piece({ letter }: { readonly letter: string }) {
  const piece = pieceOf(letter)
  if (!piece) return null
  return (
    <img
      alt=""
      src={pieceImage(isWhite(letter) ? 'white' : 'black', piece)}
      className={pieceStyle}
      style={{ '--piece': PIECE_HEIGHTS[piece] } as CSSProperties}
    />
  )
}

/** Squares in reading order, seen by the player of this side. */
export const boardOrder = (flipped: boolean): readonly number[] =>
  Array.from({ length: 64 }, (_, place) => (flipped ? 63 - place : place))

export function Board({
  position,
  flipped = false,
  marks = [],
  label,
  className,
}: {
  readonly position: Position
  readonly flipped?: boolean
  /** Squares of the last move. */
  readonly marks?: readonly number[]
  readonly label: string
  readonly className?: string
}) {
  return (
    <div role="img" aria-label={label} className={cx(boardGrid, className)}>
      {boardOrder(flipped).map(index => (
        <span
          key={squareName(index)}
          className={boardSquare}
          data-dark={isDarkSquare(index) || undefined}
          data-mark={marks.includes(index) || undefined}
        >
          <Piece letter={position[index] ?? ''} />
        </span>
      ))}
    </div>
  )
}
