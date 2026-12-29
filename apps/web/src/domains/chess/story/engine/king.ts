import { Euler, Group, Mesh, Plane, Vector3, type BufferGeometry } from 'three'
import { follow } from '@/domains/shared/story/easing'
import { seededRandom } from '../model/random'
import type { Materials } from './materials'
import type { PointerState } from './pointer'
import type { Stage } from './stage'

/** The marble king, whole or in twenty-odd pieces that part, drift and come back together. */

export interface ShardGeometry {
  readonly geometry: BufferGeometry
  readonly center: readonly number[]
}

/** Below this, the king is whole. */
const CLOSED = 0.002
const OPEN = 0.5
const SPRING_RATE = 8.4

const cast = (mesh: Mesh) => {
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

export const createKing = (
  geometry: BufferGeometry,
  shardGeometries: readonly ShardGeometry[],
  materials: Materials
) => {
  const random = seededRandom(13)
  const group = new Group()
  const whole = cast(new Mesh(geometry, materials.cracked))
  const pieces = new Group()
  group.add(whole, pieces)
  const shards = shardGeometries.map(({ geometry: shape, center }) => {
    const [x = 0, y = 0, z = 0] = center
    const mesh = cast(new Mesh(shape, materials.shard))
    pieces.add(mesh)
    return {
      mesh,
      center: new Vector3(x, y, z),
      away: new Vector3(x * 1.5, (y - 1.9) * 0.45, z * 1.5 + 0.12).normalize(),
      spinX: random() - 0.5,
      spinY: random() - 0.5,
      spinZ: random() - 0.5,
      reach: 0.6 + random() * 0.9,
      offset: new Vector3(),
    }
  })
  const front = new Plane(new Vector3(0, 0, 1), 0)
  const hit = new Vector3()
  const goal = new Vector3()
  const pivot = new Vector3()
  const rotation = new Euler()

  return {
    group,
    whole,
    /** Parts the shards by `opening` (0 to 1) around the pointer when it can push them. */
    shatter({
      opening,
      t,
      lean,
      punch,
      dt,
      push,
      reducedMotion,
    }: {
      readonly opening: number
      readonly t: number
      readonly lean: number
      readonly punch: number
      readonly dt: number
      readonly push: { readonly stage: Stage; readonly pointer: PointerState } | null
      readonly reducedMotion: boolean
    }) {
      whole.visible = opening < CLOSED
      pieces.visible = !whole.visible
      if (whole.visible) return
      let isPushed = false
      if (push && opening > 0.4) {
        push.stage.aim()
        const ray = push.stage.ray(push.pointer.slowX, push.pointer.slowY)
        if (ray.intersectPlane(front, hit)) {
          group.updateMatrixWorld()
          group.worldToLocal(hit)
          isPushed = true
        }
      }
      const isOpen = opening > OPEN
      const share = reducedMotion ? 1 : follow(SPRING_RATE, dt)
      for (const { mesh, center, away, spinX, spinY, spinZ, reach, offset } of shards) {
        const e = opening * opening * (3 - 2 * opening) * reach * 0.95
        const drift = isOpen && !reducedMotion ? Math.sin(t * 0.8 + reach * 9) * 0.09 : 0
        goal.set(
          away.x * e * 1.9,
          away.y * e * 1.5 + Math.sin(e * 2.2) * 0.2 + drift - lean * e * 1.1 * reach,
          away.z * e * 1.7
        )
        if (!isOpen) goal.addScaledVector(away, punch * 0.05)
        if (isPushed) {
          const dx = center.x + goal.x - hit.x
          const dy = center.y + goal.y - hit.y
          const force = Math.exp(-(dx * dx + dy * dy) * 0.9) * 1.1 * opening
          goal.x += (dx < 0 ? -1 : 1) * force
          goal.y += dy * force * 0.8
        }
        offset.lerp(goal, share)
        const turn = isOpen && !reducedMotion ? t * 0.12 * reach : 0
        rotation.set(
          spinX * e * 1.8 + turn * spinX * 3,
          spinY * e * 2.2 + turn,
          spinZ * e * 1.8 + lean * e * 0.5
        )
        mesh.rotation.copy(rotation)
        // Shards are modelled in place: they turn around their own centre.
        mesh.position.copy(center).add(offset).sub(pivot.copy(center).applyEuler(rotation))
      }
    },
    showWhole() {
      whole.visible = true
      pieces.visible = false
    },
  }
}
export type KingModel = ReturnType<typeof createKing>
