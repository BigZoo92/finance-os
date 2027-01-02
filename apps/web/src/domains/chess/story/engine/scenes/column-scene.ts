import {
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  Plane,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three'
import { clamp, follow, mix, smootherstep, smoothstep } from '@/domains/shared/story/easing'
import { COLUMN_HEIGHT, columnIndex, columnOutline, columnRadii, columnY } from '../../model/column'
import { withoutEdges } from '../geometry'
import { castAndReceive, pointerIsActive, type SceneContext, type SceneView } from '../scene-view'
import { createFraming } from '../stage'

/** The rating turned on a lathe, one groove per game. The scroll climbs it to the king. */

const SEGMENTS = 96
const PLINTH = [
  [0, -0.9],
  [2.5, -0.9],
  [2.5, -0.55],
  [2.2, -0.5],
  [2.25, -0.32],
  [1.9, -0.14],
  [1.2, -0.02],
  [0, 0],
] as const
const IDLE_SPIN = 0.12

const turnOnLathe = (outline: readonly (readonly [number, number])[]) =>
  withoutEdges(
    new LatheGeometry(
      outline.map(([radius, height]) => new Vector2(radius, height)),
      SEGMENTS
    )
  )

export const createColumnScene = (context: SceneContext, ratings: readonly number[]): SceneView => {
  const { stage, store, king, pointer, materials, reducedMotion, bigTexts } = context
  const count = ratings.length
  const radii = columnRadii(ratings)
  const group = new Group()
  group.add(
    castAndReceive(new Mesh(turnOnLathe(columnOutline(radii)), materials.white)),
    castAndReceive(new Mesh(turnOnLathe(PLINTH), materials.white))
  )
  const ring = new Mesh(
    new TorusGeometry(1, 0.026, 10, 120).rotateX(Math.PI / 2),
    new MeshStandardMaterial({
      color: 0xe88a3a,
      metalness: 0.85,
      roughness: 0.22,
      emissive: 0x7a3200,
      emissiveIntensity: 0.5,
    })
  )
  group.add(ring)

  const face = new Plane(new Vector3(0, 0, 1), 0)
  const point = new Vector3()
  const framing = createFraming({ span: 7, fade: 11, backdrop: 'tower' })
  let spin = 0
  let spinSpeed = 0
  /** Climb from the place of the scroll to the game picked with the keyboard. */
  let detour = 0

  const gameUnderPointer = (x: number) => {
    const ray = stage.ray(pointer.x, pointer.y)
    if (!ray.intersectPlane(face, point)) return null
    const isOnStone = Math.abs(point.x - x) < 2.4 && point.y > 0 && point.y < COLUMN_HEIGHT
    return isOnStone ? columnIndex(point.y, count) : null
  }

  return {
    groups: [group, king.group],
    update(pulse) {
      const { t, dt, progress, lean, velocity, portrait, aspect } = pulse
      king.showWhole()
      materials.uniforms.uCrackReveal.value = 1
      materials.uniforms.uCrackSelected.value = 0
      if (!reducedMotion) {
        spinSpeed = spinSpeed * Math.exp(-2.1 * dt) + velocity * dt * 3
        if (!pointer.dragging) spin += (spinSpeed + IDLE_SPIN) * dt
      }
      const climb = clamp((progress - 0.04) / 0.82)
      const scrolled = climb * COLUMN_HEIGHT
      const pick = store.get().ratingPick
      const goal = pick === null ? 0 : columnY(pick, count) - scrolled
      detour = mix(detour, goal, reducedMotion ? 1 : follow(7, dt))
      const height = scrolled + detour
      const top = smoothstep(0.86, 1, progress) * (pick === null ? 1 : 0)
      const x = portrait ? 1.75 : aspect * 1.05
      group.rotation.y = spin
      group.position.set(x, 0, 0)
      king.group.rotation.set(0, spin, 0)
      king.group.position.set(x, COLUMN_HEIGHT, 0)
      const approach = reducedMotion ? 0 : 1 - smootherstep(clamp(t / 1.3))
      stage.eye.set(
        approach * 2,
        height + 1.1 + top * 1.7 + lean * 0.5,
        (portrait ? 17 : 12.4) + top * 1.5 + approach * 5
      )
      stage.target.set(0, height + (portrait ? 1.2 : 0.15) + top * 1.9, 0)
      stage.aim()

      let game = columnIndex(scrolled, count)
      if (pick !== null) game = pick
      else if (pointerIsActive(context, pulse) && Math.abs(velocity) < 0.5) {
        game = gameUnderPointer(x) ?? game
      }
      store.set({ ratingGame: game })
      bigTexts.column?.setText(String(ratings[game] ?? ''))
      const radius = (radii[game] ?? 1) + 0.02
      ring.scale.set(radius, 1, radius)
      ring.position.y = mix(
        ring.position.y,
        columnY(game, count),
        reducedMotion ? 1 : follow(21, dt)
      )
      framing.x = x
      framing.y = height
      return framing
    },
    drag(angle) {
      spin += angle
      spinSpeed = angle * 14
    },
    key(direction) {
      const { ratingPick, ratingGame } = store.get()
      const step = Math.max(1, Math.round(count / 200))
      store.set({ ratingPick: clamp((ratingPick ?? ratingGame) + direction * step, 0, count - 1) })
    },
    cursor: 'grab',
  }
}
