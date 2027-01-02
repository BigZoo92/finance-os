import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js'
import type { ChessGameView, MoveView } from './game-view'
import { expectedScore, forSide, isMate } from './score'

/**
 * Blunder Museum: the player's mistakes and blunders, classified by motif with
 * board heuristics (chess.js) applied to the engine's best reply. A motif is a
 * readable hypothesis about why the move failed, not a certainty.
 *
 * Motifs, first match wins:
 * - missed_mate: the player had a forced mate and lost it.
 * - back_rank: the reply line mates while the player's king stands on its first rank.
 * - mate_threat: the move allows a forced mate elsewhere.
 * - hanging_piece: the best reply captures a piece the player no longer defended.
 * - fork: after the reply, the replying piece attacks two pieces worth 3+ (or the king).
 * - pin / skewer: the reply puts a line piece in front of two aligned player pieces.
 * - discovered_attack: the reply unmasks a line piece onto a 3+ piece.
 * - missed_threat: the reply is a quiet move that still wins the evaluation.
 */

export type Motif =
  | 'missed_mate'
  | 'back_rank'
  | 'mate_threat'
  | 'hanging_piece'
  | 'fork'
  | 'pin'
  | 'skewer'
  | 'discovered_attack'
  | 'missed_threat'
  | 'other'

export const MOTIF_LABELS: Record<Motif, string> = {
  missed_mate: 'Mat manqué',
  back_rank: 'Dernière rangée',
  mate_threat: 'Menace de mat ignorée',
  hanging_piece: 'Pièce en prise',
  fork: 'Fourchette',
  pin: 'Clouage',
  skewer: 'Enfilade',
  discovered_attack: 'Attaque à la découverte',
  missed_threat: 'Menace non vue',
  other: 'Autre',
}

const VALUES: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 }
const FILES = 'abcdefgh'

const toSquare = (file: number, rank: number): Square | null =>
  file < 0 || file > 7 || rank < 0 || rank > 7 ? null : (`${FILES[file]}${rank + 1}` as Square)

const coords = (square: string) => ({
  file: square.charCodeAt(0) - 97,
  rank: Number(square[1]) - 1,
})

const valuablePieces = (chess: Chess, color: Color) =>
  chess
    .board()
    .flat()
    .filter(
      (cell): cell is NonNullable<typeof cell> =>
        cell !== null && cell.color === color && VALUES[cell.type] >= 3
    )

