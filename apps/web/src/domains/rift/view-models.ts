/**
 * Pure view models for RIFT//OS screens (tested without rendering).
 */
import type { CoachQuestionId, PositionSample } from '@finance-os/rift/analytics'
import { RIFT_MAP } from '@finance-os/rift/static'
import type { RiftGame, RiftLab, RiftOverview } from './api'

export const RIFT_SECTIONS = [
  { id: 'univers', label: 'Univers', to: '/rift' },
  { id: 'identite', label: 'Identité', to: '/rift/identite' },
  { id: 'champions', label: 'Champions', to: '/rift/champions' },
  { id: 'parties', label: 'Parties', to: '/rift/parties' },
  { id: 'multivers', label: 'Twin et multivers', to: '/rift/multivers' },
  { id: 'meta', label: 'Méta', to: '/rift/meta' },
  { id: 'decouvertes', label: 'Découvertes', to: '/rift/decouvertes' },
  { id: 'progression', label: 'Progression', to: '/rift/progression' },
  { id: 'duo', label: 'Duo', to: '/rift/duo' },
  { id: 'musee', label: 'Musée', to: '/rift/musee' },
  { id: 'lab', label: 'Lab', to: '/rift/lab' },
  { id: 'infini', label: 'Infinite Rift', to: '/rift/infini' },
] as const

export type RiftSectionId = (typeof RIFT_SECTIONS)[number]['id']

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

/** Cockpit headline model: what the daily mode shows first. */
export const buildCockpit = (overview: RiftOverview) => {
  const form = overview.form
  const recentWins = form.filter(item => item.win).length
  const strongest =
    [...overview.dna]
      .filter(item => item.score !== null)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0] ?? null
  const weakest =
    [...overview.dna]
      .filter(item => item.score !== null)
      .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0] ?? null
  return {
    title: overview.profile.displayName,
    rank: overview.profile.rank,
    recentRecord: { wins: recentWins, games: form.length },
    strongest,
    weakest,
    nextQuest:
      overview.quests.find(quest => quest.progress.status === 'active') ??
      overview.quests[0] ??
      null,
    topInsight: overview.insights[0] ?? null,
  }
}

/** The continuity loop (annex §23): every discovery links to matches, replay, comparison, coach and quest. */
export const continuityLinks = (input: {
  matchIds: readonly string[]
  replayMatchId?: string | null
  coachQuestion?: CoachQuestionId | null
  questMetric?: string | null
}) => ({
  matches: input.matchIds.slice(0, 5),
  replay: input.replayMatchId ?? input.matchIds[input.matchIds.length - 1] ?? null,
  comparison: input.replayMatchId ?? input.matchIds[0] ?? null,
  coach: input.coachQuestion ?? ('improvement-axes' as const),
  quest: input.questMetric ?? null,
})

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

/** Dimension scores to sculpture radii (0..1), missing scores collapse to a neutral 0.35. */
export const sculptureRadii = (dna: readonly { id: string; score: number | null }[]) =>
  dna.map(dimension => ({
    id: dimension.id,
    radius: dimension.score === null ? 0.35 : 0.25 + (dimension.score / 100) * 0.75,
  }))

/** Normalize nebula points to -1..1 cubes for the 3D scene and its 2D alternative. */
const quantile = (sorted: readonly number[], q: number) => {
  if (sorted.length === 0) return 0
  const position = (sorted.length - 1) * q
  const low = Math.floor(position)
  const high = Math.ceil(position)
  return (sorted[low] ?? 0) + ((sorted[high] ?? 0) - (sorted[low] ?? 0)) * (position - low)
}

/**
 * Robust axis: the player's median game sits at 0 and the 5th to 95th percentile spans -1..1,
 * so the cloud is centred and one outlier cannot squash it. Outliers are clamped to the cube.
 */
const robustAxis = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const median = quantile(sorted, 0.5)
  const spread = Math.max(quantile(sorted, 0.95) - median, median - quantile(sorted, 0.05)) || 1
  return (value: number) => Math.max(-1, Math.min(1, (value - median) / spread))
}

/** Data Nebula: each game in (gold diff at 15, CS per minute, kill participation), centred on the median game. */
export const nebulaCloud = (nebula: RiftLab['nebula']) => {
  const usable = nebula.filter(point => point.goldDiff15 !== null)
  const nx = robustAxis(usable.map(point => point.goldDiff15 ?? 0))
  const ny = robustAxis(usable.map(point => point.csPerMin))
  const nz = robustAxis(usable.map(point => point.killParticipation))
  return usable.map(point => ({
    matchId: point.matchId,
    win: point.win,
    x: nx(point.goldDiff15 ?? 0),
    y: ny(point.csPerMin),
    z: nz(point.killParticipation),
    raw: point,
  }))
}

/** Rolling win rate over a window (Performance Ocean surface). */
export const rollingWinRate = (results: readonly boolean[], window = 20) =>
  results.map((_, index) => {
    const slice = results.slice(Math.max(0, index - window + 1), index + 1)
    return slice.length < Math.min(window, 10) ? null : slice.filter(Boolean).length / slice.length
  })
