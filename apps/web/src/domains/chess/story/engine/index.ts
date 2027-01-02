import type { ChessStoryDto } from '@finance-os/chess/story-contract'
import type { WebGLRenderer } from 'three'
import { clamp, follow, smootherstep } from '@/domains/shared/story/easing'
import type { StoryEngine, StoryHost, StoryTime } from '@/domains/shared/story/engine'
import { lowerPixelRatio } from '@/domains/shared/story/pixel-ratio'
import { storyCalendar } from '../model/format'
import type { ChessScene } from '../model/scenes'
import type { ChessStoryStore, TipKind } from '../story-state'
import { type Assets, loadAssets } from './assets'
import { createCompositor } from './compositor'
import { paintCracks } from './crack-map'
import { createGrooves } from './grooves'
import { listenToArrows } from './keyboard'
import { createKing } from './king'
import { createMaterials } from './materials'
import { createMonument } from './monument'
import { createNoiseTexture } from './noise'
import { createOverlays } from './overlays'
import { createPagePrinter } from './page-printer'
import { createPhotograph } from './photograph'
import { createPointer } from './pointer'
import { measureQuietBlocks } from './quiet-blocks'
import { createRenderer } from './renderer'
import type { Hammer, Pulse, SceneContext } from './scene-view'
import { createSceneView } from './scene-views'
import { createStage } from './stage'
import { createTablets } from './tablets'

/** Marbre: one canvas where pages are printed, type is set and marble is lit. */

const MAX_PIXEL_RATIO = 2
const NARROW = 700
/** A drag across the screen turns the marble by this angle. */
const DRAG_ANGLE = 5

export interface MarbleOptions {
  readonly story: ChessStoryDto
  readonly scenes: readonly ChessScene[]
  readonly store: ChessStoryStore
}

/** Lets the browser breathe between two long steps of the start-up. */
const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0))

