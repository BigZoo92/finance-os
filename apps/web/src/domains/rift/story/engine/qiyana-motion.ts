import { follow } from '@/domains/shared/story/easing'
import { LONG_AGO } from './page-state'
import { findHook, type SceneMotionFactory } from './scene-motion'

/** Ring blade: it follows the hand, takes an element, and spreads it with her ultimate. */

/** Radius of the lens in page heights, as the shader draws it. */
const LENS_RADIUS = { landscape: 0.235, portrait: 0.17 } as const
/** The ring of words and games is drawn for a lens of this radius. */
export const RING_UNITS = 1000
const FOLLOW_RATE = 4.7
const ELEMENT_RATE = 1.5
const ELEMENT_SETTLED = 1.2
const BURST_SECONDS = 1.4
const CLICK_TRAVEL = 9

export const createQiyanaMotion: SceneMotionFactory = (context, section) => {
  const { host, page, pointer, store } = context
  const words = findHook<SVGGElement>(section, 'ring-words')
  const games = findHook<SVGGElement>(section, 'ring-games')
  let answered = store.get().ultimateRequests
  let hasPlayed = false

  const burst = () => {
    if (context.now - page.burstAt < BURST_SECONDS) return
    page.burstAt = host.reducedMotion ? LONG_AGO : context.now
    host.director.kick(6)
    hasPlayed = true
  }

  const takeElement = () => {
    const { element } = store.get()
    if (element === page.elementTo) return
    page.elementFrom = page.elementTo
    page.elementTo = element
    page.elementMix = host.reducedMotion ? ELEMENT_SETTLED : 0
  }

  const moveLens = (dt: number) => {
    const { now, viewport } = context
    const { portrait, width, height } = viewport
    const drift = host.reducedMotion ? 0 : 1
    const isFollowing = host.finePointer && pointer.state.isPresent && !pointer.state.isOnControl
    const x = isFollowing
      ? pointer.state.x / width
      : portrait
        ? 0.5
        : 0.44 + Math.sin(now * 0.5) * 0.05 * drift
    const y = isFollowing
      ? 1 - pointer.state.y / height
      : (portrait ? 0.62 : 0.52) + Math.cos(now * 0.6) * 0.05 * drift
    const share = host.reducedMotion ? 1 : follow(FOLLOW_RATE, dt)
    page.lens[0] = (page.lens[0] ?? 0.5) + (x - (page.lens[0] ?? 0.5)) * share
    page.lens[1] = (page.lens[1] ?? 0.5) + (y - (page.lens[1] ?? 0.5)) * share
  }

  const turnRing = (lean: number) => {
    const { width, height, portrait } = context.viewport
    const x = ((page.lens[0] ?? 0.5) * width).toFixed(1)
    const y = ((1 - (page.lens[1] ?? 0.5)) * height).toFixed(1)
    const radius = (portrait ? LENS_RADIUS.portrait : LENS_RADIUS.landscape) * height
    const scale = (radius / RING_UNITS).toFixed(4)
    const time = host.reducedMotion ? 0 : context.now
    const place = (angle: number) =>
      `translate(${x} ${y}) rotate(${angle.toFixed(2)}) scale(${scale})`
    words.setAttribute('transform', place(time * 9 + lean * 60))
    games.setAttribute('transform', place(-time * 3 - lean * 30))
  }

  return {
    update({ dt, lean }) {
      const { ultimateRequests } = store.get()
      if (ultimateRequests !== answered) {
        answered = ultimateRequests
        burst()
      }
      takeElement()
      page.elementMix = Math.min(ELEMENT_SETTLED, page.elementMix + dt * ELEMENT_RATE)
      moveLens(dt)
      turnRing(lean)
    },
    release({ travel }) {
      if (travel < CLICK_TRAVEL) burst()
    },
    celebrate: burst,
    hint: () => (hasPlayed ? '' : 'Lance l’ultime'),
  }
}
