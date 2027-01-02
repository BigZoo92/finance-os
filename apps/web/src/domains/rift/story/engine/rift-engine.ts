import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { passageBlend } from '@/domains/shared/story/director'
import type { StoryEngine, StoryHost, StoryViewport } from '@/domains/shared/story/engine'
import { lowerPixelRatio } from '@/domains/shared/story/pixel-ratio'
import { CHAMPIONS } from '../kit'
import { INK, PAPER } from '../palette'
import { type PageId, RIFT_SCENES } from '../story-scenes'
import type { RiftStoryStore } from '../story-state'
import { createAdviceMotion } from './advice-motion'
import { createBoardMotion } from './board-motion'
import { createCoverMotion } from './cover-motion'
import { createCursorPlate } from './cursor-plate'
import { createGwenMotion } from './gwen-motion'
import { createJaxMotion } from './jax-motion'
import { createLastHitMotion } from './last-hit-motion'
import { createMapMotion } from './map-motion'
import { createPageRenderer } from './page-renderer'
import { createPageState } from './page-state'
import { loadPosterFont } from './poster-type'
import { createQiyanaMotion } from './qiyana-motion'
import {
  findHook,
  type SceneContext,
  type SceneMotion,
  type SceneMotionFactory,
} from './scene-motion'
import { createSplashLoader } from './splash-loader'
import { createStagePointer } from './stage-pointer'
import { createTwitchMotion } from './twitch-motion'
import { createWordsPhoto } from './words-photo'

const MAX_PIXEL_RATIO = 2
/** Seconds before a scene explains its gesture. */
const HINT_DELAY = 1
const LEAN_THRESHOLD = 0.004
/** Time shown to the shaders when the reader asked for no motion: far from every stamp. */
const STILL_TIME = 100
/** Where a chapter opens, past its page turn. */
const ENTRANCE = 0.3

const motionsOf = (story: RiftStoryDto): Record<PageId, SceneMotionFactory> => ({
  cover: createCoverMotion,
  board: createBoardMotion(story),
  jax: createJaxMotion,
  gwen: createGwenMotion,
  qiyana: createQiyanaMotion,
  twitch: createTwitchMotion,
  map: createMapMotion(story),
  lastHit: createLastHitMotion,
  advice: createAdviceMotion,
})

const EMPTY_VIEWPORT: StoryViewport = { width: 1, height: 1, aspect: 1, portrait: false }

/** Names that skew and stretch with the gesture, by scene. */
const createNameLean = (sections: readonly HTMLElement[]) => {
  const names = sections.map(section => section.querySelector<HTMLElement>('[data-hook="name"]'))
  return (scene: number, lean: number, stretch: number) => {
    const name = names[scene]
    if (!name) return
    const height = 1 + Math.min(1, Math.abs(lean)) * 0.12 + stretch
    name.style.transform = `skewX(${(lean * -6).toFixed(2)}deg) scaleY(${height.toFixed(3)})`
  }
}

