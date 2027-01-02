import {
  Data3DTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  RedFormat,
  RepeatWrapping,
} from 'three'
import { mix } from '@/domains/shared/story/easing'
import { seededRandom } from '../model/random'

/** One tileable volume of noise replaces five octaves computed per pixel in the marble. */

const SIZE = 64
const OCTAVES = [
  { cells: 8, weight: 0.55 },
  { cells: 16, weight: 0.28 },
  { cells: 32, weight: 0.17 },
] as const

const interpolationTable = (cells: number) => {
  const low = new Uint8Array(SIZE)
  const high = new Uint8Array(SIZE)
  const weight = new Float32Array(SIZE)
  for (let index = 0; index < SIZE; index += 1) {
    const position = (index * cells) / SIZE
    const cell = Math.floor(position)
    const t = position - cell
    low[index] = cell % cells
    high[index] = (cell + 1) % cells
    weight[index] = t * t * (3 - 2 * t)
  }
  return { low, high, weight }
}

const addOctave = (
  volume: Float32Array,
  cells: number,
  amplitude: number,
  random: () => number
) => {
  const lattice = Float32Array.from({ length: cells ** 3 }, random)
  const { low, high, weight } = interpolationTable(cells)
  const at = (x: number, y: number, z: number) => lattice[(z * cells + y) * cells + x] ?? 0
  let index = 0
  for (let z = 0; z < SIZE; z += 1) {
    const z0 = low[z] ?? 0
    const z1 = high[z] ?? 0
    const wz = weight[z] ?? 0
    for (let y = 0; y < SIZE; y += 1) {
      const y0 = low[y] ?? 0
      const y1 = high[y] ?? 0
      const wy = weight[y] ?? 0
      for (let x = 0; x < SIZE; x += 1) {
        const x0 = low[x] ?? 0
        const x1 = high[x] ?? 0
        const wx = weight[x] ?? 0
        const near = mix(
          mix(at(x0, y0, z0), at(x1, y0, z0), wx),
          mix(at(x0, y1, z0), at(x1, y1, z0), wx),
          wy
        )
        const far = mix(
          mix(at(x0, y0, z1), at(x1, y0, z1), wx),
          mix(at(x0, y1, z1), at(x1, y1, z1), wx),
          wy
        )
        volume[index] = (volume[index] ?? 0) + amplitude * mix(near, far, wz)
        index += 1
      }
    }
  }
}

export const createNoiseTexture = () => {
  const random = seededRandom(7)
  const volume = new Float32Array(SIZE ** 3)
  for (const { cells, weight } of OCTAVES) addOctave(volume, cells, weight, random)
  const texture = new Data3DTexture(
    Uint16Array.from(volume, DataUtils.toHalfFloat),
    SIZE,
    SIZE,
    SIZE
  )
  texture.format = RedFormat
  texture.type = HalfFloatType
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.wrapS = RepeatWrapping
  texture.wrapT = RepeatWrapping
  texture.wrapR = RepeatWrapping
  texture.unpackAlignment = 2
  texture.needsUpdate = true
  return texture
}
