import type { EngineLine } from './contracts/records'
import type { ChessGameView, MoveView } from './game-view'
import { expectedScore, forSide } from './score'
import { correlation, mean } from './stats'

/**
 * Multiverse, critical points and Chronoscope. Engine continuations are what the
 * engine prefers, never a prediction of what a human would play.
 */

export interface CriticalPoint {
  readonly gameId: string
  readonly ply: number
  readonly san: string
  readonly isPlayer: boolean
  /** Signed swing of the player's expected score caused by the move. */
  readonly swing: number
  readonly fenBefore: string
}

export const criticalPoints = (view: ChessGameView, threshold = 0.15): CriticalPoint[] =>
  view.moves.flatMap(move => {
    if (move.esBefore === null || move.esAfter === null) return []
    const playerBefore = move.isPlayer ? move.esBefore : 1 - move.esBefore
    const playerAfter = move.isPlayer ? move.esAfter : 1 - move.esAfter
    const swing = playerAfter - playerBefore
    if (Math.abs(swing) < threshold) return []
    return [
      {
        gameId: view.id,
        ply: move.ply,
        san: move.san,
        isPlayer: move.isPlayer,
        swing,
        fenBefore: move.fenBefore,
      },
    ]
  })

export interface MultiverseBranch {
  readonly rank: number
  readonly firstSan: string
  readonly line: readonly string[]
  /** Expected score for the side to move at the decision. */
  readonly expectedScore: number
  readonly isPlayed: boolean
}

export interface MultiverseNode {
  readonly gameId: string
  readonly ply: number
  readonly fen: string
  readonly playedSan: string
  readonly playedExpectedScore: number | null
  readonly branches: readonly MultiverseBranch[]
  readonly engine: 'deep'
}

/** Decision points with deep-pass alternatives (the played move is marked when it is one). */
export const multiverse = (view: ChessGameView): MultiverseNode[] =>
  view.moves
    .filter(move => move.alternatives.length > 0)
    .map(move => ({
      gameId: view.id,
      ply: move.ply,
      fen: move.fenBefore,
      playedSan: move.san,
      playedExpectedScore: move.esAfter,
      engine: 'deep' as const,
      branches: move.alternatives.map((line: EngineLine) => ({
        rank: line.rank,
        firstSan: line.pvSan[0] ?? line.pv[0] ?? '?',
        line: line.pvSan,
        expectedScore: expectedScore(forSide(line.score, move.color)),
        isPlayed: line.pv[0] === move.uci,
      })),
    }))

/** Complexity of a decision: deep lines within 5 % expected score of the best (1 = only move). */
export const decisionComplexity = (move: MoveView): number | null => {
  if (move.alternatives.length < 2) return null
  const values = move.alternatives.map(line => expectedScore(forSide(line.score, move.color)))
  const best = Math.max(...values)
  return values.filter(value => best - value <= 0.05).length
}

export interface ChronoPoint {
  readonly ply: number
  readonly isPlayer: boolean
  readonly clockMs: number | null
  readonly spentMs: number | null
  readonly esLoss: number | null
}

export interface Chronoscope {
  readonly points: readonly ChronoPoint[]
  readonly hasClocks: boolean
  readonly baseSeconds: number | null
  readonly incrementSeconds: number | null
  /** Correlation between thinking time and ES loss on the player's moves. */
  readonly timeLossCorrelation: number | null
  readonly longestThinkPly: number | null
  readonly lowestClockMs: number | null
}

export const chronoscope = (view: ChessGameView): Chronoscope => {
  const points = view.moves.map(move => ({
    ply: move.ply,
    isPlayer: move.isPlayer,
    clockMs: move.clockMs,
    spentMs: move.spentMs,
    esLoss: move.esLoss,
  }))
  const own = points.filter(p => p.isPlayer && p.spentMs !== null && p.esLoss !== null)
  const ownClocks = points.filter(p => p.isPlayer && p.clockMs !== null).map(p => p.clockMs ?? 0)
  const longest = points
    .filter(p => p.isPlayer && p.spentMs !== null)
    .sort((a, b) => (b.spentMs ?? 0) - (a.spentMs ?? 0))[0]
  return {
    points,
    hasClocks: points.some(p => p.clockMs !== null),
    baseSeconds: view.baseSeconds,
    incrementSeconds: view.incrementSeconds,
    timeLossCorrelation: correlation(
      own.map(p => p.spentMs ?? 0),
      own.map(p => p.esLoss ?? 0)
    ),
    longestThinkPly: longest?.ply ?? null,
    lowestClockMs: ownClocks.length === 0 ? null : Math.min(...ownClocks),
  }
}

/** Time usage vs difficulty across games: mean thinking time by decision complexity. */
export const timeVsDifficulty = (views: readonly ChessGameView[]) => {
  const rows = new Map<number, number[]>()
  for (const view of views) {
    for (const move of view.moves) {
      if (!move.isPlayer || move.spentMs === null) continue
      const complexity = decisionComplexity(move)
      if (complexity === null) continue
      rows.set(complexity, [...(rows.get(complexity) ?? []), move.spentMs])
    }
  }
  return [...rows.entries()]
    .sort(([a], [b]) => a - b)
    .map(([complexity, values]) => ({ complexity, n: values.length, meanSpentMs: mean(values) }))
}
