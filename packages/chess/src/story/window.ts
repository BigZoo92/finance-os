import { assignSessions, sortByDate } from '../collection'
import type { ChessStoryDto, ChessStoryGame, ChessStoryScore } from '../contracts/story'
import type { ChessGameView } from '../game-view'
import { eloExpected } from '../space'
import { mean } from '../stats'

/** The twelve-month window of the story, its scores and its time series. */

export type StoryOutcome = 'win' | 'loss' | 'draw'
export type StoryView = ChessGameView & {
  readonly playedAt: string
  readonly outcome: StoryOutcome
}

const WINDOW_MS = 365 * 24 * 60 * 60 * 1000

const isDated = (view: ChessGameView): view is StoryView =>
  view.playedAt !== null && view.outcome !== 'unknown'

/** Dated, finished games of the 365 days that end with the last one, oldest first. */
export const storyWindow = (views: readonly ChessGameView[]): StoryView[] => {
  const dated = sortByDate(views).filter(isDated)
  const last = dated.at(-1)
  if (!last) return []
  const from = Date.parse(last.playedAt) - WINDOW_MS
  return dated.filter(view => Date.parse(view.playedAt) >= from)
}

export const round4 = (value: number) => Math.round(value * 1e4) / 1e4

export const points = (outcome: StoryOutcome) =>
  outcome === 'win' ? 1 : outcome === 'draw' ? 0.5 : 0

export const scoreOf = (views: readonly StoryView[]): ChessStoryScore => {
  if (views.length === 0) return { games: 0, score: null, expected: null, error: null }
  const results = views.map((view): number => points(view.outcome))
  const score = mean(results) ?? 0
  const expected = mean(
    views.flatMap(view =>
      view.playerRating === null || view.opponentRating === null
        ? []
        : [eloExpected(view.playerRating, view.opponentRating)]
    )
  )
  const variance = results.reduce((sum, result) => sum + (result - score) ** 2, 0) / views.length
  return {
    games: views.length,
    score: round4(score),
    expected: expected === null ? null : round4(expected),
    error: round4(Math.sqrt(variance / views.length)),
  }
}

const roundRating = (value: number | null) => (value === null ? null : Math.round(value))

export const fullMoves = (view: ChessGameView) => Math.ceil(view.moves.length / 2)

export const endingOf = (view: StoryView): ChessStoryGame['ending'] => {
  if (view.termination === 'checkmate') return 'checkmate'
  if (view.outcome === 'draw') return 'draw'
  const text = view.terminationText?.toLowerCase() ?? ''
  if (text.includes('won by resignation')) return 'resignation'
  if (text.includes('won on time')) return 'timeout'
  if (text.includes('game abandoned')) return 'abandoned'
  return 'unknown'
}

export const storyGame = (view: StoryView): ChessStoryGame => ({
  gameId: view.id,
  playedAt: view.playedAt,
  color: view.playerColor,
  outcome: view.outcome,
  rating: roundRating(view.playerRating),
  opponentRating: roundRating(view.opponentRating),
  opening: view.opening.name,
  moves: fullMoves(view),
  ending: endingOf(view),
})

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const formatterFor = (timeZone: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    hourCycle: 'h23',
    weekday: 'short',
  })

/** Scores by hour of day and by weekday (Monday first) in the given zone. */
export const calendarScores = (views: readonly StoryView[], timeZone: string) => {
  // The stored zone is free text: an unknown one falls back to UTC rather than failing the page.
  let zone = timeZone
  let formatter: Intl.DateTimeFormat
  try {
    formatter = formatterFor(zone)
  } catch {
    zone = 'UTC'
    formatter = formatterFor(zone)
  }
  const hours: StoryView[][] = Array.from({ length: 24 }, () => [])
  const weekdays: StoryView[][] = Array.from({ length: 7 }, () => [])
  for (const view of views) {
    const parts = formatter.formatToParts(new Date(view.playedAt))
    const part = (type: string) => parts.find(p => p.type === type)?.value ?? ''
    hours[Number(part('hour'))]?.push(view)
    weekdays[WEEKDAYS.indexOf(part('weekday'))]?.push(view)
  }
  return { timezone: zone, hours: hours.map(scoreOf), weekdays: weekdays.map(scoreOf) }
}

type RatedView = StoryView & { readonly playerRating: number }

/** Games of the most played time class that carry a player rating, oldest first. */
export const ratingGames = (views: readonly StoryView[]): RatedView[] => {
  const classes = new Map<string, number>()
  for (const view of views) classes.set(view.timeClass, (classes.get(view.timeClass) ?? 0) + 1)
  const main = [...classes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0]
  return views.filter(
    (view): view is RatedView => view.timeClass === main && view.playerRating !== null
  )
}

export const ratingColumns = (series: readonly RatedView[]): ChessStoryDto['rating'] => {
  const first = series[0]
  if (!first) return null
  return {
    timeClass: first.timeClass,
    gameIds: series.map(view => view.id),
    playedAt: series.map(view => view.playedAt),
    ratings: series.map(view => Math.round(view.playerRating)),
    opponentRatings: series.map(view => roundRating(view.opponentRating)),
    outcomes: series.map(view => view.outcome),
  }
}

const FALL_MIN = 3
const FALL_MAX = 8

export const fallOf = (series: readonly RatedView[]): ChessStoryDto['fall'] => {
  const lowest = series.reduce(
    (best, view, index) =>
      view.playerRating < (series[best]?.playerRating ?? Number.POSITIVE_INFINITY) ? index : best,
    0
  )
  let start = lowest
  while (start >= 0 && series[start]?.outcome === 'loss') start -= 1
  let run = series.slice(start + 1, lowest + 1)
  if (run.length < FALL_MIN) {
    let current: RatedView[] = []
    for (const view of series) {
      current = view.outcome === 'loss' ? [...current, view] : []
      if (current.length > run.length) run = current
    }
  }
  const kept = run.slice(-FALL_MAX)
  const end = kept.at(-1)
  if (!end || kept.length < FALL_MIN) return null
  return { low: Math.round(end.playerRating), games: kept.map(storyGame) }
}

/** Games grouped by session (less than an hour apart), in order. */
export const sessionsOf = (views: readonly StoryView[]): StoryView[][] => {
  const info = assignSessions(views)
  const sessions = new Map<string, StoryView[]>()
  for (const view of views) {
    const id = info.get(view.id)?.sessionId ?? view.id
    const session = sessions.get(id)
    if (session) session.push(view)
    else sessions.set(id, [view])
  }
  return [...sessions.values()]
}

export const longestSessionOf = (sessions: readonly StoryView[][]): ChessStoryGame[] => {
  const longest = sessions.reduce<StoryView[]>(
    (best, session) => (session.length > best.length ? session : best),
    []
  )
  return longest.length < 3 ? [] : longest.map(storyGame)
}

/** Games following 0, 1, then 2 or more consecutive `outcome` results of the same session. */
export const streakGroups = (
  sessions: readonly StoryView[][],
  outcome: 'win' | 'loss'
): [StoryView[], StoryView[], StoryView[]] => {
  const groups: [StoryView[], StoryView[], StoryView[]] = [[], [], []]
  for (const session of sessions) {
    let streak = 0
    for (const view of session) {
      groups[Math.min(streak, 2) as 0 | 1 | 2].push(view)
      streak = view.outcome === outcome ? streak + 1 : 0
    }
  }
  return groups
}
