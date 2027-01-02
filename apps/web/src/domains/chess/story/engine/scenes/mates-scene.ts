import { Box3, BoxGeometry, Color, Group, Matrix4, Mesh, Quaternion, Ray, Vector3 } from 'three'
import { follow, mix, springOut } from '@/domains/shared/story/easing'
import { isDarkSquare, moveSquares, squareIndex, squareName } from '../../model/board'
import { MATING_PIECES, mateCount, mateExamples, mateSquare } from '../../model/mates'
import type { MateExample } from '../../model/types'
import { withoutEdges } from '../geometry'
import {
  castAndReceive,
  createInstances,
  pointerIsActive,
  type SceneContext,
  type SceneView,
} from '../scene-view'
import { createFraming } from '../stage'

/** Sixty-four columns, as tall as the kings that fell there. The king stands on the chosen one. */

const PIECE_SCALE = 0.4
const LIGHT = new Color(0.97, 0.96, 0.95)
const DARK = new Color(0.13, 0.12, 0.15)
const PINK = new Color(1, 0.36, 0.86)
const BASE_HEIGHT = 0.1
const TALLEST = 3
/** Few mates never make tall columns: one mate alone must not look like fifty. */
const MIN_SCALE = 18
const TOUR_START = 3.4
const TOUR_STEP = 3.4
const TOUR_STOPS = 6
const MATING_SHAPES = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' } as const

const squareX = (index: number) => (index & 7) - 3.5
const squareZ = (index: number) => (index >> 3) - 3.5
/** Distance from g8, where the wave starts. */
const waveOf = (index: number) => Math.hypot((index & 7) - 6, index >> 3)

