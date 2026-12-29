import { Color, Group, Matrix4, Quaternion, Vector3 } from 'three'
import { clamp, follow, mix, smootherstep } from '@/domains/shared/story/easing'
import { seededRandom } from '../../model/random'
import { sessionReplay } from '../../model/replays'
import { createInstances, pointerIsActive, type SceneContext, type SceneView } from '../scene-view'
import { createFraming } from '../stage'

/** One pawn per game of the longest session, dropped in order. A lost game lies down. */

const MAX_COLUMNS = 11
const GAP_X = 1.75
const GAP_Z = 2.5
/** Radius of the pawn's foot: it topples around its edge. */
const FOOT = 0.61
const LYING = 1.42
const HALF_HEIGHT = 0.75
const PAWNS_PER_SECOND = 12.5
/** Squared reach of the pointer around the middle of a pawn, in half screens. */
const PICK_DISTANCE = 0.022
const FULL_COLUMNS = 11
const HOT = new Color(1, 0.36, 0.86)
const PLAIN = new Color(1, 1, 1)

/** Columns of the grid: as wide as the owner's 55 games, tighter for a short session. */
export const pawnColumns = (count: number) =>
  Math.min(MAX_COLUMNS, Math.max(3, Math.round(Math.sqrt(count * 2.2))))

export const createNightScene = (context: SceneContext): SceneView => {
  const { stage, store, pointer, materials, pieces, reducedMotion, calendar, story } = context
  const games = story.longestSession
  const count = games.length
  const columns = pawnColumns(count)
  const rows = Math.ceil(count / columns)
  /** The camera comes closer to a small crowd. */
  const zoom = Math.max(0.74, columns / FULL_COLUMNS, rows / 5)
  /** A short session stands closer to the reader, clear of the top of the page. */
  const forward = Math.max(0, 4 - rows) * 1.15
  const random = seededRandom(23)
  const pawns = games.map((game, index) => ({
    yaw: (random() < 0.5 ? 0 : Math.PI) + (random() - 0.5) * 1.5,
    x: ((index % columns) - (columns - 1) / 2) * GAP_X + (random() - 0.5) * 0.22,
    z: (Math.floor(index / columns) - (rows - 1) / 2) * GAP_Z + (random() - 0.5) * 0.3 + forward,
    lost: game.outcome === 'loss',
    /** 0 to 1 while the pointer lifts it. */
    lift: 0,
    /** Middle of the stone, wherever the pawn has fallen. */
    middle: new Vector3(),
  }))
  const group = new Group()
  const mesh = createInstances(pieces.pawn, materials.pawns, count)
  mesh.setColorAt(0, PLAIN)
  group.add(mesh)

  const matrix = new Matrix4()
  const quaternion = new Quaternion()
  const axis = new Vector3()
  const foot = new Vector3()
  const place = new Vector3()
  const scale = new Vector3()
  const color = new Color()
  const projected = new Vector3()

  const pose = (dropped: number, hot: number, sway: number, dt: number) => {
    pawns.forEach((pawn, index) => {
      const landing = clamp(dropped - index + 1)
      const topple = pawn.lost ? clamp((dropped - index - 0.15) * 0.8) : 0
      pawn.lift = mix(pawn.lift, index === hot ? 1 : 0, reducedMotion ? 1 : follow(11.9, dt))
      const rest = 1 - pawn.lift
      const angle =
        (topple * topple * LYING + (1 - topple) * sway * (0.6 + 0.5 * Math.sin(index * 2.3))) * rest
      const forwardX = Math.sin(pawn.yaw)
      const forwardZ = Math.cos(pawn.yaw)
      quaternion.setFromAxisAngle(axis.set(forwardZ, 0, -forwardX), angle)
      foot.set(-forwardX * FOOT, 0, -forwardZ * FOOT).applyQuaternion(quaternion)
      const fallHeight = (1 - landing) * (1 - landing) * 5
      place.set(
        pawn.x + forwardX * FOOT + foot.x,
        foot.y + fallHeight + pawn.lift * 0.45,
        pawn.z + forwardZ * FOOT + foot.z
      )
      matrix.compose(place, quaternion, scale.setScalar(landing > 0 ? 1 + pawn.lift * 0.12 : 0))
      mesh.setMatrixAt(index, matrix)
      pawn.middle.set(0, HALF_HEIGHT, 0).applyMatrix4(matrix)
      mesh.setColorAt(index, color.copy(PLAIN).lerp(HOT, pawn.lift))
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }

  const nearestToPointer = (dropped: number, aspect: number) => {
    let best = PICK_DISTANCE / (zoom * zoom)
    let found = -1
    for (let index = 0; index < Math.min(count, dropped); index += 1) {
      const pawn = pawns[index]
      if (!pawn) continue
      projected.copy(pawn.middle).project(stage.camera)
      const distance = ((projected.x - pointer.x) * aspect) ** 2 + (projected.y - pointer.y) ** 2
      if (distance < best) {
        best = distance
        found = index
      }
    }
    return found
  }

  const framing = createFraming({
    span: 12 * Math.max(1, zoom),
    lightX: -6,
    lightY: 9,
    lightZ: 3,
    fade: 40,
    keyIntensity: 3,
    environment: 0.4,
    bounce: 0.5,
    backdrop: 'flat',
  })
  let hovered = -1
  let opened = false
  let dropped = 0
  let aspectNow = 1

  const open = (index: number) => {
    const replay = sessionReplay(story, index, calendar)
    if (!replay) return
    opened = true
    store.set({ replay })
  }

  return {
    groups: [group],
    update(pulse) {
      const { t, dt, progress, lean, portrait, aspect } = pulse
      aspectNow = aspect
      dropped = reducedMotion
        ? count + 2
        : clamp((t - 0.35) * PAWNS_PER_SECOND + progress * 6, 0, count + 1.6)
      const e = reducedMotion ? 1 : smootherstep(clamp(t / 3.7))
      stage.eye.set(
        mix(portrait ? 1 : 3.4, 0, e) * zoom + pointer.slowX * 0.6,
        (mix(2.8, portrait ? 19 : 9.8, e) - progress * 0.5) * zoom,
        (mix(portrait ? 6 : 2, portrait ? 33 : 17.8, e) - progress * 1.1) * zoom
      )
      stage.target.set(
        mix(portrait ? 0 : -1.2, 0, e) * zoom,
        mix(0.7, portrait ? -1.5 : -0.6, e) * zoom,
        mix(-4.5, portrait ? -3.6 : 2.3, e) * zoom
      )
      stage.aim()
      const pick = store.get().sessionPick
      hovered = pick ?? (pointerIsActive(context, pulse) ? nearestToPointer(dropped, aspect) : -1)
      pose(dropped, hovered, lean * 0.4, dt)
      store.set({
        sessionGame: hovered >= 0 ? hovered : clamp(Math.floor(dropped), 0, count - 1),
      })
      if (hovered >= 0 && pick === null) context.showTip('session', hovered)
      return framing
    },
    tap() {
      open(nearestToPointer(dropped, aspectNow))
    },
    key(direction) {
      const { sessionPick, sessionGame } = store.get()
      store.set({ sessionPick: clamp((sessionPick ?? sessionGame) + direction, 0, count - 1) })
    },
    invitation: () => (opened ? null : 'Rejoue une partie'),
  }
}
