import { clamp, mix } from '@/domains/shared/story/easing'
import { seededRandom } from '../model/random'
import type { TurnaroundKind } from '../model/types'

/**
 * Cracks of the king in its own coordinates: angle across, height up, the oldest game at the
 * base and the newest at the cross. Each texel stores the dark crack (red), the bronze repair
 * (green) and the number of the game (blue, then alpha for the high byte).
 */

export const CRACK_MAP_WIDTH = 1024
export const CRACK_MAP_HEIGHT = 2048
/** Height of the king covered by the map. */
export const CRACK_MAP_SPAN = 4.7

const TURN = 6.283
const STEP = 0.0095
const FIRST_HEIGHT = 0.1
const HEIGHT_RANGE = 3.82
const TOP = 4.1
/** Below this many cracks, each one runs longer so the stone still looks broken. */
const CROWD = 60
const MAX_GROWTH = 2.6

/** Outline of the king: height, radius. */
const KING_PROFILE = [
  [0, 0.98],
  [0.2, 1.02],
  [0.36, 0.93],
  [0.56, 0.78],
  [0.64, 0.66],
  [0.92, 0.5],
  [1.16, 0.4],
  [1.5, 0.335],
  [2.25, 0.29],
  [2.62, 0.36],
  [2.71, 0.56],
  [2.8, 0.44],
  [2.98, 0.33],
  [3.2, 0.4],
  [3.68, 0.545],
  [3.82, 0.44],
  [3.98, 0.17],
  [4.17, 0.12],
  [5, 0.2],
] as const

export const kingRadius = (height: number) => {
  for (let index = 1; index < KING_PROFILE.length; index += 1) {
    const [top, topRadius] = KING_PROFILE[index] ?? [0, 0.2]
    const [bottom, bottomRadius] = KING_PROFILE[index - 1] ?? [0, 0.2]
    if (height <= top) return mix(bottomRadius, topRadius, (height - bottom) / (top - bottom))
  }
  return 0.2
}

const wrapColumn = (x: number) => ((x % CRACK_MAP_WIDTH) + CRACK_MAP_WIDTH) % CRACK_MAP_WIDTH

export const paintCracks = (kinds: readonly TurnaroundKind[]) => {
  const random = seededRandom(29)
  const pixels = new Uint8Array(CRACK_MAP_WIDTH * CRACK_MAP_HEIGHT * 4)
  const growth = clamp(Math.sqrt(CROWD / Math.max(1, kinds.length)), 1, MAX_GROWTH)

  const stamp = (u: number, height: number, thickness: number, game: number, channel: 0 | 1) => {
    const centerX = u * CRACK_MAP_WIDTH
    const centerY = (height / CRACK_MAP_SPAN) * CRACK_MAP_HEIGHT
    const radiusX = (thickness / (TURN * kingRadius(height))) * CRACK_MAP_WIDTH
    const radiusY = (thickness / CRACK_MAP_SPAN) * CRACK_MAP_HEIGHT
    const firstRow = Math.max(0, Math.floor(centerY - radiusY - 3))
    const lastRow = Math.min(CRACK_MAP_HEIGHT - 1, centerY + radiusY + 3)
    for (let y = firstRow; y <= lastRow; y += 1) {
      for (let x = Math.floor(centerX - radiusX - 3); x <= centerX + radiusX + 3; x += 1) {
        const distance = Math.hypot((x - centerX) / radiusX, (y - centerY) / radiusY)
        const offset = (y * CRACK_MAP_WIDTH + wrapColumn(x)) * 4
        const value = clamp((1.25 - distance) / 0.5) * 255
        if (value > (pixels[offset + channel] ?? 0)) pixels[offset + channel] = value
        if (distance < 1.15) {
          pixels[offset + 2] = (game + 1) & 255
          pixels[offset + 3] = (game + 1) >> 8
        }
      }
    }
  }

  kinds.forEach((kind, game) => {
    const isRepaired = kind === 'comeback'
    let u = (game * 0.618034) % 1
    let height = FIRST_HEIGHT + (HEIGHT_RANGE * (game + 0.5)) / kinds.length
    let angle = random() * TURN
    const length = (15 + random() * 22) * growth
    for (let step = 0; step < length; step += 1) {
      angle += (random() - 0.5) * (random() < 0.16 ? 2.4 : 0.8)
      const taper = 1 - step / length
      const thickness = isRepaired ? 0.014 * taper + 0.007 : 0.007 * taper + 0.003
      for (let stroke = 0; stroke < 4; stroke += 1) {
        u += (Math.cos(angle) * STEP) / (TURN * kingRadius(height))
        height = clamp(height + Math.sin(angle) * STEP, 0.02, TOP)
        stamp(u, height, thickness, game, isRepaired ? 1 : 0)
      }
    }
  })
  return pixels
}

const REACH = 0.12

/** Game of the crack nearest to a point of the king (local x, y, z), -1 when none is close. */
export const nearestCrack = (
  pixels: Uint8Array,
  { x, y, z }: { readonly x: number; readonly y: number; readonly z: number },
  accepts: (game: number) => boolean
) => {
  const turn = Math.atan2(-z, x) / (Math.PI * 2)
  const column = Math.round((turn - Math.floor(turn)) * CRACK_MAP_WIDTH)
  const row = Math.round((y / CRACK_MAP_SPAN) * CRACK_MAP_HEIGHT)
  const reachX = Math.ceil((REACH / (TURN * kingRadius(y))) * CRACK_MAP_WIDTH)
  const reachY = Math.ceil((REACH / CRACK_MAP_SPAN) * CRACK_MAP_HEIGHT)
  let best = Number.POSITIVE_INFINITY
  let found = -1
  for (let dy = -reachY; dy <= reachY; dy += 2) {
    if (row + dy < 0 || row + dy >= CRACK_MAP_HEIGHT) continue
    for (let dx = -reachX; dx <= reachX; dx += 2) {
      const distance = Math.hypot(dx / reachX, dy / reachY)
      if (distance >= best) continue
      const offset = ((row + dy) * CRACK_MAP_WIDTH + wrapColumn(column + dx)) * 4
      const game = (pixels[offset + 2] ?? 0) + (pixels[offset + 3] ?? 0) * 256 - 1
      if (game >= 0 && accepts(game)) {
        best = distance
        found = game
      }
    }
  }
  return found
}
