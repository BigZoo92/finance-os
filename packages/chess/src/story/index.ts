import type { ChessStoryDto } from '../contracts/story'
import type { ChessDataset } from '../public-dto'
import { adviceOf } from './advice'
import { mateMaps } from './mates'
import { missedMatesOf } from './missed-mates'
import { repertoire } from './openings'
import { turnaroundsOf } from './turnarounds'
import {
  calendarScores,
  fallOf,
  longestSessionOf,
  ratingColumns,
  ratingGames,
  scoreOf,
  sessionsOf,
  storyWindow,
  streakGroups,
} from './window'

/**
 * Figures of the immersive chess page (`GET /chess/story`): pure projection of a dataset,
 * contract in `../contracts/story.ts`.
 */

const build = (dataset: ChessDataset): ChessStoryDto => {
  const views = storyWindow(dataset.views)
  const sessions = sessionsOf(views)
  const series = ratingGames(views)
  const { timezone, hours, weekdays } = calendarScores(views, dataset.timezone ?? 'UTC')
  const mates = mateMaps(views)
  const missedMates = missedMatesOf(views)
  const openings = { white: repertoire(views, 'white'), black: repertoire(views, 'black') }
  const first = views[0]
  const last = views.at(-1)
  return {
    provenance: dataset.provenance,
    generatedAt: dataset.generatedAt,
    timezone,
    span: first && last ? { from: first.playedAt, to: last.playedAt } : null,
    games: views.length,
    rating: ratingColumns(series),
    fall: fallOf(series),
    longestSession: longestSessionOf(sessions),
    hours,
    weekdays,
    mates,
    openings,
    turnarounds: turnaroundsOf(views),
    missedMates,
    streaks: {
      afterLosses: streakGroups(sessions, 'loss').map(scoreOf),
      afterWins: streakGroups(sessions, 'win').map(scoreOf),
    },
    advice: adviceOf({ mates, missedMates, openings }, views, sessions),
  }
}

const cache = new WeakMap<ChessDataset, ChessStoryDto>()

/** Computed once per dataset object, so the published memo pays for it once. */
export const chessStoryDto = (dataset: ChessDataset): ChessStoryDto => {
  const cached = cache.get(dataset)
  if (cached) return cached
  const story = build(dataset)
  cache.set(dataset, story)
  return story
}
