import type { ChessStoryScore } from '@finance-os/chess/story-contract'
import { formatPercent } from './format'

/** Sundial: midnight at the back, hours clockwise. */

const TURN = Math.PI * 2
/** Below this many games, a score says nothing. */
const MIN_GAMES = 30

export const hourAngle = (hour: number) => (hour / 24) * TURN

export const angleHour = (angle: number) => ((Math.round((angle / TURN) * 24) % 24) + 24) % 24

/** Signed shortest way from one angle to another. */
export const shortestTurn = (from: number, to: number) => {
  const gap = to - from
  return gap - Math.round(gap / TURN) * TURN
}

export const busiestHour = (hours: readonly ChessStoryScore[]) =>
  hours.reduce((best, hour, index) => (hour.games > (hours[best]?.games ?? 0) ? index : best), 0)

/** Verdict of a score against its Elo expectation, within one standard error. */
export const describeScore = ({ games, score, expected, error }: ChessStoryScore) => {
  if (games < MIN_GAMES || score === null) return 'Trop peu pour conclure.'
  const scored = `Tu marques ${formatPercent(score)}`
  if (expected === null) return `${scored}.`
  const gap = score - expected
  if (Math.abs(gap) < (error ?? 0) || Math.round(Math.abs(gap) * 100) === 0) {
    return `${scored}, comme prévu face à ces adversaires.`
  }
  const points = Math.round(Math.abs(gap) * 100)
  return `${scored}, ${points} ${points > 1 ? 'points' : 'point'} de ${gap > 0 ? 'mieux' : 'moins'} que prévu.`
}

const MAX_DOTS = 330

/** One dot per game, or per group of games when the hour is crowded. */
export const hourDots = ({ games, score }: ChessStoryScore) => {
  const gamesPerDot = Math.max(1, Math.ceil(games / MAX_DOTS))
  const total = Math.ceil(games / gamesPerDot)
  return { total, filled: Math.round(total * (score ?? 0)), gamesPerDot }
}
