import type { SceneContext, SceneView } from '../scene-view'
import { createFraming } from '../stage'

/** The mended king, behind the tablets. */
export const createAdviceScene = (context: SceneContext): SceneView => {
  const { stage, king, pointer, materials } = context
  const framing = createFraming()
  return {
    groups: [king.group],
    update({ t, lean, portrait }) {
      king.showWhole()
      materials.uniforms.uCrackReveal.value = 1
      materials.uniforms.uCrackSelected.value = 0
      const y = portrait ? 0.35 : -0.55
      king.group.position.set(portrait ? 0.4 : 0.75, y, 0)
      king.group.rotation.set(0, t * 0.14 + pointer.slowX * 0.3, lean * -0.12)
      stage.eye.set(0, 2.5, portrait ? 19 : 13.6)
      stage.target.set(0, portrait ? 2.4 : 1.72, 0)
      framing.x = king.group.position.x
      framing.floorY = y
      return framing
    },
  }
}
