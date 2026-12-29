import type { ChessGameDetailDto } from '@finance-os/chess/contracts'
import { materialBalance, moveSquares, type Position, parseFen } from './board'

/** A game as positions to walk through, with the material balance seen by the player. */
export const createReplay = ({ game, initialFen, moves }: ChessGameDetailDto) => {
  const positions: readonly Position[] = [
    parseFen(initialFen),
    ...moves.map(move => parseFen(move.fen)),
  ]
  return {
    last: moves.length,
    flipped: game.playerColor === 'black',
    balances: positions.map(position => materialBalance(position, game.playerColor)),
    positionAt: (ply: number) => positions[ply] ?? positions[0] ?? [],
    moveAt: (ply: number) => {
      const move = moves[ply - 1]
      return move ? { san: move.san, ...moveSquares(move.uci) } : null
    },
  }
}
export type Replay = ReturnType<typeof createReplay>

const MAX_BALANCE = 14

/** Outline of the balance around the middle line of a `width` by `height` drawing. */
export const balanceOutline = (balances: readonly number[], width: number, height: number) => {
  const last = Math.max(1, balances.length - 1)
  const points = balances.map((balance, index) => {
    const bounded = Math.min(MAX_BALANCE, Math.max(-MAX_BALANCE, balance))
    return `${((index / last) * width).toFixed(1)},${((height / 2) * (1 - bounded / MAX_BALANCE)).toFixed(1)}`
  })
  return `0,${height / 2} ${points.join(' ')} ${width},${height / 2}`
}
