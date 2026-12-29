import {
  Color,
  Mesh,
  type Object3D,
  Scene,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three'
import { type StoryDirector, passageBlend } from '@/domains/shared/story/director'
import { PAGES } from '../model/pages'
import type { ChessScene } from '../model/scenes'
import type { Monument } from './monument'
import { type PagePrinter, pageUniform } from './page-printer'
import { createTurningTargets } from './renderer'
import type { Hammer, Pulse, SceneView } from './scene-view'
import type { Stage } from './stage'

/** Stacks page, type and marble: straight to the screen, or in layers while a page turns. */

/** Resolution of the two live pages while one turns. */
const TURNING_PIXEL_RATIO = 1.3
/** Scenes the hammer shakes. */
const STRUCK_SCENES: ReadonlySet<string> = new Set(['king', 'fall'])

const disposeTree = (root: Object3D) =>
  root.traverse(node => {
    if (!(node instanceof Mesh)) return
    node.geometry.dispose()
    for (const material of [node.material].flat()) material.dispose()
  })

export interface CompositorParts {
  readonly renderer: WebGLRenderer
  readonly director: StoryDirector
  readonly scenes: readonly ChessScene[]
  readonly views: readonly (SceneView | null)[]
  readonly stage: Stage
  readonly monument: Monument
  readonly printer: PagePrinter
  readonly pulse: Pulse
  readonly hammer: Hammer
}

export const createCompositor = ({
  renderer,
  director,
  scenes,
  views,
  stage,
  monument,
  printer,
  pulse,
  hammer,
}: CompositorParts) => {
  const groups = [...new Set(views.flatMap(view => view?.groups ?? []))]
  if (groups.length > 0) stage.scene.add(...groups)
  const pages = scenes.map(({ key }) => ({
    key,
    page: PAGES[key],
    uniform: pageUniform(PAGES[key]),
    light: new Color(PAGES[key].ground),
  }))
  const targets = createTurningTargets()
  printer.layers.uMarbleFrom.value = targets.marbleFrom.texture
  printer.layers.uMarbleTo.value = targets.marbleTo.texture
  printer.layers.uTypeFrom.value = targets.typeFrom.texture
  printer.layers.uTypeTo.value = targets.typeTo.texture
  /** Stands for the marble of a page without any: only a render resolves a multisampled target. */
  const nothing = new Scene()
  /** Where the reader struck, in page coordinates: the pane breaks from there. */
  const impact = { x: 0, y: 0, isFresh: false }

  const renderMarble = (index: number, now: number) => {
    const view = views[index]
    const page = pages[index]
    if (!view || !page) return
    for (const group of groups) group.visible = view.groups.includes(group)
    pulse.t = director.clock(index)
    pulse.progress = director.progress(index)
    const framing = view.update(pulse)
    const punch = STRUCK_SCENES.has(page.key) ? hammer.punch : 0
    stage.light(framing, page.light, pulse.lean, punch, now)
    renderer.render(stage.scene, stage.camera)
  }

  const renderLayers = (
    index: number,
    marble: WebGLRenderTarget,
    type: WebGLRenderTarget,
    now: number
  ) => {
    renderer.setRenderTarget(marble)
    renderer.clear()
    if (views[index]) renderMarble(index, now)
    else renderer.render(nothing, stage.camera)
    renderer.setRenderTarget(type)
    renderer.clear()
    monument.select(index)
    renderer.render(monument.scene, stage.camera)
  }

  return {
    pages,
    strikeAt(x: number, y: number) {
      impact.x = x
      impact.y = y
      impact.isFresh = true
    },
    drawTurn(now: number) {
      const { passage } = director
      if (!passage) return
      const blend = passageBlend(passage)
      const from = pages[blend.low]
      const to = pages[blend.high]
      if (!from || !to) return
      renderLayers(blend.low, targets.marbleFrom, targets.typeFrom, now)
      renderLayers(blend.high, targets.marbleTo, targets.typeTo, now)
      renderer.setRenderTarget(null)
      // The arrival of the later scene sets the turn, in both directions.
      const { turn, x, y } = to.page.arrival
      const isStruck = impact.isFresh && turn === 'pane'
      printer.turn(renderer, {
        from: from.uniform,
        to: to.uniform,
        amount: blend.amount,
        turn,
        originX: isStruck ? impact.x : x,
        originY: isStruck ? impact.y : y,
        photoSide: blend.snapshotSide,
      })
    },
    drawScene(now: number) {
      const index = director.scene
      const page = pages[index]
      if (!page) return
      impact.isFresh = false
      renderer.setRenderTarget(null)
      printer.print(renderer, page.uniform)
      monument.select(index)
      renderer.render(monument.scene, stage.camera)
      renderer.clearDepth()
      renderMarble(index, now)
    },
    /** Compiles every program before the first page turns, so none stutters on the way. */
    async warmUp() {
      for (const group of groups) {
        group.traverse(node => {
          node.visible = true
        })
      }
      await renderer.compileAsync(stage.scene, stage.camera)
      const [first] = pages
      if (!first) return
      renderer.setRenderTarget(targets.marbleFrom)
      renderer.render(stage.scene, stage.camera)
      renderer.render(monument.scene, stage.camera)
      printer.turn(renderer, {
        from: first.uniform,
        to: first.uniform,
        amount: 0.5,
        turn: 'pane',
        originX: 0.5,
        originY: 0.5,
        photoSide: 1,
      })
      renderer.setRenderTarget(null)
    },
    resize(width: number, height: number, pixelRatio: number) {
      const ratio = Math.min(pixelRatio, TURNING_PIXEL_RATIO)
      targets.resize(Math.round(width * ratio), Math.round(height * ratio))
    },
    dispose() {
      targets.dispose()
      for (const group of groups) disposeTree(group)
    },
  }
}
