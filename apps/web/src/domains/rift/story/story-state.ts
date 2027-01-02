import type { RiftStoryEventKind } from '@finance-os/rift/story-contract'
import { RIFT_STORY_EVENT_KINDS } from '@finance-os/rift/story-contract'
import { createStoryStore, type StoryStore } from '@/domains/shared/story/store'

/** What the panels and the engine tell each other. Written on real changes only. */
export interface RiftStoryState {
  /** Letter in front on the cover, one per champion. */
  readonly letter: number
  /** Champion picked on the board, null for the whole record. */
  readonly pick: number | null
  readonly level: number
  /** Splash chosen for each champion. */
  readonly skins: readonly number[]

  /** Jax: the button holds the counter-attack, waves released so far. */
  readonly isCharging: boolean
  readonly waves: number
  readonly cuts: number
  readonly spots: number
  /** Qiyana: river, brush or wall. */
  readonly element: number
  /** Buttons asking the engine for one more: compared with the last value it answered. */
  readonly cutRequests: number
  readonly spotRequests: number
  readonly ultimateRequests: number
  readonly playRequests: number
  readonly strikeRequests: number

  readonly minute: number
  /** The minute runs by itself until the reader takes the slider. */
  readonly isMinuteRunning: boolean
  readonly eventKinds: readonly RiftStoryEventKind[]
  /** Champion filter of the map, by Riot id. */
  readonly mapChampion: number | null
  /** Without events: champion whose reach is drawn, and the walk to the pointed place. */
  readonly reachChampion: number
  readonly walkSeconds: number

  readonly game: 'idle' | 'playing' | 'over'
  readonly hits: number
  readonly seen: number
  readonly gold: number
}

export type RiftStoryStore = StoryStore<RiftStoryState>

export const createRiftStoryStore = (hasRecord: boolean): RiftStoryStore =>
  createStoryStore<RiftStoryState>({
    letter: 0,
    pick: hasRecord ? null : 0,
    level: 6,
    skins: [0, 0, 0, 0],
    isCharging: false,
    waves: 0,
    cuts: 0,
    spots: 0,
    element: 0,
    cutRequests: 0,
    spotRequests: 0,
    ultimateRequests: 0,
    playRequests: 0,
    strikeRequests: 0,
    minute: 0,
    isMinuteRunning: true,
    eventKinds: RIFT_STORY_EVENT_KINDS,
    mapChampion: null,
    reachChampion: 0,
    walkSeconds: 0,
    game: 'idle',
    hits: 0,
    seen: 0,
    gold: 0,
  })
