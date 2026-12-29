import { LONG_AGO, MAX_SPOTS } from './page-state'
import type { SceneMotionFactory } from './scene-motion'

/** Deadly venom: six spots at most, the next click makes them burst. */

const CLICK_TRAVEL = 14
const BURST_DELAY = 0.35

export const createTwitchMotion: SceneMotionFactory = context => {
  const { host, page, pointer, store } = context
  let count = 0
  let isBursting = false
  let burstAt = LONG_AGO
  let hasPlayed = false
  let answered = store.get().spotRequests

  const burst = () => {
    isBursting = true
    burstAt = context.now
    if (!host.reducedMotion) page.venomBurstAt = context.now
    host.director.kick(9)
    store.set({ spots: 0 })
  }

  const poison = (x: number, y: number) => {
    if (isBursting) return
    hasPlayed = true
    if (count >= MAX_SPOTS) {
      burst()
      return
    }
    // Time stands still for a reader who asked for no motion: the spot is born grown.
    const bornAt = host.reducedMotion ? context.now - 10 : context.now
    page.spots.set([x, y, bornAt], count * 3)
    count += 1
    store.set({ spots: count })
  }

  return {
    update() {
      const { spotRequests } = store.get()
      if (spotRequests !== answered) {
        answered = spotRequests
        poison(0.2 + Math.random() * 0.45, 0.35 + Math.random() * 0.45)
      }
      if (isBursting && (host.reducedMotion || context.now - burstAt > BURST_DELAY)) {
        isBursting = false
        count = 0
        page.spots.fill(LONG_AGO)
      }
    },
    release({ end, travel }) {
      if (travel < CLICK_TRAVEL) poison(...pointer.toShader(end))
    },
    celebrate() {
      if (!host.reducedMotion) page.venomBurstAt = context.now
    },
    hint: () => (hasPlayed ? '' : 'Empoisonne'),
  }
}
