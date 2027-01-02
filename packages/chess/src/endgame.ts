import type { PositionFeatures } from './contracts/records'
import type { ChessGameView } from './game-view'
import { mean } from './stats'

/**
 * Endgame Lab. A game enters its endgame at the first position with phase ≤ 6
 * (non-pawn material weighted N=B=1, R=2, Q=4). The family is read from the
 * pieces left at that moment, from the FEN placement.
 *
 * Syzygy evaluation (documented, not shipped): 3-4-5 piece WDL+DTZ tables weigh
 * about 939 MB and 6 pieces about 150 GB (syzygy-tables.info). 5-piece WDL alone
 * is about 378 MB. Only a minority of personal endgames have ≤ 5 pieces, so the
 * lab uses the engine evaluation; Syzygy stays an optional owner-side addition
 * the worker can pass to Stockfish (`SyzygyPath`) without changing contracts.
 */

export const ENDGAME_PHASE = 6

export const endgameFamily = (fen: string): string => {
  const placement = fen.split(' ')[0] ?? ''
  const count = (letter: string) =>
    placement.split('').filter(c => c.toLowerCase() === letter).length
  const queens = count('q')
  const rooks = count('r')
  const minors = count('b') + count('n')
  if (queens + rooks + minors === 0) return 'Pions'
  if (queens > 0 && rooks + minors === 0) return 'Dames'
  if (rooks > 0 && queens + minors === 0) return 'Tours'
  if (minors > 0 && queens + rooks === 0) return 'Pièces mineures'
  if (rooks > 0 && minors > 0 && queens === 0) return 'Tours et mineures'
  return 'Mixtes'
}

const materialBalance = (features: PositionFeatures | null, side: 'white' | 'black') =>
  features === null
    ? null
    : features[side].material - features[side === 'white' ? 'black' : 'white'].material

export const endgameLab = (views: readonly ChessGameView[]) => {
  const rows = views.flatMap(view => {
    const entry = view.moves.find(move => (move.features?.phase ?? 99) <= ENDGAME_PHASE)
    if (!entry) return []
    const fromEntry = view.moves.filter(m => m.ply > entry.ply && m.isPlayer && m.accuracy !== null)
    const es = entry.esAfter === null ? null : entry.isPlayer ? entry.esAfter : 1 - entry.esAfter
    return [
      {
        gameId: view.id,
        family: endgameFamily(entry.fen),
        entryPly: entry.ply,
        balance: materialBalance(entry.features, view.playerColor),
        expectedScoreAtEntry: es,
        outcome: view.outcome,
        accuracy: mean(fromEntry.map(m => m.accuracy ?? 0)),
      },
    ]
  })
  const families = new Map<string, typeof rows>()
  for (const row of rows) families.set(row.family, [...(families.get(row.family) ?? []), row])
  return {
    games: rows,
    families: [...families.entries()].map(([family, list]) => {
      const winning = list.filter(r => (r.expectedScoreAtEntry ?? 0) >= 0.7)
      return {
        family,
        n: list.length,
        accuracy: mean(list.map(r => r.accuracy).filter((v): v is number => v !== null)),
        winningEntries: winning.length,
        conversionRate:
          winning.length === 0
            ? null
            : winning.filter(r => r.outcome === 'win').length / winning.length,
      }
    }),
  }
}
