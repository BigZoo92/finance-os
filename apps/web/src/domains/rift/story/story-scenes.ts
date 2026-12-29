import type { StoryScene } from '@/domains/shared/story/engine'
import type { StoryDirectorTuning } from '@/domains/shared/story/story-stage'
import { CHAMPIONS } from './kit'

/** Page printed behind a scene, and the way it turns towards the next one. */
export const PAGES = [
  'cover',
  'board',
  'jax',
  'gwen',
  'qiyana',
  'twitch',
  'map',
  'lastHit',
  'advice',
] as const
export type PageId = (typeof PAGES)[number]

export const PAGE_TURNS = [
  'blinds',
  'shockwave',
  'scissors',
  'ring',
  'venom',
  'smoke',
  'blades',
  'coins',
] as const
export type PageTurn = (typeof PAGE_TURNS)[number]

export interface RiftScene extends StoryScene {
  readonly page: PageId
  /** Null for the last scene. */
  readonly turn: PageTurn | null
  /** The chapter plate turns to paper over dark pages. */
  readonly dark: boolean
}

const scene = (
  page: PageId,
  id: string,
  title: string,
  length: number,
  turn: PageTurn | null,
  dark = false
): RiftScene => ({ page, id, title, length, turn, dark })

/** Every scene keeps something true to say without data, so the list never changes. */
export const RIFT_SCENES: readonly RiftScene[] = [
  scene('cover', 'rift', 'Rift', 1.05, 'blinds'),
  scene('board', 'tableau', 'Le tableau', 1.3, 'shockwave'),
  scene('jax', 'jax', 'Jax', 1.25, 'scissors'),
  scene('gwen', 'gwen', 'Gwen', 1.25, 'ring'),
  scene('qiyana', 'qiyana', 'Qiyana', 1.25, 'venom'),
  scene('twitch', 'twitch', 'Twitch', 1.25, 'smoke', true),
  scene('map', 'faille', 'La faille', 1.5, 'blades', true),
  scene('lastHit', 'dernier-coup', 'Dernier coup', 1.25, 'coins'),
  scene('advice', 'conseils', 'Les conseils', 1.05, null, true),
]

/** Scene index of a champion. */
export const championScene = (champion: number) =>
  RIFT_SCENES.findIndex(({ page }) => page === CHAMPIONS[champion]?.key)

/** The ring rolls across the page and the smoke spreads: both need a little longer. */
const SLOW_TURNS: readonly (PageTurn | null)[] = ['ring', 'smoke']
const SLOW_TURN_STRETCH = 1.12

export const RIFT_DIRECTOR: StoryDirectorTuning = {
  passageSeconds: { slow: 1.5, fast: 0.82 },
  passageStretch: Object.fromEntries(
    RIFT_SCENES.flatMap(({ turn }, boundary) =>
      SLOW_TURNS.includes(turn) ? [[boundary, SLOW_TURN_STRETCH]] : []
    )
  ),
  revealAt: 0.6,
}
