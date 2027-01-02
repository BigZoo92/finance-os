import { BoxGeometry, Color, Group, Matrix4, Mesh, Plane, Quaternion, Vector3 } from 'three'
import { follow, mix, springOut } from '@/domains/shared/story/easing'
import { angleHour, hourAngle, shortestTurn } from '../../model/dial'
import { withoutEdges } from '../geometry'
import {
  castAndReceive,
  createInstances,
  pointerIsActive,
  type SceneContext,
  type SceneView,
} from '../scene-view'
import { createFraming } from '../stage'

/** Sundial: twenty-four blocks as tall as their games, the shadow of the king tells the hour. */

const RADIUS = 4.1
const MAX_HEIGHT = 2.7
const SUN_DISTANCE = 9
const DAWN = 8
const HOURS_PER_SECOND = 3
const HOT = new Color(1, 0.52, 0.18)
const PLAIN = new Color(1, 1, 1)
const UP = new Vector3(0, 1, 0)

export const createDialScene = (context: SceneContext): SceneView => {
  const { stage, store, pointer, materials, pieces, reducedMotion, story, bigTexts } = context
  const busiest = Math.max(1, ...story.hours.map(hour => hour.games))
  const heights = story.hours.map(hour => 0.07 + (hour.games / busiest) * MAX_HEIGHT)
  const heat = new Float32Array(24)

  const group = new Group()
  const box = withoutEdges(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0))
  const blocks = createInstances(box, materials.blocks, 24)
  blocks.setColorAt(0, PLAIN)
  const gnomon = castAndReceive(new Mesh(pieces.king, materials.white))
  gnomon.scale.setScalar(0.62)
  group.add(blocks, gnomon)

  const matrix = new Matrix4()
  const quaternion = new Quaternion()
  const place = new Vector3()
  const scale = new Vector3()
  const color = new Color()
  const ground = new Plane(new Vector3(0, 1, 0), 0)
  const point = new Vector3()

  const pose = (t: number, selected: number, lean: number, dt: number) => {
    for (let hour = 0; hour < 24; hour += 1) {
      const rise = reducedMotion ? 1 : springOut((t - 0.1 - hour * 0.035) / 1.1)
      const warmth = mix(
        heat[hour] ?? 0,
        hour === selected ? 1 : 0,
        reducedMotion ? 1 : follow(10.5, dt)
      )
      heat[hour] = warmth
      const angle = hourAngle(hour)
      const height = (heights[hour] ?? 0) * rise * (1 + lean * 0.25 * Math.sin(hour * 1.7)) + 0.001
      quaternion.setFromAxisAngle(UP, -angle)
      place.set(Math.sin(angle) * RADIUS, 0, -Math.cos(angle) * RADIUS)
      matrix.compose(place, quaternion, scale.set(0.74, height, 0.5))
      blocks.setMatrixAt(hour, matrix)
      blocks.setColorAt(hour, color.copy(PLAIN).lerp(HOT, warmth))
    }
    blocks.instanceMatrix.needsUpdate = true
    if (blocks.instanceColor) blocks.instanceColor.needsUpdate = true
  }

  const framing = createFraming({
    span: 7.4,
    fade: 6.6,
    keyIntensity: 3.1,
    lightY: 6.6,
    fixedLight: true,
    bounce: 0.5,
    backdrop: 'flat',
  })
  const busiestAt = store.get().hour
  const noon = busiestAt < DAWN ? busiestAt + 24 : busiestAt
  let sun = hourAngle(DAWN)
  /** The sun follows the reader; before, it rises by itself and rests on the busiest hour. */
  let isManual = false
  let hasTurned = false

  const pointerAngle = () => {
    const ray = stage.ray(pointer.x, pointer.y)
    if (!ray.intersectPlane(ground, point)) return null
    point.sub(group.position)
    return point.length() > 0.6 ? Math.atan2(point.x, -point.z) : null
  }

  return {
    groups: [group],
    update(pulse) {
      const { t, dt, progress, lean, portrait } = pulse
      const x = portrait ? 0 : 3.1
      group.position.set(x, 0, portrait ? 0.6 : 0.2)
      group.rotation.y = lean * 0.12
      stage.eye.set(0, portrait ? 27 : 14.6 - progress, portrait ? 25 : 17.2 - progress * 0.6)
      stage.target.set(0, portrait ? -0.6 : 0, portrait ? 0.7 : 0.35)
      stage.aim()

      const pick = store.get().hourPick
      let goal = sun
      if (pick !== null) goal = hourAngle(pick)
      else if (isManual && pointerIsActive(context, pulse)) goal = pointerAngle() ?? sun
      else if (!isManual)
        goal = hourAngle(reducedMotion ? noon : Math.min(noon, DAWN + t * HOURS_PER_SECOND))
      sun += shortestTurn(sun, goal) * (reducedMotion ? 1 : follow(7.7, dt))
      const hour = angleHour(sun)
      store.set({ hour })
      bigTexts.dial?.setText(`${hour}\u00a0h`)

      pose(t, hour, lean, dt)
      gnomon.rotation.z = lean * -0.1
      framing.x = x
      framing.lightX = -Math.sin(sun) * SUN_DISTANCE
      framing.lightZ = Math.cos(sun) * SUN_DISTANCE
      return framing
    },
    tap() {
      isManual = true
      hasTurned = true
    },
    drag() {
      isManual = true
      hasTurned = true
    },
    key(direction) {
      isManual = true
      store.set({ hourPick: (store.get().hour + direction + 24) % 24 })
    },
    // A mouse takes the sun as soon as it moves over the dial.
    hover() {
      isManual = true
    },
    invitation: () => (hasTurned ? null : 'Tourne le soleil'),
  }
}
