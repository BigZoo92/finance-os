import { sortByDate } from './collection'
import type { ChessGameView } from './game-view'
import { gameAccuracy } from './game-view'
import { mean } from './stats'

/** Time Machine: rating milestones, plateaus and monthly retrospectives. */

export interface Milestone {
  readonly gameId: string
  readonly date: string | null
  readonly label: string
}

export const milestones = (views: readonly ChessGameView[]): Milestone[] => {
  const sorted = sortByDate(views)
  const result: Milestone[] = []
  let best = Number.NEGATIVE_INFINITY
  const crossed = new Set<number>()
  let firstWin = false
  for (const view of sorted) {
    if (!firstWin && view.outcome === 'win') {
      firstWin = true
      result.push({ gameId: view.id, date: view.date, label: 'Première victoire de la série' })
    }
    const rating = view.playerRating
    if (rating === null) continue
    const hundred = Math.floor(rating / 100) * 100
    if (
      rating > best &&
      hundred > Math.floor(best / 100) * 100 &&
      Number.isFinite(best) &&
      !crossed.has(hundred)
    ) {
      crossed.add(hundred)
      result.push({ gameId: view.id, date: view.date, label: `Cap des ${hundred} franchi` })
    }
    best = Math.max(best, rating)
  }
  return result
}

/** A plateau: at least `minGames` consecutive rated games whose rating stays within ±`band`. */
export const plateaus = (views: readonly ChessGameView[], band = 25, minGames = 12) => {
  const rated = sortByDate(views).filter(v => v.playerRating !== null)
  const result: { from: string | null; to: string | null; games: number; level: number }[] = []
  let start = 0
  for (let i = 1; i <= rated.length; i += 1) {
    const window = rated.slice(start, i)
    const values = window.map(v => v.playerRating ?? 0)
    const spread = Math.max(...values) - Math.min(...values)
    if (spread > band * 2 || i === rated.length) {
      const end = spread > band * 2 ? i - 1 : i
      if (end - start >= minGames) {
        const slice = rated.slice(start, end)
        result.push({
          from: slice[0]?.date ?? null,
          to: slice.at(-1)?.date ?? null,
          games: slice.length,
          level: Math.round(mean(slice.map(v => v.playerRating ?? 0)) ?? 0),
        })
      }
      start = Math.max(start + 1, end)
    }
  }
  return result
}

export const retrospectives = (views: readonly ChessGameView[]) => {
  const months = new Map<string, ChessGameView[]>()
  for (const view of views) {
    const key = view.date?.slice(0, 7)
    if (key) months.set(key, [...(months.get(key) ?? []), view])
  }
  return [...months.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, list]) => {
      const rated = sortByDate(list).filter(v => v.playerRating !== null)
      return {
        month,
        games: list.length,
        wins: list.filter(v => v.outcome === 'win').length,
        accuracy: mean(list.map(v => gameAccuracy(v)).filter((v): v is number => v !== null)),
        ratingStart: rated[0]?.playerRating ?? null,
        ratingEnd: rated.at(-1)?.playerRating ?? null,
        topOpening:
          [...new Set(list.map(v => v.opening.name))]
            .map(name => ({ name, n: list.filter(v => v.opening.name === name).length }))
            .sort((a, b) => b.n - a.n)[0]?.name ?? null,
      }
    })
}
