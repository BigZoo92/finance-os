import type { StoryHost, StoryViewport } from '@/domains/shared/story/engine'
import type { RiftStoryStore } from '../story-state'
import type { PageRenderer } from './page-renderer'
import type { PageState } from './page-state'
import type { StageDrag, StagePoint, StagePointer } from './stage-pointer'

/** What a scene moves with. One object for the whole story, updated in place every frame. */
export interface SceneContext {
  readonly host: StoryHost
  readonly page: PageState
  readonly store: RiftStoryStore
  readonly pointer: StagePointer
  readonly renderer: PageRenderer
  /** Engine seconds, also valid between two frames. */
  now: number
  viewport: StoryViewport
}

export interface SceneFrame {
  readonly dt: number
  /** Seconds since the scene was entered. */
  readonly clock: number
  readonly lean: number
  readonly velocity: number
  /** Settled on this scene: no page is turning. */
  readonly isSettled: boolean
}

/** Motion of one scene. `update` only runs while the scene is on stage. */
export interface SceneMotion {
  readonly update: (frame: SceneFrame) => void
  readonly resize?: () => void
  readonly enter?: () => void
  /** The scene has just been photographed and hidden. */
  readonly leave?: () => void
  /** Another splash has just landed on the page. */
  readonly celebrate?: () => void
  readonly press?: (point: StagePoint) => void
  readonly drag?: (dx: number, dy: number, drag: StageDrag) => void
  readonly release?: (drag: StageDrag) => void
  readonly cancel?: () => void
  /** Left or right arrow. */
  readonly step?: (direction: 1 | -1) => void
  /** Sentence of the plate that follows the pointer. */
  readonly hint?: () => string
  readonly dispose?: () => void
}

export type SceneMotionFactory = (context: SceneContext, section: HTMLElement) => SceneMotion

/** Element a scene moves by itself: a missing hook is a bug of the page, not a state. */
export const findHook = <T extends Element = HTMLElement>(root: ParentNode, name: string): T => {
  const element = root.querySelector<T>(`[data-hook="${name}"]`)
  if (!element) throw new Error(`Missing story hook: ${name}`)
  return element
}