const lineDirections = (type: PieceSymbol): readonly (readonly [number, number])[] => {
  const diagonal = [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const
  const straight = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const
  if (type === 'b') return diagonal
  if (type === 'r') return straight
  if (type === 'q') return [...diagonal, ...straight]
  return []
}

/** Classifies the motif behind a player's mistake from the position after it. */
export const classifyMotif = (move: MoveView, reply: MoveView | undefined): Motif => {
  if (move.missedMate) return 'missed_mate'
  const playerColor: Color = move.color === 'white' ? 'w' : 'b'
  const opponentColor: Color = playerColor === 'w' ? 'b' : 'w'
  const evalAfter = move.evalAfter ? forSide(move.evalAfter, move.color) : null
  const line = reply?.bestLineSan ?? []
  const replyUci = reply?.bestUci ?? null

  let chess: Chess
  try {
    chess = new Chess(move.fen)
  } catch {
    return 'other'
  }
  if (evalAfter && isMate(evalAfter) && expectedScore(evalAfter) === 0) {
    const king = chess.findPiece({ type: 'k', color: playerColor })[0]
    const firstRank = playerColor === 'w' ? '1' : '8'
    const lastSan = line.at(-1) ?? ''
    if (king?.endsWith(firstRank) && lastSan.includes('#') && /^[RQ]/.test(lastSan))
      return 'back_rank'
    return 'mate_threat'
  }
  if (!replyUci) return 'other'
  const from = replyUci.slice(0, 2) as Square
  const to = replyUci.slice(2, 4) as Square
  const target = chess.get(to)
  if (
    target &&
    target.color === playerColor &&
    !chess.isAttacked(to, playerColor) &&
    VALUES[target.type] >= 1
  ) {
    return 'hanging_piece'
  }
  const attackedBefore = new Set(
    valuablePieces(chess, playerColor)
      .filter(piece => chess.attackers(piece.square, opponentColor).length > 0)
      .map(piece => piece.square)
  )
  try {
    chess.move({ from, to, promotion: replyUci[4] ?? 'q' })
  } catch {
    return 'other'
  }
  const victims = [
    ...valuablePieces(chess, playerColor),
    ...chess
      .findPiece({ type: 'k', color: playerColor })
      .map(square => ({ square, type: 'k' as PieceSymbol, color: playerColor })),
  ]
  const hitByReply = victims.filter(piece =>
    chess.attackers(piece.square, opponentColor).includes(to)
  )
  if (hitByReply.length >= 2) return 'fork'

  const mover = chess.get(to)
  if (mover) {
    for (const [df, dr] of lineDirections(mover.type)) {
      const origin = coords(to)
      const seen: { square: Square; type: PieceSymbol; color: Color }[] = []
      for (let step = 1; step < 8 && seen.length < 2; step += 1) {
        const square = toSquare(origin.file + df * step, origin.rank + dr * step)
        if (!square) break
        const piece = chess.get(square)
        if (piece) seen.push({ square, type: piece.type, color: piece.color })
      }
      const [first, second] = seen
      if (first && second && first.color === playerColor && second.color === playerColor) {
        if (VALUES[first.type] < VALUES[second.type] && VALUES[second.type] >= 5) return 'pin'
        if (VALUES[first.type] > VALUES[second.type] && VALUES[first.type] >= 5) return 'skewer'
      }
    }
  }
  const newlyAttacked = valuablePieces(chess, playerColor).filter(
    piece =>
      !attackedBefore.has(piece.square) &&
      chess.attackers(piece.square, opponentColor).some(square => square !== to)
  )
  if (newlyAttacked.length > 0) return 'discovered_attack'
  if (!target) return 'missed_threat'
  return 'other'
}

export interface MuseumPiece {
  readonly gameId: string
  readonly ply: number
  readonly san: string
  readonly bestSan: string | null
  readonly moveClass: 'mistake' | 'blunder'
  readonly esLoss: number
  readonly motif: Motif
  readonly fenBefore: string
  readonly date: string | null
}

export const museumPieces = (views: readonly ChessGameView[]): MuseumPiece[] =>
  views.flatMap(view =>
    view.moves.flatMap((move, index) => {
      if (!move.isPlayer || (move.moveClass !== 'mistake' && move.moveClass !== 'blunder'))
        return []
      return [
        {
          gameId: view.id,
          ply: move.ply,
          san: move.san,
          bestSan: move.bestSan,
          moveClass: move.moveClass,
          esLoss: move.esLoss ?? 0,
          motif: classifyMotif(move, view.moves[index + 1]),
          fenBefore: move.fenBefore,
          date: view.date,
        },
      ]
    })
  )

/** Recurring-mistake graph: motif nodes, edges when two motifs occur in the same game. */
export const recurringMistakeGraph = (pieces: readonly MuseumPiece[]) => {
  const counts = new Map<Motif, number>()
  const byGame = new Map<string, Set<Motif>>()
  for (const piece of pieces) {
    counts.set(piece.motif, (counts.get(piece.motif) ?? 0) + 1)
    byGame.set(piece.gameId, (byGame.get(piece.gameId) ?? new Set()).add(piece.motif))
  }
  const edges = new Map<string, number>()
  for (const motifs of byGame.values()) {
    const list = [...motifs].sort()
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const key = `${list[i]}|${list[j]}`
        edges.set(key, (edges.get(key) ?? 0) + 1)
      }
    }
  }
  return {
    nodes: [...counts.entries()].map(([motif, count]) => ({
      motif,
      label: MOTIF_LABELS[motif],
      count,
    })),
    edges: [...edges.entries()].map(([key, games]) => {
      const [a, b] = key.split('|') as [Motif, Motif]
      return { a, b, games }
    }),
  }
}

/** Motif frequency per quarter (improvement over time), normalized per game played. */
export const motifTrend = (pieces: readonly MuseumPiece[], views: readonly ChessGameView[]) => {
  const quarter = (date: string | null) =>
    date ? `${date.slice(0, 4)}-T${Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1}` : 'inconnu'
  const gamesPerQuarter = new Map<string, number>()
  for (const view of views)
    gamesPerQuarter.set(quarter(view.date), (gamesPerQuarter.get(quarter(view.date)) ?? 0) + 1)
  const rows = new Map<string, number>()
  for (const piece of pieces)
    rows.set(quarter(piece.date), (rows.get(quarter(piece.date)) ?? 0) + 1)
  return [...gamesPerQuarter.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, games]) => ({
      period,
      games,
      mistakes: rows.get(period) ?? 0,
      perGame: (rows.get(period) ?? 0) / games,
    }))
}
