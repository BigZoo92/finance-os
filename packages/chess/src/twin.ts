import type { PositionFeatures } from './contracts/records'
import type { ChessGameView } from './game-view'

/**
 * Chess Twin: structured feature vectors of positions before the player's moves and
 * an exact k-nearest-neighbour search (no vector database). Distance: Euclidean on
 * features scaled by fixed ranges, so every coordinate lies in [0, 1]:
 * phase/24, material balance/20 (clamped), mobility/60, king shield/3,
 * king attackers/6, passed, isolated and doubled pawns/4, and side to move.
 * Baseline for evaluation: a random neighbour, compared in tests by how often the
 * nearest neighbour shares the same move class family.
 */

export const TWIN_FEATURES = [
  'phase',
  'materialBalance',
  'mobilityOwn',
  'mobilityOpponent',
  'shieldOwn',
  'shieldOpponent',
  'attackersOnOwnKing',
  'attackersOnOpponentKing',
  'passedOwn',
  'passedOpponent',
  'isolatedOwn',
  'doubledOwn',
] as const

export type TwinVector = readonly number[]

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))

export const twinVector = (features: PositionFeatures, side: 'white' | 'black'): TwinVector => {
  const own = features[side]
  const opponent = features[side === 'white' ? 'black' : 'white']
  return [
    features.phase / 24,
    clamp01((own.material - opponent.material + 20) / 40),
    clamp01((own.mobility ?? 0) / 60),
    clamp01((opponent.mobility ?? 0) / 60),
    clamp01(own.kingShield / 3),
    clamp01(opponent.kingShield / 3),
    clamp01(own.kingAttackers / 6),
    clamp01(opponent.kingAttackers / 6),
    clamp01(own.passedPawns / 4),
    clamp01(opponent.passedPawns / 4),
    clamp01(own.isolatedPawns / 4),
    clamp01(own.doubledPawns / 4),
  ]
}

export const distance = (a: TwinVector, b: TwinVector): number => {
  let sum = 0
  for (let i = 0; i < a.length; i += 1) sum += ((a[i] ?? 0) - (b[i] ?? 0)) ** 2
  return Math.sqrt(sum)
}

export interface TwinEntry {
  readonly gameId: string
  readonly ply: number
  readonly fen: string
  readonly vector: TwinVector
  readonly esLoss: number | null
  readonly san: string
}

export const twinIndex = (views: readonly ChessGameView[]): TwinEntry[] =>
  views.flatMap(view =>
    view.moves.flatMap(move => {
      if (!move.isPlayer || !move.featuresBefore) return []
      return [
        {
          gameId: view.id,
          ply: move.ply,
          fen: move.fenBefore,
          vector: twinVector(move.featuresBefore, move.color),
          esLoss: move.esLoss,
          san: move.san,
        },
      ]
    })
  )

/** Exact kNN, excluding the query's own game. Ties are broken by game id then ply. */
export const nearestTwins = (index: readonly TwinEntry[], query: TwinEntry, k = 5) =>
  index
    .filter(entry => entry.gameId !== query.gameId)
    .map(entry => ({ entry, distance: distance(entry.vector, query.vector) }))
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        a.entry.gameId.localeCompare(b.entry.gameId) ||
        a.entry.ply - b.entry.ply
    )
    .slice(0, k)
