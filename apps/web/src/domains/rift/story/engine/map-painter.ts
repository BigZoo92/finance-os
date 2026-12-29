import type { RiftStoryDto, RiftStoryEventKind } from '@finance-os/rift/story-contract'
import type { Champion } from '../kit'
import { MAP_UNITS, toPicture } from '../map-projection'
import { EVENT_COLORS } from '../palette'
import { create2d } from './poster-type'

/** Draws the fights on the map, or the official reach of each spell when there is none. */

/** Radius of the circle that counts, in game units. */
export const COUNT_RADIUS = 1350
/** Picture size the marks were designed for. */
const DESIGN_SIZE = 520
/** A fight stays bright for about a minute after it happened. */
const GLOW_SECONDS = 60
const GLOW_CUTOFF = 0.02
const REST_ALPHA = 0.34

export interface MapFilters {
  readonly minute: number
  /** The clock reached the end: every mark rests. */
  readonly isComplete: boolean
  readonly kinds: readonly RiftStoryEventKind[]
  readonly champion: number | null
}

export interface MapCenter {
  readonly x: number
  readonly y: number
}

export type EventCounts = Record<RiftStoryEventKind, number>

const traceMark = (
  context: CanvasRenderingContext2D,
  kind: RiftStoryEventKind,
  x: number,
  y: number,
  size: number
) => {
  context.beginPath()
  if (kind === 'death') {
    context.lineWidth = size * 1.5
    context.moveTo(x - size * 3, y - size * 3)
    context.lineTo(x + size * 3, y + size * 3)
    context.moveTo(x + size * 3, y - size * 3)
    context.lineTo(x - size * 3, y + size * 3)
    context.stroke()
    return
  }
  if (kind === 'kill') {
    context.moveTo(x, y - size * 3.6)
    context.lineTo(x + size * 3, y)
    context.lineTo(x, y + size * 3.6)
    context.lineTo(x - size * 3, y)
  } else {
    context.arc(x, y, size * 1.7, 0, Math.PI * 2)
  }
  context.fill()
}

const setMarkColor = (context: CanvasRenderingContext2D, kind: RiftStoryEventKind) => {
  context.fillStyle = EVENT_COLORS[kind]
  context.strokeStyle = EVENT_COLORS[kind]
}

/** Resting marks are the great majority: they are stamped, not traced. */
const createStamps = (unit: number) => {
  const size = Math.ceil(unit * 9)
  const stamp = (kind: RiftStoryEventKind) => {
    const { canvas, context } = create2d(size, size)
    setMarkColor(context, kind)
    traceMark(context, kind, size / 2, size / 2, unit)
    return canvas
  }
  return { size, kill: stamp('kill'), death: stamp('death'), assist: stamp('assist') }
}

export const createEventPainter = (events: RiftStoryDto['map']['events']) => {
  let stamps: ReturnType<typeof createStamps> | null = null
  let stampedFor = 0

  return (
    context: CanvasRenderingContext2D,
    { minute, isComplete, kinds, champion }: MapFilters,
    center: MapCenter | null
  ): EventCounts => {
    const size = context.canvas.width
    const unit = size / DESIGN_SIZE
    if (!stamps || stampedFor !== size) {
      stamps = createStamps(unit)
      stampedFor = size
    }
    const { size: stampSize } = stamps
    const counts: EventCounts = { kill: 0, death: 0, assist: 0 }
    const now = minute * 60
    context.clearRect(0, 0, size, size)
    context.globalCompositeOperation = 'lighter'
    for (let index = 0; index < events.kind.length; index += 1) {
      const kind = events.kind[index]
      const age = now - (events.second[index] ?? 0)
      if (!kind || age < 0 || !kinds.includes(kind)) continue
      if (champion !== null && events.championId[index] !== champion) continue
      const eventX = events.x[index] ?? 0
      const eventY = events.y[index] ?? 0
      const isNear =
        center !== null && Math.hypot(eventX - center.x, eventY - center.y) < COUNT_RADIUS
      if (isNear) counts[kind] += 1
      const glow = isComplete ? 0 : Math.exp(-age / GLOW_SECONDS)
      const x = (eventX / MAP_UNITS) * size
      const y = size - (eventY / MAP_UNITS) * size
      if (!isNear && glow < GLOW_CUTOFF) {
        context.globalAlpha = REST_ALPHA
        context.drawImage(stamps[kind], x - stampSize / 2, y - stampSize / 2)
        continue
      }
      context.globalAlpha = isNear ? 1 : REST_ALPHA + (1 - REST_ALPHA) * glow
      setMarkColor(context, kind)
      traceMark(context, kind, x, y, unit * (1 + glow * 2.4 + (isNear ? 0.7 : 0)))
    }
    context.globalAlpha = 1
    context.globalCompositeOperation = 'source-over'
    return counts
  }
}

/** Dashed circle around the pointer. `time` turns the dashes. */
export const paintCountCircle = (
  context: CanvasRenderingContext2D,
  center: MapCenter,
  time: number
) => {
  const size = context.canvas.width
  const { x, y } = toPicture(center, size)
  context.strokeStyle = '#fff'
  context.lineWidth = size / 360
  context.setLineDash([size / 60, size / 90])
  context.lineDashOffset = -time * 20
  context.beginPath()
  context.arc(x, y, (COUNT_RADIUS / MAP_UNITS) * size, 0, Math.PI * 2)
  context.stroke()
  context.setLineDash([])
}

export const paintReach = (
  context: CanvasRenderingContext2D,
  { spells, tone }: Champion,
  center: MapCenter,
  { time, lean }: { readonly time: number; readonly lean: number }
) => {
  const size = context.canvas.width
  const { x, y } = toPicture(center, size)
  context.clearRect(0, 0, size, size)
  const reaches = spells
    .flatMap(({ reach }, slot) => (reach === null ? [] : [{ reach, slot }]))
    .sort((left, right) => right.reach - left.reach)
  reaches.forEach(({ reach, slot }, order) => {
    const breath = 1 + Math.sin(time * 2 + slot) * 0.012
    const radius = (reach / MAP_UNITS) * size * breath * (1 + Math.abs(lean) * 0.25)
    context.fillStyle = tone.accent
    context.strokeStyle = tone.accent
    context.lineWidth = size / 420
    context.setLineDash([size / 80, (size / 160) * (order + 1)])
    context.lineDashOffset = (slot % 2 === 1 ? 1 : -1) * time * 20
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    context.globalAlpha = 0.14
    context.fill()
    context.globalAlpha = 1
    context.stroke()
  })
  context.setLineDash([])
  context.fillStyle = '#fff'
  context.strokeStyle = '#fff'
  context.beginPath()
  context.arc(x, y, size / 110, 0, Math.PI * 2)
  context.fill()
  const fountain = toPicture({ x: 540, y: 540 }, size)
  context.globalAlpha = 0.6
  context.lineWidth = size / 500
  context.setLineDash([size / 90, size / 90])
  context.beginPath()
  context.moveTo(fountain.x, fountain.y)
  context.lineTo(x, y)
  context.stroke()
  context.setLineDash([])
  context.globalAlpha = 1
}
