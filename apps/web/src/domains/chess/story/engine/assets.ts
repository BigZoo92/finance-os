import { type BufferGeometry, LinearFilter, Texture } from 'three'
import queenUrl from '../assets/black-queen.webp?url'
import binaryUrl from '../assets/pieces.bin?url'
import manifest from '../assets/pieces.json'
import slabUrl from '../assets/slab.webp?url'
import { createPieceGeometry, PIECES, type PieceManifest, type PieceShape } from './geometry'
import type { ShardGeometry } from './king'

/** Everything the engine downloads: sculpted geometry, the slab, the queen's cut-out, the type. */

const { pieces: pieceLayouts, shards: shardLayouts }: PieceManifest = manifest

/**
 * The dev server of Nitro answers a `.bin` it does not know with the 404 page. An `import` query
 * makes it hand the request to Vite, which serves the file. The build needs none of this.
 */
const BINARY_URL = import.meta.env.DEV ? `${binaryUrl}?import=raw` : binaryUrl

const loadBinary = async () => {
  const response = await fetch(BINARY_URL)
  if (!response.ok) throw new Error(`Pieces unavailable (${response.status})`)
  return response.arrayBuffer()
}

/** Plain texture: the page shaders work on the printed colours, not in linear light. */
const loadTexture = async (url: string) => {
  const image = new Image()
  image.src = url
  await image.decode()
  const texture = new Texture(image)
  texture.generateMipmaps = false
  texture.minFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

const loadType = () =>
  Promise.all([
    document.fonts.load('560 100px "Imbue Variable"', 'RO0123456789h'),
    document.fonts.load('400 100px "Imbue Variable"', 'AÉ'),
  ])

export const loadAssets = async () => {
  const [binary, slab, queen] = await Promise.all([
    loadBinary(),
    loadTexture(slabUrl),
    loadTexture(queenUrl),
    loadType(),
  ])
  const pieces = Object.fromEntries(
    PIECES.map(piece => [piece, createPieceGeometry(binary, pieceLayouts[piece])])
  ) as Record<PieceShape, BufferGeometry>
  const shards: readonly ShardGeometry[] = shardLayouts.map(layout => ({
    geometry: createPieceGeometry(binary, layout),
    center: layout.center,
  }))
  return {
    pieces,
    shards,
    slab,
    queen,
    dispose() {
      for (const geometry of Object.values(pieces)) geometry.dispose()
      for (const { geometry } of shards) geometry.dispose()
      slab.dispose()
      queen.dispose()
    },
  }
}
export type Assets = Awaited<ReturnType<typeof loadAssets>>
