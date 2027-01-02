import type { ChessStoryDto } from '@finance-os/chess/story-contract'
import type { StoryScene } from '@/domains/shared/story/engine'
import type { StoryDirectorTuning } from '@/domains/shared/story/story-stage'
import { storyCalendar } from './format'

/** Scenes of « Marbre », in order, and the ones a given DTO can fill. */

const SCENES = [
  { key: 'king', title: 'Le roi', length: 1 },
  { key: 'fall', title: 'La chute', length: 1.3 },
  { key: 'night', title: 'La nuit', length: 1.4 },
  { key: 'dial', title: 'Le cadran', length: 1.4 },
  { key: 'mates', title: 'Là où tombe le roi', length: 1.5 },
  { key: 'openings', title: 'Les ouvertures', length: 1.4 },
  { key: 'cracks', title: 'Les fissures', length: 1.4 },
  { key: 'missed', title: 'Le mat oublié', length: 1.2 },
  { key: 'column', title: 'La colonne', length: 2.6 },
  { key: 'advice', title: 'Les conseils', length: 1.1 },
] as const

export type ChessSceneKey = (typeof SCENES)[number]['key']
export interface ChessScene extends StoryScene {
  readonly key: ChessSceneKey
  /** Last scene: it carries the unaffiliated notice. */
  readonly closing: boolean
}

const HAS_DATA: Readonly<Record<ChessSceneKey, (story: ChessStoryDto) => boolean>> = {
  king: () => true,
  fall: story => story.fall !== null,
  night: story => story.longestSession.length >= 3,
  dial: story => story.hours.some(hour => hour.games > 0),
  mates: story => story.mates.suffered.total + story.mates.given.total > 0,
  openings: story => story.openings.white.tree.length + story.openings.black.tree.length > 0,
  cracks: story => story.turnarounds.length > 0,
  missed: story => story.missedMates.analysedGames > 0,
  column: story => (story.rating?.ratings.length ?? 0) > 1,
  advice: story => story.advice.length > 0,
}

/** A session that starts in the evening or before dawn. */
export const isNightSession = (story: ChessStoryDto) => {
  const start = story.longestSession[0]?.playedAt
  if (!start) return false
  const hour = storyCalendar(story).hour(start)
  return hour >= 18 || hour < 5
}

export const chessScenes = (story: ChessStoryDto): readonly ChessScene[] =>
  SCENES.filter(({ key }) => HAS_DATA[key](story)).map(({ key, title, length }, index, kept) => ({
    key,
    closing: index === kept.length - 1,
    id: `chess-${key}`,
    length,
    title:
      key === 'fall' && story.fall
        ? String(story.fall.low)
        : key === 'night' && !isNightSession(story)
          ? 'La session'
          : title,
  }))

/** Longer page turns: the clock face and the knight's tour need time to be read. */
const LONG_ARRIVALS: ReadonlySet<ChessSceneKey> = new Set(['dial', 'mates'])

export const directorTuning = (scenes: readonly ChessScene[]): StoryDirectorTuning => ({
  passageSeconds: { slow: 1.55, fast: 0.85 },
  // A passage kind is the boundary index, so it depends on the scenes that were kept.
  passageStretch: Object.fromEntries(
    scenes.flatMap(({ key }, index) => (LONG_ARRIVALS.has(key) ? [[index - 1, 1.15]] : []))
  ),
  revealAt: 0.56,
})
