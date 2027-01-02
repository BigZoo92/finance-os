import type { SceneContext, SceneView } from '../scene-view'
import { createFraming } from '../stage'

/** « RO » and the king that stands for the I. It drops from the sky on the first visit. */

const LANDING = 0.55
const CAMERA_Y = 2.5

export const createKingScene = (context: SceneContext, strike: () => void): SceneView => {
  const { stage, king, pointer, materials, grooves, hammer, reducedMotion, bigTexts } = context
  const framing = createFraming()
  let isArriving = !reducedMotion
  let hasLanded = false
  let viewHeight = 1
  let viewWidth = 1

  const altitude = (t: number) => {
    if (!isArriving) return 0
    const drop = Math.max(0, 1 - t / LANDING)
    const since = t - LANDING
    const bounce = since > 0 ? Math.abs(Math.sin(since * 7)) * Math.exp(-since * 4.2) * 0.7 : 0
    return drop * drop * 9 + bounce
  }

  return {
    groups: [king.group],
    enter() {
      if (hasLanded) isArriving = false
    },
    update({ t, progress, lean, portrait, aspect, width, height }) {
      viewWidth = width
      viewHeight = height
      king.showWhole()
      materials.uniforms.uCrackReveal.value = 0
      if (isArriving && !hasLanded && t > LANDING) {
        hasLanded = true
        grooves.burst(viewWidth * 0.5, viewHeight * 0.86, 22)
        hammer.punch = 1
      }
      const distance = (portrait ? 20.6 : 13.6) - progress * 1.6
      const box = bigTexts.king?.box
      const edge = portrait || !box ? width * 0.7 : box.x + box.z + height * 0.16
      const reach = Math.tan((stage.camera.fov * Math.PI) / 360) * (portrait ? 19 : 13.6)
      const x = ((edge / width) * 2 - 1) * reach * aspect
      king.group.position.set(x, altitude(t), 0)
      king.group.rotation.set(
        0,
        0.35 + (reducedMotion ? 0 : t * 0.16) + pointer.slowX * 0.25,
        lean * -0.14
      )
      stage.eye.set(pointer.slowX * 0.25, CAMERA_Y + pointer.slowY * 0.15, distance)
      stage.target.set(0, portrait ? 2.45 : 2.35, 0)
      framing.x = x
      return framing
    },
    tap: strike,
    invitation: () => 'Frappe',
    cursor: 'pointer',
  }
}