export const createRiftEngine = async (
  host: StoryHost,
  { story, store }: { readonly story: RiftStoryDto; readonly store: RiftStoryStore }
): Promise<StoryEngine> => {
  const { stage, sections, director, reducedMotion } = host
  const renderer = createPageRenderer(findHook(stage, 'backdrop'))
  const page = createPageState()
  const controller = new AbortController()
  let motions: SceneMotion[] = []

  // The motion of the scene in front answers the pointer; a turning page answers nothing.
  const front = () => (director.passage ? undefined : motions[director.scene])
  const pointer = createStagePointer(stage, {
    onPress: point => front()?.press?.(point),
    onDrag: (dx, dy, drag) => front()?.drag?.(dx, dy, drag),
    onRelease: drag => front()?.release?.(drag),
    onCancel: () => front()?.cancel?.(),
  })
  const context: SceneContext = {
    host,
    page,
    store,
    pointer,
    renderer,
    now: reducedMotion ? STILL_TIME : 0,
    viewport: EMPTY_VIEWPORT,
  }
  const splashes = createSplashLoader({ store, page, renderer }, champion => {
    const scene = RIFT_SCENES.findIndex(({ page: id }) => id === CHAMPIONS[champion]?.key)
    motions[scene]?.celebrate?.()
  })
  const dispose = () => {
    controller.abort()
    pointer.dispose()
    splashes.dispose()
    for (const motion of motions) motion.dispose?.()
    renderer.dispose()
  }

  try {
    await Promise.all([loadPosterFont(), splashes.ready])
    const factories = motionsOf(story)
    motions = RIFT_SCENES.map(({ page: id }, index) => {
      const section = sections[index]
      if (!section) throw new Error(`Missing story section: ${id}`)
      return factories[id](context, section)
    })
  } catch (error) {
    dispose()
    throw error
  }

  const photograph = createWordsPhoto(renderer)
  const leanName = createNameLean(sections)
  const cursor = createCursorPlate(findHook(stage, 'cursor'))
  let pixelRatio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO)
  let announced = -1
  let leaning: HTMLElement | null = null

  stage.addEventListener(
    'click',
    event => {
      const link = event.target instanceof Element ? event.target.closest('[data-scene]') : null
      if (!(link instanceof HTMLElement)) return
      event.preventDefault()
      host.goTo(Number(link.dataset.scene), ENTRANCE)
    },
    { signal: controller.signal }
  )
  window.addEventListener(
    'keydown',
    event => {
      const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : null
      const isTyping = event.target instanceof Element && event.target.closest('input, textarea')
      const isShortcut = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      if (direction === null || isTyping || isShortcut) return
      front()?.step?.(direction)
    },
    { signal: controller.signal }
  )

  const announceScene = () => {
    if (director.heading === announced) return
    announced = director.heading
    const isDark = RIFT_SCENES[announced]?.dark ?? false
    stage.style.setProperty('--story-plate', isDark ? PAPER : INK)
    stage.style.setProperty('--story-plate-ink', isDark ? INK : PAPER)
  }

  const leanSection = () => {
    const section = director.passage ? null : sections[director.scene]
    const isLeaning = section != null && Math.abs(director.lean) > LEAN_THRESHOLD
    const next = isLeaning ? section : null
    if (leaning && leaning !== next) leaning.style.transform = ''
    leaning = next
    if (leaning) leaning.style.transform = `translateY(${(director.lean * -24).toFixed(1)}px)`
  }

  const updateScenes = (dt: number) => {
    const isSettled = director.passage === null
    for (let index = 0; index < motions.length; index += 1) {
      if (!director.isPlaying(index)) continue
      motions[index]?.update({
        dt,
        clock: director.clock(index),
        lean: director.lean,
        velocity: director.velocity,
        isSettled,
      })
      const id = RIFT_SCENES[index]?.page
      const stretch =
        id === 'jax' ? page.charge * 0.06 : id === 'twitch' ? store.get().spots * 0.05 : 0
      leanName(index, director.lean, stretch)
    }
  }

  const updateCursor = () => {
    const { tip, isOnControl, isPresent, x, y } = pointer.state
    const isFree = !isOnControl && director.clock(director.scene) > HINT_DELAY
    const hint = isFree ? (front()?.hint?.() ?? '') : ''
    // Fingers hide what they touch, and have no hover: only the count of the map follows them.
    const isShown = isPresent && !director.passage
    const text = host.finePointer || RIFT_SCENES[director.scene]?.page === 'map' ? tip || hint : ''
    cursor.update(isShown ? text : '', x, y, context.viewport)
  }

  return {
    resize(viewport) {
      context.viewport = viewport
      pointer.resize(viewport)
      renderer.resize(viewport, pixelRatio)
      for (const motion of motions) motion.resize?.()
    },
    enter(scene) {
      // Without motion there is no page turn, hence no departure.
      if (reducedMotion && scene !== director.scene) motions[director.scene]?.leave?.()
      motions[scene]?.enter?.()
    },
    depart({ from }) {
      const section = sections[from]
      if (section) photograph(section, context.viewport)
      motions[from]?.leave?.()
    },
    frame({ now, dt }) {
      if (!reducedMotion) context.now = now
      pointer.update(dt)
      announceScene()
      updateScenes(dt)
      leanSection()
      updateCursor()
      const passage = director.passage
      renderer.draw(
        {
          time: context.now,
          lean: director.lean,
          pointerX: pointer.state.u,
          pointerY: pointer.state.v,
          scene: director.scene,
          blend: passage ? passageBlend(passage) : null,
        },
        page
      )
    },
    lowerQuality(averageFrame) {
      const lower = lowerPixelRatio(pixelRatio, averageFrame)
      if (lower === null) return false
      pixelRatio = lower
      return true
    },
    dispose() {
      dispose()
      stage.style.removeProperty('--story-plate')
      stage.style.removeProperty('--story-plate-ink')
    },
  }
}
