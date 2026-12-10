/**
 * Pure 2D layouts for CHESS LAB charts: the Advantage Flow Sankey (C-19), the
 * Ghost Board flow field (C-10, C-19) and the poster export (C-16).
 */

/** Player states, top (winning) to bottom (losing). */
export const FLOW_STATES = ['Gagnant', 'Mieux', 'Égal', 'Moins bien', 'Perdant'] as const
export const FLOW_COLUMNS = ['Coup 10', 'Coup 20', 'Coup 30', 'Fin'] as const

export type FlowLink = { source: string; target: string; value: number }

export type SankeyNode = {
  id: string
  column: number
  state: string
  value: number
  x: number
  y: number
  height: number
}
export type SankeyLink = FlowLink & {
  width: number
  path: string
  sourceState: string
  targetState: string
  sourceColumn: number
}

const parse = (id: string) => {
  const [column, state] = id.split(':')
  return { column: Number(column), state: state ?? '' }
}

/**
 * Sankey layout of `advantageFlow` links ("column:state" ids). Node height is
 * proportional to the games through it (max of in and out flow); states keep a
 * fixed vertical order so columns compare at a glance; links stack in that order.
 */
export const sankeyLayout = (
  links: readonly FlowLink[],
  options: { width?: number; height?: number; nodeWidth?: number; gap?: number } = {}
) => {
  const width = options.width ?? 640
  const height = options.height ?? 300
  const nodeWidth = options.nodeWidth ?? 10
  const gap = options.gap ?? 10
  const columns = FLOW_COLUMNS.length
  const inflow = new Map<string, number>()
  const outflow = new Map<string, number>()
  for (const link of links) {
    outflow.set(link.source, (outflow.get(link.source) ?? 0) + link.value)
    inflow.set(link.target, (inflow.get(link.target) ?? 0) + link.value)
  }
  const ids = [...new Set([...inflow.keys(), ...outflow.keys()])]
  const value = (id: string) => Math.max(inflow.get(id) ?? 0, outflow.get(id) ?? 0)
  const columnTotals = Array.from({ length: columns }, (_, c) =>
    ids.filter(id => parse(id).column === c).reduce((s, id) => s + value(id), 0)
  )
  const maxTotal = Math.max(1, ...columnTotals)
  const scale = (height - gap * (FLOW_STATES.length - 1)) / maxTotal
  const order = (state: string) => FLOW_STATES.indexOf(state as (typeof FLOW_STATES)[number])
  const nodes: SankeyNode[] = []
  for (let c = 0; c < columns; c += 1) {
    let y = 0
    const inColumn = ids
      .filter(id => parse(id).column === c)
      .sort((a, b) => order(parse(a).state) - order(parse(b).state))
    for (const id of inColumn) {
      const h = value(id) * scale
      nodes.push({
        id,
        column: c,
        state: parse(id).state,
        value: value(id),
        x: (c / (columns - 1)) * (width - nodeWidth),
        y,
        height: h,
      })
      y += h + gap
    }
  }
  const byId = new Map(nodes.map(n => [n.id, n]))
  const outOffset = new Map<string, number>()
  const inOffset = new Map<string, number>()
  const sorted = [...links].sort(
    (a, b) =>
      parse(a.source).column - parse(b.source).column ||
      order(parse(a.source).state) - order(parse(b.source).state) ||
      order(parse(a.target).state) - order(parse(b.target).state)
  )
  const placed: SankeyLink[] = sorted.flatMap(link => {
    const s = byId.get(link.source)
    const t = byId.get(link.target)
    if (!s || !t) return []
    const w = link.value * scale
    const y0 = s.y + (outOffset.get(s.id) ?? 0) + w / 2
    const y1 = t.y + (inOffset.get(t.id) ?? 0) + w / 2
    outOffset.set(s.id, (outOffset.get(s.id) ?? 0) + w)
    inOffset.set(t.id, (inOffset.get(t.id) ?? 0) + w)
    const x0 = s.x + nodeWidth
    const x1 = t.x
    const mid = (x0 + x1) / 2
    return [
      {
        ...link,
        width: w,
        sourceState: s.state,
        targetState: t.state,
        sourceColumn: s.column,
        path: `M${x0.toFixed(1)} ${y0.toFixed(1)} C${mid.toFixed(1)} ${y0.toFixed(1)} ${mid.toFixed(1)} ${y1.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`,
      },
    ]
  })
  return { nodes, links: placed, width, height, nodeWidth }
}

export type FlowCell = { dx: number; dy: number; n: number } | null
export type FlowArrow = {
  square: string
  x1: number
  y1: number
  x2: number
  y2: number
  n: number
  weight: number
}

/**
 * Flow field arrows on a 320 px board (index 0 = a1, rank 1 at the bottom): one
 * arrow per square with at least `minN` departures, pointing along the mean
 * displacement, length capped at 1.4 squares, weight = sqrt(n / max n).
 */
export const flowArrows = (
  flow: readonly FlowCell[],
  options: { size?: number; minN?: number } = {}
): FlowArrow[] => {
  const size = options.size ?? 320
  const cell = size / 8
  const minN = options.minN ?? 3
  const maxN = Math.max(1, ...flow.map(c => c?.n ?? 0))
  return flow.flatMap((cellFlow, index) => {
    if (!cellFlow || cellFlow.n < minN) return []
    const length = Math.hypot(cellFlow.dx, cellFlow.dy)
    if (length < 0.05) return []
    const k = Math.min(1.4, length) / length
    const file = index % 8
    const rank = Math.floor(index / 8)
    const x1 = file * cell + cell / 2
    const y1 = (7 - rank) * cell + cell / 2
    return [
      {
        square: `${'abcdefgh'[file]}${rank + 1}`,
        x1,
        y1,
        x2: x1 + cellFlow.dx * k * cell,
        y2: y1 - cellFlow.dy * k * cell,
        n: cellFlow.n,
        weight: Math.sqrt(cellFlow.n / maxN),
      },
    ]
  })
}

/** Poster export: fixed 2x raster of the 600 x 800 SVG, deterministic file name. */
export const POSTER_EXPORT = { width: 1200, height: 1600 } as const
export const posterFileName = (gameId: string) =>
  `chess-lab-${gameId.replace(/[^A-Za-z0-9_-]/g, '_')}.png`
