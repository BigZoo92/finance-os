import { LONG_AGO, MAX_WAVES } from './page-state'
import type { SceneMotionFactory } from './scene-motion'

/** Counter-attack: hold to charge, let go to send one to three shock waves. */

const SECONDS_TO_CHARGE = 1.1
const DISCHARGE_RATE = 4
const MIN_CHARGE = 0.02
const WAVE_INTERVAL = 0.13
const FIRST_WAVE_DELAY = 1.5
/** Where the buttons strike, on the face of the splash. */
const CENTER = [0.45, 0.5] as const

export const createJaxMotion: SceneMotionFactory = context => {
  const { host, page, pointer, store } = context
  let hasPlayed = false
  let wasCharging = false
  let hasGreeted = false

  const wave = (at: readonly [number, number], delay: number) => {
    if (host.reducedMotion) return
    page.waves.copyWithin(3, 0, (MAX_WAVES - 1) * 3)
    page.waves.set([at[0], at[1], context.now + delay])
  }

  const strike = () => {
    const [x = CENTER[0], y = CENTER[1]] = page.chargeAt
    const count = 1 + Math.floor(page.charge * 2.2)
    for (let index = 0; index < count; index += 1) wave([x, y], index * WAVE_INTERVAL)
    host.director.kick(count * 3 + page.charge * 9)
    store.set({ waves: store.get().waves + count })
    hasPlayed = true
  }

  const followHand = () => {
    if (pointer.drag) page.chargeAt.set([pointer.state.u, pointer.state.v])
    else if (store.get().isCharging) page.chargeAt.set(CENTER)
  }

  return {
    enter() {
      hasGreeted = false
    },
    leave() {
      page.waves.fill(LONG_AGO)
    },
    update({ dt, clock, isSettled }) {
      const isCharging = isSettled && (pointer.drag !== null || store.get().isCharging)
      if (isCharging) {
        followHand()
        page.charge = Math.min(1, page.charge + dt / SECONDS_TO_CHARGE)
      } else {
        if (wasCharging && isSettled && page.charge > MIN_CHARGE) strike()
        page.charge = Math.max(0, page.charge - dt * DISCHARGE_RATE)
      }
      wasCharging = isCharging
      if (!hasPlayed && !hasGreeted && isSettled && clock > FIRST_WAVE_DELAY) {
        hasGreeted = true
        wave(CENTER, 0)
      }
    },
    cancel() {
      wasCharging = false
    },
    celebrate: () => wave(CENTER, 0),
    hint: () => (hasPlayed ? '' : 'Maintiens, puis relâche'),
  }
}