const buildMarble = async (
  host: StoryHost,
  { story, scenes, store }: MarbleOptions,
  renderer: WebGLRenderer,
  assets: Assets
): Promise<StoryEngine> => {
  const { stage: stageNode, sections, director, reducedMotion, finePointer } = host
  const noise = createNoiseTexture()
  await nextTask()
  const crackPixels = paintCracks(story.turnarounds.map(turnaround => turnaround.kind))
  await nextTask()

  const materials = createMaterials(noise, crackPixels)
  const grooves = createGrooves(reducedMotion)
  const photograph = createPhotograph()
  const printer = createPagePrinter({
    trail: grooves.texture,
    slab: assets.slab,
    queen: assets.queen,
    photo: photograph.texture,
  })
  const monument = createMonument(stageNode, scenes, story, reducedMotion)
  const hammer: Hammer = { punch: 0 }
  const tip: { kind: TipKind | null; index: number } = { kind: null, index: -1 }
  const pulse: Pulse = {
    t: 0,
    progress: 0,
    lean: 0,
    velocity: 0,
    dt: 0,
    portrait: false,
    aspect: 1,
    width: 1,
    height: 1,
    settled: true,
  }

  const settledView = () => (director.passage ? null : (views[director.scene] ?? null))
  const pointer = createPointer(stageNode, reducedMotion, {
    onStroke: (fromX, fromY, x, y, width) => grooves.stroke(fromX, fromY, x, y, width),
    onMove() {
      store.set({ sessionPick: null, hourPick: null, turnaroundPick: null, ratingPick: null })
      settledView()?.hover?.()
    },
    onDrag: dx => settledView()?.drag?.(dx * DRAG_ANGLE),
    onTap() {
      if (director.passage) return
      grooves.burst(pointer.state.px, pointer.state.py)
      settledView()?.tap?.()
    },
  })
  const stage = createStage(renderer, materials, pointer.state)
  const context: SceneContext = {
    story,
    store,
    calendar: storyCalendar(story),
    stage,
    materials,
    pieces: assets.pieces,
    king: createKing(assets.pieces.king, assets.shards, materials),
    pointer: pointer.state,
    grooves,
    reducedMotion,
    hammer,
    showTip(kind, index) {
      tip.kind = kind
      tip.index = index
    },
    bigTexts: monument.texts,
  }
  const strikeKing = () => {
    compositor.strikeAt(pointer.state.x * 0.5 + 0.5, pointer.state.y * 0.5 + 0.5)
    hammer.punch = 1
    if (scenes.length > 1) host.goTo(1, 0.3)
  }
  const views = scenes.map(scene => createSceneView(scene, context, { crackPixels, strikeKing }))
  const compositor = createCompositor({
    renderer,
    director,
    scenes,
    views,
    stage,
    monument,
    printer,
    pulse,
    hammer,
  })
  await compositor.warmUp()

  const overlays = createOverlays(stageNode, store)
  const tablets = finePointer && !reducedMotion ? createTablets(stageNode) : null
  const veins = stageNode.querySelector<HTMLElement>('[data-veins]')
  let pixelRatio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO)
  let angle = 0
  let solved = store.get().solved
  let shiftedSection: HTMLElement | null = null

  /** The text of the scene hangs from the same spring as the marble. */
  const moveText = (lean: number) => {
    const section = sections[director.scene] ?? null
    if (shiftedSection && shiftedSection !== section) shiftedSection.style.transform = ''
    shiftedSection = section
    if (!section) return
    const shift = Math.abs(lean) > 0.004 ? `translateY(${(lean * -26).toFixed(1)}px)` : ''
    if (section.style.transform !== shift) section.style.transform = shift
  }

  /** The veins of the openings grow from the trunk to the tips. */
  const growVeins = () => {
    const target = director.passage?.to ?? director.scene
    if (!veins || scenes[target]?.key !== 'openings') return
    const t = director.clock(target)
    if (t > 3) return
    const hidden = reducedMotion ? 0 : (1 - smootherstep(clamp((t - 0.9) / 1.5))) * 100
    veins.style.clipPath = `inset(0 ${hidden.toFixed(1)}% 0 0)`
  }

  const showOverlays = () => {
    const state = store.get()
    const view = settledView()
    const isFree = view !== null && pointer.state.free && state.replay === null
    const kind = isFree ? tip.kind : null
    store.set({ tip: kind, tipIndex: kind ? tip.index : -1 })
    const mayInvite = isFree && !kind && finePointer && director.clock(director.scene) > 0.8
    const invitation = mayInvite ? (view.invitation?.() ?? null) : null
    const cursor = isFree ? (kind ? 'pointer' : (view.cursor ?? '')) : ''
    overlays.frame(pointer.state, pulse.width, pulse.height, invitation, cursor)
  }

  const frame = ({ now, dt }: StoryTime) => {
    const { lean, velocity, passage } = director
    const time = reducedMotion ? 0 : now
    hammer.punch *= Math.exp(-dt * 7.5)
    pointer.follow(dt)
    grooves.heal(dt)
    materials.uniforms.uStoneTime.value = time
    const goal = (compositor.pages[passage?.to ?? director.scene]?.page.angle ?? 0) + lean * 0.5
    angle += (goal - angle) * follow(3.1, dt)
    pulse.dt = dt
    pulse.lean = lean
    pulse.velocity = velocity
    pulse.settled = passage === null
    tip.kind = null
    tip.index = -1
    for (const { page, uniform } of compositor.pages) {
      if (!page.followsPointer) continue
      uniform.halo.x = pointer.state.slowX * 0.5 + 0.5
      uniform.halo.y = pointer.state.slowY * 0.5 + 0.5
    }

    monument.frame(director, dt, pulse.aspect)
    printer.move(time, angle, lean)
    if (passage) compositor.drawTurn(now)
    else compositor.drawScene(now)

    moveText(lean)
    growVeins()
    const shown = passage?.to ?? director.scene
    if (tablets && scenes[shown]?.key === 'advice') {
      const { slowX, slowY } = pointer.state
      tablets.frame(director.clock(shown), slowX, slowY, lean)
    }
    if (store.get().solved !== solved) {
      solved = store.get().solved
      grooves.burst(pulse.width / 2, pulse.height / 2, 26)
    }
    showOverlays()
  }

  const stopKeyboard = listenToArrows(direction => {
    if (store.get().replay === null) settledView()?.key?.(direction)
  })

  return {
    frame,
    resize({ width, height, aspect, portrait }) {
      pulse.portrait = portrait
      pulse.aspect = aspect
      pulse.width = width
      pulse.height = height
      renderer.setPixelRatio(pixelRatio)
      renderer.setSize(width, height, false)
      const isNarrow = width < NARROW
      printer.resize(
        Math.floor(width * pixelRatio),
        Math.floor(height * pixelRatio),
        (isNarrow ? 4.2 : 5) * pixelRatio
      )
      stage.resize(aspect, (isNarrow ? 5 : 7) * pixelRatio)
      monument.resize(width, height, pixelRatio)
      grooves.resize(width, height)
      photograph.resize(width, height, pixelRatio)
      pointer.resize(width, height)
      compositor.resize(width, height, pixelRatio)
      compositor.pages.forEach(({ uniform }, index) => {
        measureQuietBlocks(stageNode, sections[index], uniform)
      })
    },
    enter(scene) {
      views[scene]?.enter?.()
      monument.enter(scene)
    },
    depart(passage) {
      const section = sections[passage.from]
      if (section) photograph.take(section)
      hammer.punch = Math.max(hammer.punch, passage.power)
      store.set({ replay: null, tip: null, invitation: null })
    },
    lowerQuality(averageFrame) {
      const lower = lowerPixelRatio(pixelRatio, averageFrame)
      if (lower === null) return false
      pixelRatio = lower
      return true
    },
    dispose() {
      stopKeyboard()
      pointer.dispose()
      overlays.dispose()
      if (shiftedSection) shiftedSection.style.transform = ''
      if (veins) veins.style.clipPath = ''
      compositor.dispose()
      stage.dispose()
      monument.dispose()
      printer.dispose()
      photograph.dispose()
      grooves.dispose()
      materials.dispose()
    },
  }
}

export const createMarbleEngine = async (
  host: StoryHost,
  options: MarbleOptions
): Promise<StoryEngine> => {
  const canvasFrame = host.stage.querySelector<HTMLElement>('[data-marble]')
  if (!canvasFrame) throw new Error('The story has no place for its canvas')
  const { renderer, release } = createRenderer(canvasFrame)
  let assets: Assets | null = null
  try {
    assets = await loadAssets()
    const loaded = assets
    const marble = await buildMarble(host, options, renderer, loaded)
    return {
      ...marble,
      dispose() {
        marble.dispose()
        loaded.dispose()
        release()
      },
    }
  } catch (error) {
    assets?.dispose()
    release()
    throw error
  }
}
