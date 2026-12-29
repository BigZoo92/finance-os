import { clamp, follow, mix, smootherstep, smoothstep } from '@/domains/shared/story/easing'
import { turnaroundReplay } from '../../model/replays'
import { nearestCrack } from '../crack-map'
import { pointerIsActive, type SceneContext, type SceneView } from '../scene-view'
import { createFraming } from '../stage'

/** The broken king is put back together: each crack is a game that changed hands. */

const CRACKS_FROM = 1.9
const CRACKS_TO = 2.7

export const createCracksScene = (context: SceneContext, crackPixels: Uint8Array): SceneView => {
  const { stage, store, king, pointer, materials, reducedMotion, calendar, story } = context
  const { turnarounds } = story
  const framing = createFraming({ lightX: 5 })
  let spin = 0
  let spinSpeed = 1
  let selected = -1
  let hasOpened = false

  const crackUnderPointer = () => {
    stage.aim()
    stage.ray(pointer.x, pointer.y)
    const hit = stage.hit(king.whole)
    if (!hit) return { isOver: false, game: -1 }
    const { turnaroundKind } = store.get()
    const accepts = (game: number) =>
      turnaroundKind === null || turnarounds[game]?.kind === turnaroundKind
    return {
      isOver: true,
      game: nearestCrack(crackPixels, king.group.worldToLocal(hit.point), accepts),
    }
  }

  const open = (game: number) => {
    const turnaround = turnarounds[game]
    if (!turnaround) return
    hasOpened = true
    store.set({ replay: turnaroundReplay(turnaround, calendar) })
  }

  return {
    groups: [king.group],
    update(pulse) {
      const { t, dt, progress, lean, portrait } = pulse
      const mending = reducedMotion ? 1 : smootherstep(clamp((t - 0.5) / 1.5))
      const closer = reducedMotion ? 1 : smootherstep(clamp((t - 1.6) / 1.2))
      if (!pointer.dragging && !reducedMotion) spin += dt * 0.13 * spinSpeed
      king.group.position.set(portrait ? 0.9 : 0.15, portrait ? -0.35 : -0.12, 0)
      king.group.rotation.set(0, 3.4 + spin + pointer.slowX * 0.2 + progress * 0.8, lean * -0.12)
      stage.eye.set(
        0,
        mix(2.5, 2.9, closer),
        portrait ? 20.5 : mix(12.6, 9.8, closer) - progress * 0.5
      )
      stage.target.set(0, portrait ? 2.9 : mix(2.1, 2.25, closer), 0)
      king.shatter({
        opening: 1 - mending,
        t,
        lean,
        punch: 0,
        dt,
        push: null,
        reducedMotion,
      })
      materials.uniforms.uCrackReveal.value = reducedMotion
        ? 1
        : smoothstep(CRACKS_FROM, CRACKS_TO, t)

      selected = store.get().turnaroundPick ?? -1
      let isOver = false
      if (selected < 0 && pointerIsActive(context, pulse) && (t > 2.4 || reducedMotion)) {
        king.group.updateMatrixWorld()
        const found = crackUnderPointer()
        isOver = found.isOver
        selected = found.game
        if (selected >= 0) context.showTip('turnaround', selected)
      }
      // The king holds still under the pointer, so a thin crack can be reached.
      spinSpeed = mix(spinSpeed, isOver ? 0 : 1, follow(6, dt))
      materials.uniforms.uCrackSelected.value = selected + 1
      framing.x = king.group.position.x
      return framing
    },
    tap() {
      open(crackUnderPointer().game)
    },
    drag(angle) {
      spin += angle
    },
    key(direction) {
      const next = (store.get().turnaroundPick ?? -1) + direction
      store.set({ turnaroundPick: (next + turnarounds.length) % turnarounds.length })
    },
    invitation: () => (hasOpened ? null : 'Ouvre une fissure'),
    cursor: 'grab',
  }
}