export const createMatesScene = (context: SceneContext): SceneView => {
  const { stage, store, pointer, materials, pieces, reducedMotion, story } = context
  const group = new Group()
  const box = withoutEdges(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0))
  const columns = createInstances(box, materials.blocks, 64)
  columns.setColorAt(0, LIGHT)
  const king = castAndReceive(new Mesh(pieces.king, materials.white))
  king.scale.setScalar(PIECE_SCALE)
  const killers = MATING_PIECES.map(piece => {
    const mesh = castAndReceive(new Mesh(pieces[MATING_SHAPES[piece]], materials.black))
    mesh.scale.setScalar(PIECE_SCALE)
    return { piece, mesh }
  })
  group.add(columns, king, ...killers.map(killer => killer.mesh))

  const heights = new Float32Array(64).fill(BASE_HEIGHT)
  const goals = new Float32Array(64).fill(BASE_HEIGHT)
  const glow = new Float32Array(64)
  const kingPlace = new Vector3(2.5, 0, -3.5)
  const killerPlace = new Vector3()

  const matrix = new Matrix4()
  const upright = new Quaternion()
  const place = new Vector3()
  const scale = new Vector3()
  const color = new Color()
  const inverse = new Matrix4()
  const localRay = new Ray()
  const bounds = new Box3()
  const point = new Vector3()

  let shownSide = store.get().mateSide
  let shownPiece = store.get().matePiece
  let selected = 0
  let example: MateExample | null = null
  let isStale = true

  /** Recomputes the goals when a panel or the tour changed the choice. */
  const readChoice = () => {
    const { mateSide, matePiece, mateSquare: square, mateExample } = store.get()
    if (isStale || mateSide !== shownSide || matePiece !== shownPiece) {
      isStale = false
      shownSide = mateSide
      shownPiece = matePiece
      let most = MIN_SCALE
      for (const entry of story.mates[mateSide].squares) {
        most = Math.max(most, mateCount(entry, matePiece))
      }
      goals.fill(BASE_HEIGHT)
      for (const entry of story.mates[mateSide].squares) {
        goals[squareIndex(entry.square)] =
          BASE_HEIGHT + (mateCount(entry, matePiece) * TALLEST) / most
      }
    }
    selected = squareIndex(square)
    const examples = mateExamples(mateSquare(story, mateSide, square), matePiece)
    example = examples[mateExample % Math.max(1, examples.length)] ?? null
  }

  const rise = (index: number, t: number) =>
    reducedMotion ? 1 : springOut(t - 0.15 - waveOf(index) * 0.075)

  const pose = (t: number, lit: number, lean: number, dt: number) => {
    const grow = reducedMotion ? 1 : follow(8.4, dt)
    const light = reducedMotion ? 1 : follow(13.4, dt)
    for (let index = 0; index < 64; index += 1) {
      const height = mix(heights[index] ?? 0, goals[index] ?? 0, grow)
      const shine = mix(glow[index] ?? 0, index === lit ? 1 : 0, light)
      heights[index] = height
      glow[index] = shine
      const ripple = Math.abs(lean) * 0.55 * (1 + Math.sin(waveOf(index) * 1.5 - t * 11))
      place.set(squareX(index), 0, squareZ(index))
      scale.set(0.975, Math.max(0.001, height * rise(index, t) + ripple), 0.975)
      matrix.compose(place, upright, scale)
      columns.setMatrixAt(index, matrix)
      columns.setColorAt(
        index,
        color.copy(isDarkSquare(index) ? DARK : LIGHT).lerp(PINK, shine * 0.9)
      )
    }
    columns.instanceMatrix.needsUpdate = true
    if (columns.instanceColor) columns.instanceColor.needsUpdate = true
  }

  /** Slides a piece to the top of a column, hopping over what stands between. */
  const hop = (mesh: Mesh, at: Vector3, index: number, t: number, rate: number, lift: number) => {
    place.set(squareX(index), (heights[index] ?? 0) * rise(index, t), squareZ(index))
    const distance = Math.hypot(place.x - at.x, place.z - at.z)
    at.lerp(place, rate)
    mesh.position.set(at.x, at.y + Math.min(distance, 2.5) * 0.55 + lift, at.z)
  }

  const columnUnderPointer = () => {
    localRay
      .copy(stage.ray(pointer.x, pointer.y))
      .applyMatrix4(inverse.copy(group.matrixWorld).invert())
    let nearest = Number.POSITIVE_INFINITY
    let found = -1
    for (let index = 0; index < 64; index += 1) {
      const x = squareX(index)
      const z = squareZ(index)
      bounds.min.set(x - 0.5, 0, z - 0.5)
      bounds.max.set(x + 0.5, (heights[index] ?? 0) + 0.02, z + 0.5)
      if (!localRay.intersectBox(bounds, point)) continue
      const distance = point.distanceTo(localRay.origin)
      if (distance < nearest) {
        nearest = distance
        found = index
      }
    }
    return found
  }

  const framing = createFraming({
    span: 7.4,
    fade: 30,
    lightX: -6,
    lightY: 9,
    lightZ: 5,
    keyIntensity: 3.4,
    environment: 0.62,
    bounce: 0.3,
    backdrop: 'flat',
  })
  let spin = 0.78
  let stops = 0
  let hasPicked = false

  const pick = (index: number) => {
    const square = squareName(index)
    const current = store.get()
    hasPicked = true
    store.set({
      touring: false,
      mateSquare: square,
      mateExample: square === current.mateSquare ? current.mateExample + 1 : 0,
    })
  }

  return {
    groups: [group],
    enter() {
      stops = 0
    },
    update(pulse) {
      const { t, dt, progress, lean, portrait } = pulse
      const x = portrait ? 0 : -1.75
      group.position.set(x, 0, portrait ? -3.4 : 0)
      if (!pointer.dragging && !reducedMotion) spin += dt * 0.024
      group.rotation.y =
        -Math.PI / 2 + spin + pointer.slowX * 0.1 + (progress - 0.45) * 0.35 + lean * 0.16
      stage.eye.set(0, portrait ? 22 : 8.6, portrait ? 41 : 18.4 - progress * 0.8)
      stage.target.set(0, portrait ? 0.5 : 1.1, 0)
      stage.aim()
      group.updateMatrixWorld()

      const { touring, mateSide } = store.get()
      if (touring && !reducedMotion && pulse.settled && t > TOUR_START + stops * TOUR_STEP) {
        stops += 1
        const { squares } = story.mates[mateSide]
        const next = squares[stops % Math.min(TOUR_STOPS, squares.length)]
        if (next) store.set({ mateSquare: next.square, mateExample: 0 })
      }
      readChoice()

      const isPointing = pointerIsActive(context, pulse) && !pointer.dragging
      const hovered = isPointing ? columnUnderPointer() : -1
      if (hovered >= 0) context.showTip('square', hovered)
      pose(t, hovered >= 0 ? hovered : selected, lean, dt)

      const isOwnKing = mateSide === 'suffered'
      const jump = Math.abs(lean)
      hop(king, kingPlace, selected, t, reducedMotion ? 1 : follow(7, dt), jump * 0.8)
      king.rotation.z = lean * -0.2
      king.material = isOwnKing ? materials.white : materials.black
      for (const { piece, mesh } of killers) {
        const isKiller = example?.piece === piece && (t > 0.9 || reducedMotion)
        mesh.visible = isKiller
        if (!isKiller || !example) continue
        mesh.material = isOwnKing ? materials.black : materials.white
        const { to } = moveSquares(example.move)
        hop(mesh, killerPlace, to, t, reducedMotion ? 1 : follow(6.3, dt), jump * 0.6)
      }
      framing.x = x
      return framing
    },
    tap() {
      stage.aim()
      const index = columnUnderPointer()
      if (index >= 0) pick(index)
    },
    drag(angle) {
      spin += angle
    },
    key(direction) {
      pick((squareIndex(store.get().mateSquare) + direction + 64) % 64)
    },
    invitation: () => (hasPicked ? null : 'Choisis une case'),
    cursor: 'grab',
  }
}
