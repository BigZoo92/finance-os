import type {
  ChessStoryDto,
  ChessStoryGame,
  ChessStoryMissedMate,
} from '@finance-os/chess/story-contract'
import type { ReplayRequest } from '../story-state'
import { plyBefore } from './board'
import {
  ENDING_LABELS,
  formatBalance,
  formatCount,
  OUTCOME_LABELS,
  opponentLabel,
  type StoryCalendar,
} from './format'
import type { MateExample, Turnaround } from './types'

/** What the replay drawer announces, from each scene that opens a game. */

export const sessionReplay = (
  story: ChessStoryDto,
  index: number,
  calendar: StoryCalendar
): ReplayRequest | null => {
  const game = story.longestSession[index]
  if (!game) return null
  const time = game.playedAt ? `${calendar.clock(game.playedAt)}, ` : ''
  return {
    gameId: game.gameId,
    title: `${OUTCOME_LABELS[game.outcome]}, partie ${index + 1} sur ${story.longestSession.length}`,
    detail: `${time}${opponentLabel(game.opponentRating)}. ${game.opening}, ${ENDING_LABELS[game.ending]}.`,
  }
}

const gameLine = (game: ChessStoryGame, calendar: StoryCalendar) =>
  `${calendar.dayOr(game.playedAt)}, ${opponentLabel(game.opponentRating)}. ${game.opening}, ${ENDING_LABELS[game.ending]}.`

export const turnaroundReplay = (
  { kind, balance, game }: Turnaround,
  calendar: StoryCalendar
): ReplayRequest => ({
  gameId: game.gameId,
  title:
    kind === 'comeback'
      ? `Revenu de ${formatBalance(balance)}`
      : `Lâchée à ${formatBalance(balance)}`,
  detail: gameLine(game, calendar),
})

export const mateReplay = (example: MateExample, calendar: StoryCalendar): ReplayRequest => ({
  gameId: example.gameId,
  title: `Mat au coup ${example.moves}`,
  detail: `${calendar.dayOr(example.playedAt)}, ${opponentLabel(example.opponentRating)}.`,
})

export const missedMateReplay = (
  puzzle: ChessStoryMissedMate,
  calendar: StoryCalendar
): ReplayRequest => ({
  gameId: puzzle.gameId,
  title: `Le mat manqué, coup ${puzzle.moveNumber}`,
  detail: `${calendar.dayOr(puzzle.playedAt)}, ${opponentLabel(puzzle.opponentRating)}.`,
  ply: plyBefore(puzzle.moveNumber, puzzle.color),
})

export const ratingReplay = (
  rating: NonNullable<ChessStoryDto['rating']>,
  index: number,
  calendar: StoryCalendar
): ReplayRequest | null => {
  const gameId = rating.gameIds[index]
  const outcome = rating.outcomes[index]
  if (gameId === undefined || outcome === undefined) return null
  return {
    gameId,
    title: `${OUTCOME_LABELS[outcome]}, partie ${formatCount(index + 1)}`,
    detail: `${calendar.dayOr(rating.playedAt[index] ?? null)}, ${opponentLabel(rating.opponentRatings[index] ?? null)}.`,
  }
}
