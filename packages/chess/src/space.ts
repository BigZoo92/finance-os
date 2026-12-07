import type { PieceChar } from './contracts/records'
import type { ChessGameView } from './game-view'
import { mean } from './stats'

/**
 * Ghost Board, Piece Atlas and Tilt Landscape data. Squares are indexed 0..63 from
 * a1 = 0 to h8 = 63. With orientation "player", Black games are flipped so the
 * player's camp is always at the bottom.
 */

export type Orientation = 'absolute' | 'player'

export const squareIndex = (square: string): number => {
  const file = square.charCodeAt(0) - 97
  const rank = Number(square[1]) - 1
  return rank * 8 + file
}

const orient = (index: number, flip: boolean) =>
  flip ? (7 - Math.floor(index / 8)) * 8 + (index % 8) : index

export interface GhostBoard {
  /** Destination visits per square. */
  readonly heat: readonly number[]
  /** Top trajectories from → to with counts. */
  readonly trajectories: readonly {
    readonly from: number
    readonly to: number
    readonly count: number
  }[]
  /** Mean displacement vector (files, ranks) of moves starting on each square. */
  readonly flow: readonly ({
    readonly dx: number
    readonly dy: number
    readonly n: number
  } | null)[]
  readonly moves: number
}

export const ghostBoard = (
  views: readonly ChessGameView[],
  options: {
    readonly piece?: PieceChar
    readonly orientation?: Orientation
    readonly side?: 'player' | 'opponent'
  } = {}
): GhostBoard => {
  const heat = Array.from({ length: 64 }, () => 0)
  const flowAcc = Array.from({ length: 64 }, () => ({ dx: 0, dy: 0, n: 0 }))
  const paths = new Map<string, number>()
  let count = 0
  for (const view of views) {
    const flip = options.orientation === 'player' && view.playerColor === 'black'
    for (const move of view.moves) {
      if (move.isPlayer !== (options.side !== 'opponent')) continue
      if (options.piece && move.piece !== options.piece) continue
      const from = orient(squareIndex(move.from), flip)
      const to = orient(squareIndex(move.to), flip)
      heat[to] = (heat[to] ?? 0) + 1
      const cell = flowAcc[from]
      if (cell) {
        cell.dx += (to % 8) - (from % 8)
        cell.dy += Math.floor(to / 8) - Math.floor(from / 8)
        cell.n += 1
      }
      paths.set(`${from}-${to}`, (paths.get(`${from}-${to}`) ?? 0) + 1)
      count += 1
    }
  }
  return {
    heat,
    moves: count,
    trajectories: [...paths.entries()]
      .map(([key, value]) => {
        const [from, to] = key.split('-').map(Number)
        return { from: from ?? 0, to: to ?? 0, count: value }
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, 40),
    flow: flowAcc.map(cell =>
      cell.n === 0 ? null : { dx: cell.dx / cell.n, dy: cell.dy / cell.n, n: cell.n }
    ),
  }
}

export const PIECE_NAMES: Record<PieceChar, string> = {
  p: 'Pion',
  n: 'Cavalier',
  b: 'Fou',
  r: 'Tour',
  q: 'Dame',
  k: 'Roi',
}

/** Piece Atlas: per piece, moves, captures made, accuracy and blunder share of the player's moves. */
export const pieceAtlas = (views: readonly ChessGameView[]) =>
  (['p', 'n', 'b', 'r', 'q', 'k'] as const).map(piece => {
    const moves = views.flatMap(view => view.moves.filter(m => m.isPlayer && m.piece === piece))
    const analysed = moves.filter(m => m.accuracy !== null)
    return {
      piece,
      name: PIECE_NAMES[piece],
      moves: moves.length,
      captures: moves.filter(m => m.capture !== null).length,
      checks: moves.filter(m => m.check).length,
      accuracy: mean(analysed.map(m => m.accuracy ?? 0)),
      blunders: analysed.filter(m => m.moveClass === 'blunder').length,
      n: analysed.length,
    }
  })

export interface TerrainCell {
  readonly x: number
  readonly y: number
  readonly n: number
  /** Mean ES loss per player move; null where no data (rendered as a hole, not as flat). */
  readonly height: number | null
}

/**
 * Tilt Landscape terrain: x = rank of the game in its session (0..5+), y = consecutive
 * losses right before it (0..3+), height = mean ES loss per move.
 */
export const tiltTerrain = (
  views: readonly ChessGameView[],
  sessions: ReadonlyMap<
    string,
    { readonly indexInSession: number; readonly lossStreakBefore: number }
  >
): TerrainCell[] => {
  const cells: TerrainCell[] = []
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 6; x += 1) {
      const losses: number[] = []
      let games = 0
      for (const view of views) {
        const s = sessions.get(view.id)
        if (!s) continue
        const sx = Math.min(5, s.indexInSession)
        const sy = Math.min(3, s.lossStreakBefore)
        if (sx !== x || sy !== y) continue
        const own = view.moves.filter(m => m.isPlayer && m.esLoss !== null).map(m => m.esLoss ?? 0)
        if (own.length === 0) continue
        games += 1
        losses.push(...own)
      }
      cells.push({ x, y, n: games, height: mean(losses) })
    }
  }
  return cells
}
