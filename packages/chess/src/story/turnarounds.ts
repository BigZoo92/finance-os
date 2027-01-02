import type { PieceChar } from '../contracts/records'
import type { ChessStoryDto } from '../contracts/story'
import { type StoryView, storyGame } from './window'

/** Games won or lost against a large material balance held for several plies. */

const VALUE: Record<PieceChar, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }
const HELD_PLIES = 6
const THRESHOLD = 5

/** Material balance of the player after each ply. */
const balancesOf = (view: StoryView): number[] => {
  let balance = 0
  return view.moves.map(move => {
    const gain =
      (move.capture ? VALUE[move.capture] : 0) +
      (move.promotion ? VALUE[move.promotion as PieceChar] - 1 : 0)
    balance += move.isPlayer ? gain : -gain
    return balance
  })
}

/** Strongest value in the direction of `sign` that was held for `HELD_PLIES` plies. */
const sustained = (balances: readonly number[], sign: 1 | -1): number | null => {
  let strongest: number | null = null
  for (let end = HELD_PLIES; end <= balances.length; end += 1) {
    const held = Math.min(...balances.slice(end - HELD_PLIES, end).map(value => value * sign))
    if (strongest === null || held > strongest) strongest = held
  }
  return strongest === null ? null : strongest * sign
}

/** `views` oldest first. */
export const turnaroundsOf = (views: readonly StoryView[]): ChessStoryDto['turnarounds'] =>
  views.flatMap(view => {
    if (view.outcome === 'draw') return []
    const comeback = view.outcome === 'win'
    const sign = comeback ? -1 : 1
    const balance = sustained(balancesOf(view), sign)
    if (balance === null || balance * sign < THRESHOLD) return []
    return [{ kind: comeback ? 'comeback' : 'collapse', balance, game: storyGame(view) }]
  })
