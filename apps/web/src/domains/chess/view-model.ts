/**
 * Pure formatting and shaping for CHESS LAB views. Missing values render as
 * "n.d." and never as 0.
 */

export const MISSING = 'n.d.'

export const formatPercent = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? MISSING
    : `${(value * 100).toFixed(digits)} %`

export const formatNumber = (value: number | null | undefined, digits = 1) =>
  value === null || value === undefined || !Number.isFinite(value) ? MISSING : value.toFixed(digits)

export const formatSigned = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? MISSING
    : `${value > 0 ? '+' : ''}${value.toFixed(digits)}`

/** Missing engine evaluation: never rendered as 0. */
export const NOT_ANALYZED = 'non analysé'

const SIDE_LABELS = { white: 'Blancs', black: 'Noirs' } as const

/**
 * Engine score read from one side: signed pawns ("+0,35") or mate in moves ("M+3").
 * `score` is White's perspective (contract §7), mate counted in plies.
 */
export const formatEval = (
  score: { readonly cp: number } | { readonly mate: number } | null | undefined,
  side: 'white' | 'black'
): string => {
  if (!score) return NOT_ANALYZED
  const flip = side === 'black' ? -1 : 1
  if ('mate' in score) {
    const mate = score.mate * flip
    return `M${mate < 0 ? '-' : '+'}${Math.max(1, Math.ceil(Math.abs(mate) / 2))}`
  }
  const cp = score.cp * flip
  const pawns = (Math.abs(cp) / 100).toFixed(2).replace('.', ',')
  return cp > 0 ? `+${pawns}` : cp < 0 ? `-${pawns}` : pawns
}

/** Perspective and source of the evaluation readout, matching the player curve. */
export const evalSourceLabel = (side: 'white' | 'black', engine: string | null) =>
  `Point de vue du joueur (${SIDE_LABELS[side]}), ${engine ?? 'moteur n.d.'}`

export const formatClock = (ms: number | null | undefined) => {
  if (ms === null || ms === undefined) return MISSING
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const tenths = Math.floor((ms % 1000) / 100)
  return minutes >= 1 ? `${minutes}:${String(seconds).padStart(2, '0')}` : `${seconds}.${tenths} s`
}

export const MOVE_CLASS_LABELS: Record<string, string> = {
  forced: 'Forcé',
  best: 'Meilleur',
  excellent: 'Excellent',
  good: 'Bon',
  inaccuracy: 'Imprécision',
  mistake: 'Erreur',
  blunder: 'Gaffe',
}

/** Tone token per move class (semantic tokens only). */
export const MOVE_CLASS_TONE: Record<string, 'positive' | 'neutral' | 'warning' | 'negative'> = {
  forced: 'neutral',
  best: 'positive',
  excellent: 'positive',
  good: 'neutral',
  inaccuracy: 'warning',
  mistake: 'negative',
  blunder: 'negative',
}

export interface CurvePoint {
  readonly ply: number
  readonly value: number | null
}

/**
 * SVG path of the player's expected score per ply (0..1 mapped to height). Gaps
 * (missing evaluations) break the line instead of being drawn as 50 %.
 */
export const curvePath = (points: readonly CurvePoint[], width: number, height: number): string => {
  if (points.length === 0) return ''
  const maxPly = Math.max(...points.map(p => p.ply), 1)
  let path = ''
  let pen = false
  for (const point of points) {
    if (point.value === null) {
      pen = false
      continue
    }
    const x = (point.ply / maxPly) * width
    const y = (1 - point.value) * height
    path += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)} `
    pen = true
  }
  return path.trim()
}

/** Player-perspective expected score after each move from a game detail. */
export const playerCurve = (
  moves: readonly { ply: number; expectedScore: number | null }[],
  playerColor: 'white' | 'black'
): CurvePoint[] =>
  moves.map(move => ({
    ply: move.ply,
    value:
      move.expectedScore === null
        ? null
        : playerColor === 'white'
          ? move.expectedScore
          : 1 - move.expectedScore,
  }))

export interface BoardSquare {
  readonly square: string
  readonly file: number
  readonly rank: number
  readonly piece: string | null
  readonly dark: boolean
}

const GLYPHS: Record<string, string> = {
  K: '♔',
  Q: '♕',
  R: '♖',
  B: '♗',
  N: '♘',
  P: '♙',
  k: '♚',
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
}

export const PIECE_NAMES: Record<string, string> = {
  K: 'roi blanc',
  Q: 'dame blanche',
  R: 'tour blanche',
  B: 'fou blanc',
  N: 'cavalier blanc',
  P: 'pion blanc',
  k: 'roi noir',
  q: 'dame noire',
  r: 'tour noire',
  b: 'fou noir',
  n: 'cavalier noir',
  p: 'pion noir',
}

export const glyph = (piece: string) => GLYPHS[piece] ?? ''

/** 64 squares from a FEN, a8 first (row 0) unless `flipped`. */
export const boardFromFen = (fen: string, flipped = false): BoardSquare[] => {
  const rows = (fen.split(' ')[0] ?? '').split('/')
  const squares: BoardSquare[] = []
  rows.forEach((row, rowIndex) => {
    let file = 0
    for (const char of row) {
      if (/\d/.test(char)) {
        for (let i = 0; i < Number(char); i += 1) {
          const rank = 7 - rowIndex
          squares.push({
            square: `${'abcdefgh'[file]}${rank + 1}`,
            file,
            rank,
            piece: null,
            dark: (file + rank) % 2 === 0,
          })
          file += 1
        }
      } else {
        const rank = 7 - rowIndex
        squares.push({
          square: `${'abcdefgh'[file]}${rank + 1}`,
          file,
          rank,
          piece: char,
          dark: (file + rank) % 2 === 0,
        })
        file += 1
      }
    }
  })
  return flipped ? [...squares].reverse() : squares
}

/** Short spoken description of a position for screen readers. */
export const describePosition = (fen: string): string => {
  const pieces = boardFromFen(fen).filter(s => s.piece !== null)
  const toMove = fen.split(' ')[1] === 'b' ? 'Trait aux noirs' : 'Trait aux blancs'
  return `${toMove}. ${pieces.map(s => `${PIECE_NAMES[s.piece ?? ''] ?? ''} ${s.square}`).join(', ')}`
}

/** Normalizes values to 0..1 for heat displays (all zero stays zero). */
export const normalize = (values: readonly number[]) => {
  const max = Math.max(0, ...values)
  return values.map(v => (max === 0 ? 0 : v / max))
}
