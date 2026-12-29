import { Chess } from 'chess.js'
import type { ChessStoryDto, ChessStoryMissedMate } from '../contracts/story'
import type { MoveView } from '../game-view'
import { forSide, isMate } from '../score'
import { endingOf, type StoryView } from './window'

/** Mates in one that were on the board and not played, from the stored evaluations. */

const PUZZLE_LIMIT = 14
const PUZZLE_ORDER = { loss: 0, draw: 1, win: 2 } as const

const missedMovesOf = (view: StoryView, byPlayer: boolean): MoveView[] =>
  view.moves.filter((move, index) => {
    if (move.isPlayer !== byPlayer || move.evalBefore === null) return false
    const score = forSide(move.evalBefore, move.color)
    if (!isMate(score) || score.mate !== 1) return false
    const mated =
      move.san.endsWith('#') ||
      (index === view.moves.length - 1 && view.termination === 'checkmate')
    return !mated
  })

/** The puzzle of the first position of a game with exactly one mating move. */
const puzzleOf = (view: StoryView, moves: readonly MoveView[]): ChessStoryMissedMate | null => {
  for (const move of moves) {
    const mates = new Chess(move.fenBefore)
      .moves({ verbose: true })
      .filter(candidate => candidate.san.endsWith('#'))
    const mate = mates[0]
    if (!mate || mates.length > 1) continue
    return {
      gameId: view.id,
      playedAt: view.playedAt,
      fen: move.fenBefore,
      color: view.playerColor,
      mates: [{ uci: `${mate.from}${mate.to}${mate.promotion ?? ''}`, san: mate.san }],
      played: move.san,
      opponentRating: view.opponentRating === null ? null : Math.round(view.opponentRating),
      outcome: view.outcome,
      clockSeconds: move.clockMs === null ? null : Math.round(move.clockMs / 1000),
      moveNumber: Math.ceil(move.ply / 2),
      timeClass: view.timeClass,
    }
  }
  return null
}

export const missedMatesOf = (views: readonly StoryView[]): ChessStoryDto['missedMates'] => {
  const missed = views.flatMap(view => {
    const moves = missedMovesOf(view, true)
    return moves.length === 0 ? [] : [{ view, moves }]
  })
  const candidates = missed
    .filter(({ view }) => view.timeClass !== 'bullet')
    .sort(
      (a, b) =>
        PUZZLE_ORDER[a.view.outcome] - PUZZLE_ORDER[b.view.outcome] ||
        (b.view.playerRating ?? 0) - (a.view.playerRating ?? 0)
    )
  // Move generation is costly: stop as soon as the list is full.
  const puzzles: ChessStoryMissedMate[] = []
  for (const { view, moves } of candidates) {
    if (puzzles.length === PUZZLE_LIMIT) break
    const puzzle = puzzleOf(view, moves)
    if (puzzle) puzzles.push(puzzle)
  }
  return {
    analysedGames: views.filter(view => view.analysis.coverage > 0).length,
    positions: missed.reduce((sum, game) => sum + game.moves.length, 0),
    games: missed.length,
    lost: missed.filter(({ view }) => view.outcome === 'loss').length,
    drawn: missed.filter(({ view }) => view.outcome === 'draw').length,
    delivered: views.filter(view => view.outcome === 'win' && endingOf(view) === 'checkmate')
      .length,
    opponentGames: views.filter(view => missedMovesOf(view, false).length > 0).length,
    puzzles,
  }
}
