import type { Passage, StoryDirector } from './director'

/** What a story engine draws with. React owns the content, the engine owns the motion. */

export interface StoryScene {
  readonly id: string
  readonly title: string
  /** Scroll length in screens. */
  readonly length: number
}

export interface StoryViewport {
  readonly width: number
  readonly height: number
  readonly aspect: number
  /** Taller than wide enough to need the phone composition. */
  readonly portrait: boolean
}

export interface StoryTime {
  /** Seconds since the engine started. */
  readonly now: number
  /** Seconds since the previous frame, capped so a stall never throws the springs. */
  readonly dt: number
}

export interface StoryHost {
  /** Sticky full-screen stage: canvases, sections and overlays live inside it. */
  readonly stage: HTMLElement
  readonly sections: readonly HTMLElement[]
  readonly director: StoryDirector
  readonly reducedMotion: boolean
  /** A real mouse: hover labels and cursor plates make sense. */
  readonly finePointer: boolean
  readonly goTo: (scene: number, progress?: number) => void
}

export interface StoryEngine {
  readonly resize: (viewport: StoryViewport) => void
  readonly frame: (time: StoryTime) => void
  /** A scene starts over: reset what plays on its clock. */
  readonly enter?: (scene: number) => void
  /** The page is about to turn: photograph the leaving section while it is still visible. */
  readonly depart?: (passage: Passage) => void
  /** Frames stay slow: draw fewer pixels. Returns false when nothing is left to lower. */
  readonly lowerQuality?: (averageFrame: number) => boolean
  readonly dispose: () => void
}

/** Rejects (or throws) when the scene cannot run: the story then falls back to its static page. */
export type StoryEngineFactory = (host: StoryHost) => StoryEngine | Promise<StoryEngine>
