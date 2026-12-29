import type { ChessStoryDto } from '@finance-os/chess/story-contract'
import { InstancedMesh, type Mesh, type BufferGeometry, type Material, type Object3D } from 'three'
import type { StoryCalendar } from '../model/format'
import type { ChessStoryStore, TipKind } from '../story-state'
import type { BigText } from './big-type'
import type { PieceShape } from './geometry'
import type { Grooves } from './grooves'
import type { KingModel } from './king'
import type { Materials } from './materials'
import type { PointerState } from './pointer'
import type { Framing, Stage } from './stage'

/** One scene on stage: poses the marble from its clock, the scroll and the pointer. */

/** State of a scene for one frame. A single object is reused for every scene and frame. */
export interface Pulse {
  /** Seconds since the scene was entered. */
  t: number
  /** Scroll position inside the scene, 0 to 1. */
  progress: number
  /** Spring left by the last gestures. */
  lean: number
  velocity: number
  dt: number
  portrait: boolean
  aspect: number
  width: number
  height: number
  /** No page is turning: the pointer may act on the scene. */
  settled: boolean
}

export interface SceneView {
  readonly groups: readonly Object3D[]
  readonly enter?: () => void
  readonly update: (pulse: Pulse) => Framing
  readonly tap?: () => void
  /** The pointer moved freely over the scene. */
  readonly hover?: () => void
  /** Horizontal drag in radians of rotation. */
  readonly drag?: (angle: number) => void
  readonly key?: (direction: 1 | -1) => void
  readonly invitation?: () => string | null
  readonly cursor?: 'pointer' | 'grab'
}

export interface SceneContext {
  readonly story: ChessStoryDto
  readonly store: ChessStoryStore
  readonly calendar: StoryCalendar
  readonly stage: Stage
  readonly materials: Materials
  readonly pieces: Readonly<Record<PieceShape, BufferGeometry>>
  readonly king: KingModel
  readonly pointer: PointerState
  readonly grooves: Grooves
  readonly reducedMotion: boolean
  readonly hammer: Hammer
  readonly showTip: (kind: TipKind, index: number) => void
  readonly bigTexts: Partial<Record<'king' | 'fall' | 'dial' | 'column', BigText>>
}

/** Energy of the last blow: shakes the camera, then fades. */
export interface Hammer {
  punch: number
}

export const castAndReceive = <T extends Mesh>(mesh: T): T => {
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

export const createInstances = (geometry: BufferGeometry, material: Material, count: number) => {
  const mesh = castAndReceive(new InstancedMesh(geometry, material, count))
  mesh.frustumCulled = false
  return mesh
}

export const pointerIsActive = (context: SceneContext, pulse: Pulse) =>
  pulse.settled && context.pointer.free
