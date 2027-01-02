import type { RiftStoryDuel, RiftStoryGame } from '@finance-os/rift/story-contract'
import { clamp } from '@/domains/shared/story/easing'
import { describeGame } from '../format'

/** One game drawn as a mark, with the sentence that says the same thing. */
export interface GameMark {
  readonly id: string
  readonly win: boolean
  /** Kills and assists: how present the player was. */
  readonly takedowns: number
  readonly kills: number
  readonly label: string
}

export const toGameMarks = (games: readonly RiftStoryGame[]): GameMark[] =>
  games.map(game => ({
    id: game.matchId,
    win: game.win,
    takedowns: game.kills + game.assists,
    kills: game.kills,
    label: `${describeGame(game)}, ${game.win ? 'gagnée' : 'perdue'}`,
  }))

/** Height of a bar in percent: never flat, so a quiet game stays visible. */
export const presenceHeight = (takedowns: number) => clamp(18 + takedowns * 4, 18, 100)

/** The two best and the two worst duels, best first. */
export const extremeDuels = (duels: readonly RiftStoryDuel[]): readonly RiftStoryDuel[] =>
  duels.length <= 4 ? duels : [...duels.slice(0, 2), ...duels.slice(-2)]
