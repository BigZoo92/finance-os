import type { ChessStoryGame } from '@finance-os/chess/story-contract'
import { clamp, follow, mix } from '@/domains/shared/story/easing'
import type { SceneContext, SceneView } from '../scene-view'
import { createFraming } from '../stage'

/** One hammer blow per defeat, until the king breaks. Strike to go faster, or to mend it. */

const FIRST_BLOW = 0.7
const BLOW_EVERY = 0.46
/** How far the cracked king opens just before the last blow. */
const STRAIN = 0.078

export const createFallScene = (
  context: SceneContext,
  games: readonly ChessStoryGame[],
  low: number
): SceneView => {
  const { stage, store, king, pointer, materials, grooves, hammer, reducedMotion, bigTexts } =
    context
  const framing = createFraming()
  const last = games.length
  const ratingAfter = (blows: number) => String(games[Math.max(0, blows - 1)]?.rating ?? low)
  /** Blows given by hand, null while the scene plays by itself. */
  let manual: number | null = null
  let blows = 0
  let opening = 0

  const strike = () => {
    manual = blows >= last ? 0 : blows + 1
    hammer.punch = 1
  }

  return {
    groups: [king.group],
    enter() {
      manual = null
      blows = 0
      opening = 0
      store.set({ blows: 0 })
      bigTexts.fall?.setText(ratingAfter(0))
    },
    update({ t, dt, progress, lean, portrait, width, height }) {
      const played = reducedMotion
        ? last
        : clamp(Math.floor((t - FIRST_BLOW) / BLOW_EVERY) + 1, 0, last)
      const next = manual ?? played
      if (next !== blows) {
        if (next > blows) {
          hammer.punch = 1
          grooves.burst(width * 0.62, height * 0.45, next === last ? 34 : 9)
        }
        blows = next
        store.set({ blows })
        bigTexts.fall?.setText(ratingAfter(blows))
      }
      const goal = blows >= last ? 1 : (blows / last) * STRAIN
      opening = mix(opening, goal, reducedMotion ? 1 : follow(goal > opening ? 3.1 : 5.7, dt))
      materials.uniforms.uCrackReveal.value = 0
      king.group.position.set(portrait ? 0.2 : 1.15, 0, 0)
      king.group.rotation.set(
        0,
        0.8 + (reducedMotion ? 0 : t * 0.1) + pointer.slowX * 0.2,
        lean * -0.1
      )
      stage.eye.set(0, 2.5, (portrait ? 21 : 13.2) + opening * 1.5 - progress * 0.9)
      stage.target.set(0, (portrait ? 2.9 : 2.3) + opening * 0.1, 0)
      king.shatter({
        opening,
        t,
        lean,
        punch: hammer.punch,
        dt,
        push: { stage, pointer },
        reducedMotion,
      })
      framing.x = king.group.position.x
      return framing
    },
    tap: strike,
    key(direction) {
      if (direction > 0 || blows === 0) strike()
      else manual = blows - 1
    },
    invitation: () => (blows >= last ? 'Recolle' : 'Frappe'),
    cursor: 'pointer',
  }
}
