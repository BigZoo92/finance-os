import { clamp, springOut } from '@/domains/shared/story/easing'
import { findHook, type SceneMotionFactory } from './scene-motion'

/** The cards land one after the other, then lean towards the pointer. */

const FIRST_LANDING = 0.5
const LANDING_INTERVAL = 0.09
const LANDING_SECONDS = 1.1
const MAX_TILT = 16

export const createAdviceMotion: SceneMotionFactory = (context, section) => {
  const { host, pointer } = context
  const cards = [...findHook(section, 'advice').children].filter(
    child => child instanceof HTMLElement
  )
  return {
    resize() {
      // The phone turns the cards into a list to swipe: they keep still.
      if (context.viewport.portrait) for (const card of cards) card.style.transform = ''
    },
    update({ clock, lean }) {
      if (context.viewport.portrait || host.reducedMotion) return
      cards.forEach((card, index) => {
        const landed = springOut(
          (clock - FIRST_LANDING - index * LANDING_INTERVAL) / LANDING_SECONDS
        )
        const away = pointer.state.u - (index + 0.5) / cards.length
        const rise = (1 - landed) * 130 + lean * (9 + index * 4) - Math.exp(-away * away * 22) * 4
        const turn = clamp(away * 18, -MAX_TILT, MAX_TILT)
        const nod = (pointer.state.v - 0.5) * -9 + lean * 12
        card.style.transform = `translateY(${rise.toFixed(2)}%) rotateY(${turn.toFixed(2)}deg) rotateX(${nod.toFixed(2)}deg)`
      })
    },
  }
}
