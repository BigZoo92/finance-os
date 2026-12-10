import type { Side } from './contracts/records'
import type { ChessGameView, Outcome, TimeClass } from './game-view'
import { gameAccuracy } from './game-view'

/** Shared cross-filter of the cockpit. Absent keys mean "all". */
export interface ChessFilter {
  readonly timeClass?: TimeClass
  readonly color?: Side
  readonly outcome?: Outcome
  readonly openingFamily?: string
  /** Inclusive `YYYY-MM-DD` bounds on the UTC date. */
  readonly from?: string
  readonly to?: string
}

export const applyFilter = (
  views: readonly ChessGameView[],
  filter: ChessFilter
): ChessGameView[] =>
  views.filter(
    view =>
      (filter.timeClass === undefined || view.timeClass === filter.timeClass) &&
      (filter.color === undefined || view.playerColor === filter.color) &&
      (filter.outcome === undefined || view.outcome === filter.outcome) &&
      (filter.openingFamily === undefined || view.opening.family === filter.openingFamily) &&
      (filter.from === undefined || (view.date !== null && view.date >= filter.from)) &&
      (filter.to === undefined || (view.date !== null && view.date <= filter.to))
  )

export const sortByDate = (views: readonly ChessGameView[]): ChessGameView[] =>
  [...views].sort((a, b) => (a.playedAt ?? '').localeCompare(b.playedAt ?? '') || a.index - b.index)

export interface SessionInfo {
  readonly sessionId: string
  /** 0-based index of the game inside its session. */
  readonly indexInSession: number
  readonly sessionSize: number
  readonly previousOutcome: Outcome | null
  /** Consecutive losses right before this game in the same session. */
  readonly lossStreakBefore: number
}

/** A session ends when two game starts are more than `gapMinutes` apart. */
export const SESSION_GAP_MINUTES = 60

export const assignSessions = (
  views: readonly ChessGameView[],
  gapMinutes = SESSION_GAP_MINUTES
): Map<string, SessionInfo> => {
  const sorted = sortByDate(views).filter(view => view.playedAt !== null)
  const groups: ChessGameView[][] = []
  let lastStart: number | null = null
  for (const view of sorted) {
    const start = Date.parse(view.playedAt ?? '')
    if (lastStart === null || start - lastStart > gapMinutes * 60_000) groups.push([])
    groups.at(-1)?.push(view)
    lastStart = start
  }
  const result = new Map<string, SessionInfo>()
  for (const group of groups) {
    const sessionId = `session-${group[0]?.date ?? 'x'}-${group[0]?.id ?? ''}`
    let streak = 0
    group.forEach((view, index) => {
      const previous = index > 0 ? group[index - 1] : undefined
      result.set(view.id, {
        sessionId,
        indexInSession: index,
        sessionSize: group.length,
        previousOutcome: previous?.outcome ?? null,
        lossStreakBefore: streak,
      })
      streak = view.outcome === 'loss' ? streak + 1 : 0
    })
  }
  return result
}

export interface CockpitSummary {
  readonly games: number
  readonly wins: number
  readonly draws: number
  readonly losses: number
  /** Points per game for the player (win 1, draw 0.5); null when no game. */
  readonly score: number | null
  readonly accuracy: number | null
  readonly analysedGames: number
  /** Share of positions with an engine evaluation across the selection. */
  readonly coverage: number | null
  readonly firstDate: string | null
  readonly lastDate: string | null
  readonly ratingLast: number | null
  readonly ratingDelta: number | null
  readonly byTimeClass: readonly { readonly timeClass: TimeClass; readonly games: number }[]
}

export const summarize = (views: readonly ChessGameView[]): CockpitSummary => {
  const sorted = sortByDate(views)
  const wins = sorted.filter(view => view.outcome === 'win').length
  const draws = sorted.filter(view => view.outcome === 'draw').length
  const losses = sorted.filter(view => view.outcome === 'loss').length
  const decided = wins + draws + losses
  const accuracies = sorted.map(view => gameAccuracy(view)).filter((v): v is number => v !== null)
  const ratings = sorted.map(view => view.playerRating).filter((v): v is number => v !== null)
  const classes = new Map<TimeClass, number>()
  for (const view of sorted) classes.set(view.timeClass, (classes.get(view.timeClass) ?? 0) + 1)
  const totalPositions = sorted.reduce((sum, view) => sum + view.moves.length + 1, 0)
  const coveredPositions = sorted.reduce(
    (sum, view) => sum + view.analysis.coverage * (view.moves.length + 1),
    0
  )
  return {
    games: sorted.length,
    wins,
    draws,
    losses,
    score: decided === 0 ? null : (wins + draws / 2) / decided,
    accuracy:
      accuracies.length === 0 ? null : accuracies.reduce((a, b) => a + b, 0) / accuracies.length,
    analysedGames: accuracies.length,
    coverage: totalPositions === 0 ? null : coveredPositions / totalPositions,
    firstDate: sorted[0]?.date ?? null,
    lastDate: sorted.at(-1)?.date ?? null,
    ratingLast: ratings.at(-1) ?? null,
    ratingDelta: ratings.length < 2 ? null : (ratings.at(-1) ?? 0) - (ratings[0] ?? 0),
    byTimeClass: [...classes.entries()].map(([timeClass, games]) => ({ timeClass, games })),
  }
}

export type GroupKey = 'timeClass' | 'color' | 'outcome' | 'month'

const keyOf = (view: ChessGameView, by: GroupKey): string => {
  switch (by) {
    case 'timeClass':
      return view.timeClass
    case 'color':
      return view.playerColor
    case 'outcome':
      return view.outcome
    case 'month':
      return view.date?.slice(0, 7) ?? 'inconnu'
  }
}

/** Comparisons (blitz vs rapid, white vs black, wins vs losses, periods). */
export const compareGroups = (views: readonly ChessGameView[], by: GroupKey) => {
  const groups = new Map<string, ChessGameView[]>()
  for (const view of views) {
    const key = keyOf(view, by)
    groups.set(key, [...(groups.get(key) ?? []), view])
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, group]) => ({ key, ...summarize(group) }))
}
