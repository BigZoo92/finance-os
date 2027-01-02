import { BufferAttribute, BufferGeometry } from 'three'

/**
 * Pieces sculpted in Blender, quantized in `assets/pieces.bin`: positions Int16 / 6000, normals
 * Int8 / 127 whose fourth value is the edge factor (`aEdge`), indices on 16 or 32 bits.
 */

const POSITION_SCALE = 6000
const NORMAL_SCALE = 127
const MAX_SHORT_INDEX = 65_536

export interface MeshLayout {
  readonly vertices: number
  readonly triangles: number
  /** Byte offsets in the binary. */
  readonly positions: number
  readonly normals: number
  readonly indices: number
}
export interface ShardLayout extends MeshLayout {
  readonly center: readonly number[]
}
export const PIECES = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'] as const
export type PieceShape = (typeof PIECES)[number]
export interface PieceManifest {
  readonly pieces: Readonly<Record<PieceShape, MeshLayout>>
  readonly shards: readonly ShardLayout[]
}

export const decodeMesh = (buffer: ArrayBuffer, layout: MeshLayout) => {
  const { vertices, triangles } = layout
  const packedPositions = new Int16Array(buffer, layout.positions, vertices * 3)
  const packedNormals = new Int8Array(buffer, layout.normals, vertices * 4)
  const positions = Float32Array.from(packedPositions, value => value / POSITION_SCALE)
  const normals = new Float32Array(vertices * 3)
  const edges = new Float32Array(vertices)
  packedNormals.forEach((value, index) => {
    const vertex = index >> 2
    const axis = index & 3
    if (axis === 3) edges[vertex] = value / NORMAL_SCALE
    else normals[vertex * 3 + axis] = value / NORMAL_SCALE
  })
  const Indices = vertices < MAX_SHORT_INDEX ? Uint16Array : Uint32Array
  return { positions, normals, edges, indices: new Indices(buffer, layout.indices, triangles * 3) }
}

export const createPieceGeometry = (buffer: ArrayBuffer, layout: MeshLayout) => {
  const { positions, normals, edges, indices } = decodeMesh(buffer, layout)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  geometry.setAttribute('aEdge', new BufferAttribute(edges, 1))
  geometry.setIndex(new BufferAttribute(indices, 1))
  return geometry
}

/** Gives a plain geometry the edge attribute the marble shader reads. */
export const withoutEdges = <T extends BufferGeometry>(geometry: T): T => {
  const count = geometry.getAttribute('position').count
  geometry.setAttribute('aEdge', new BufferAttribute(new Float32Array(count).fill(1), 1))
  return geometry
}
