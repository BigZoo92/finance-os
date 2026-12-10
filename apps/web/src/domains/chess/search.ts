/**
 * Shared cross-filters of CHESS LAB, owned by the URL (`?timeClass=blitz&color=white`).
 * Unknown values are dropped, never forwarded to the API.
 */

export type ChessSearch = {
  timeClass?: 'bullet' | 'blitz' | 'rapid' | 'classical' | 'daily'
  color?: 'white' | 'black'
  outcome?: 'win' | 'loss' | 'draw'
  openingFamily?: string
  from?: string
  to?: string
  limit?: string
  piece?: 'p' | 'n' | 'b' | 'r' | 'q' | 'k'
}

const TIME_CLASSES = ['bullet', 'blitz', 'rapid', 'classical', 'daily'] as const
const COLORS = ['white', 'black'] as const
const OUTCOMES = ['win', 'loss', 'draw'] as const
const PIECES = ['p', 'n', 'b', 'r', 'q', 'k'] as const
const DAY = /^\d{4}-\d{2}-\d{2}$/

const pick = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined

export const validateChessSearch = (raw: Record<string, unknown>): ChessSearch => {
  const search: ChessSearch = {}
  const timeClass = pick(raw.timeClass, TIME_CLASSES)
  const color = pick(raw.color, COLORS)
  const outcome = pick(raw.outcome, OUTCOMES)
  const piece = pick(raw.piece, PIECES)
  if (timeClass) search.timeClass = timeClass
  if (color) search.color = color
  if (outcome) search.outcome = outcome
  if (piece) search.piece = piece
  if (
    typeof raw.openingFamily === 'string' &&
    raw.openingFamily.length > 0 &&
    raw.openingFamily.length <= 60
  ) {
    search.openingFamily = raw.openingFamily
  }
  if (typeof raw.from === 'string' && DAY.test(raw.from)) search.from = raw.from
  if (typeof raw.to === 'string' && DAY.test(raw.to)) search.to = raw.to
  return search
}

export const toQueryString = (search: ChessSearch): string => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(search)) {
    if (typeof value === 'string' && value.length > 0) params.set(key, value)
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

export const TIME_CLASS_LABELS: Record<string, string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapide',
  classical: 'Classique',
  daily: 'Par jour',
  unknown: 'Inconnue',
}

export const OUTCOME_LABELS: Record<string, string> = {
  win: 'Gain',
  loss: 'Perte',
  draw: 'Nulle',
  unknown: 'Inconnu',
}
export const COLOR_LABELS: Record<string, string> = { white: 'Blancs', black: 'Noirs' }
