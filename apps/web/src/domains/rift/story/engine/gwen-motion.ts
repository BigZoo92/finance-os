import { follow } from '@/domains/shared/story/easing'
import { MAX_CUTS } from './page-state'
import { findHook, type SceneMotionFactory } from './scene-motion'

/** Scissors: every gesture cuts the picture, a seventh one sews it back. */

/** Shorter gestures cut at a random angle. */
const MIN_CUT_LENGTH = 30
const GUIDE_TRAVEL = 10
const OPENING_RATE = 8
const SECONDS_TO_SEW = 0.55

interface Cut {
  readonly opening: number
  width: number
}

export const createGwenMotion: SceneMotionFactory = (context, section) => {
  const { host, page, pointer, store } = context
  const slices = [...findHook(section, 'slices').children].filter(
    child => child instanceof HTMLElement
  )
  const guide = findHook<SVGLineElement>(section, 'guide')
  const cuts: Cut[] = []
  let sewing = 0
  let hasPlayed = false
  let answered = store.get().cutRequests

  const cut = (x: number, y: number, angle: number) => {
    if (sewing > 0) return
    hasPlayed = true
    if (cuts.length >= MAX_CUTS) {
      sewing = SECONDS_TO_SEW
      return
    }
    page.cuts.set([x, y, Math.sin(angle), Math.cos(angle)], cuts.length * 4)
    cuts.push({ opening: 0.012 + Math.random() * 0.014, width: 0 })
    store.set({ cuts: cuts.length })
    host.director.kick(2.5)
  }

  const openCuts = (dt: number, lean: number) => {
    const share = host.reducedMotion ? 1 : follow(OPENING_RATE, dt)
    cuts.forEach((item, index) => {
      const goal = sewing > 0 ? 0 : item.opening * (1 + Math.abs(lean) * 2.2)
      item.width += (goal - item.width) * share
      page.cutWidths[index] = item.width
    })
    if (sewing <= 0) return
    sewing -= dt
    if (sewing > 0) return
    cuts.length = 0
    page.cutWidths.fill(0)
    store.set({ cuts: 0 })
  }

  const slideName = (lean: number) => {
    slices.forEach((slice, index) => {
      const side = index - 1
      const x = side * (1.6 + cuts.length * 1.1 + lean * 14 + (pointer.state.u - 0.5) * 2)
      const y = side * cuts.length * 0.35
      slice.style.transform = `translate(${x.toFixed(2)}vw, ${y.toFixed(2)}vw)`
    })
  }

  const hideGuide = () => guide.setAttribute('visibility', 'hidden')

  return {
    update({ dt, lean }) {
      const { cutRequests } = store.get()
      if (cutRequests !== answered) {
        answered = cutRequests
        const spread = () => 0.3 + Math.random() * 0.4
        cut(spread(), spread(), Math.random() * Math.PI)
      }
      openCuts(dt, lean)
      slideName(lean)
    },
    drag(_dx, _dy, { start, end, travel }) {
      if (travel < GUIDE_TRAVEL) return
      guide.setAttribute('x1', String(start.x))
      guide.setAttribute('y1', String(start.y))
      guide.setAttribute('x2', String(end.x))
      guide.setAttribute('y2', String(end.y))
      guide.setAttribute('visibility', 'visible')
    },
    release({ start, end }) {
      hideGuide()
      const dx = end.x - start.x
      const dy = end.y - start.y
      const angle =
        Math.hypot(dx, dy) < MIN_CUT_LENGTH ? Math.random() * Math.PI : Math.atan2(dy, dx)
      const [x, y] = pointer.toShader({ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 })
      cut(x, y, angle)
    },
    cancel: hideGuide,
    leave: hideGuide,
    hint: () => (hasPlayed ? '' : 'Coupe'),
  }
}
