/**
 * Pure view models for RIFT//OS screens (tested without rendering).
 */
import type { PositionSample } from '@finance-os/rift/analytics'
import { RIFT_MAP } from '@finance-os/rift/static'
import type { RiftGame } from './api'

/** Map a Summoner's Rift coordinate to a 0..size SVG coordinate (y up in game, down in SVG). */
export const toMapPoint = (x: number, y: number, size: number) => ({
  x: ((x - RIFT_MAP.minX) / (RIFT_MAP.maxX - RIFT_MAP.minX)) * size,
  y: size - ((y - RIFT_MAP.minY) / (RIFT_MAP.maxY - RIFT_MAP.minY)) * size,
})

/** Linear scale helper for SVG charts. */
export const scaleLinear = (domain: [number, number], range: [number, number]) => {
  const [d0, d1] = domain
  const [r0, r1] = range
  const span = d1 - d0 || 1
  return (value: number) => r0 + ((value - d0) / span) * (r1 - r0)
}

export const extent = (values: readonly number[], pad = 0): [number, number] => {
  const finite = values.filter(Number.isFinite)
  if (finite.length === 0) return [0, 1]
  const min = Math.min(...finite)
  const max = Math.max(...finite)
  return min === max ? [min - 1 - pad, max + 1 + pad] : [min - pad, max + pad]
}

/** Polyline points for a series (null values break nothing: they are skipped). */
export const linePath = (
  values: readonly (number | null)[],
  width: number,
  height: number,
  domain?: [number, number],
  /** Vertical breathing room so a 2px stroke and an end dot are never clipped. */
  inset = 0
) => {
  const finite = values.filter((value): value is number => value !== null && Number.isFinite(value))
  const [min, max] = domain ?? extent(finite)
  const x = scaleLinear([0, Math.max(1, values.length - 1)], [0, width])
  const y = scaleLinear([min, max], [height - inset, inset])
  let path = ''
  values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) return
    path += `${path ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`
  })
  return path
}

/** Replay frame model: positions at t with observed/interpolated flags and events up to t. */
export const replayFrame = (
  game: RiftGame,
  positions: PositionSample[],
  timeMs: number,
  size: number
) => {
  const replay = game.replay
  if (!replay) return null
  return {
    markers: replay.participants.map((participant, index) => {
      const sample = positions[index]
      const point = sample ? toMapPoint(sample.x, sample.y, size) : { x: 0, y: 0 }
      return {
        participantId: participant.participantId,
        teamId: participant.teamId,
        championName: participant.championName,
        isFocus: participant.isFocus,
        observed: sample?.observed ?? false,
        ...point,
      }
    }),
    recentEvents: replay.events.filter(
      event => event.timestampMs <= timeMs && event.timestampMs > timeMs - 60_000
    ),
    pastEvents: replay.events.filter(event => event.timestampMs <= timeMs),
  }
}
