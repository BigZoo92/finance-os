/**
 * Pure mappings from CHESS LAB DTOs to scene geometry and 2D layouts. No three.js
 * import here: these functions are shared by the 3D scenes and their 2D views,
 * and tested without a GPU.
 */
import { performanceColor, qualityColor } from '../palette'
import { boardFromFen } from '../view-model'

const TAU = Math.PI * 2

/* ------------------------------------------------------------------ C-07 DNA */

export const DNA_ORDER = [
  'precision',
  'tactics',
  'endurance',
  'clock',
  'conversion',
  'resilience',
  'initiative',
  'openings',
  'endgames',
] as const

export type DnaInput = { id: string; label: string; value: number | null; n: number }

export type DnaFacet = {
  id: string
  label: string
  value: number | null
  n: number
  /** Sector start angle (radians from +Z, counter-clockwise seen from above) and width. */
  start: number
  length: number
  /** Outer radius: 0.45 + value / 100 x 2.1; null when the dimension is not measured. */
  radius: number | null
  /** Height: evidence, log-scaled sample size relative to the best sampled facet. */
  height: number
  ghostValue: number | null
  ghostRadius: number | null
  /** Value minus the comparison window value (null when either is missing). */
  delta: number | null
}

export const DNA_CORE = 0.45
export const DNA_REACH = 2.1
export const dnaRadius = (value: number | null) =>
  value === null ? null : DNA_CORE + (Math.max(0, Math.min(100, value)) / 100) * DNA_REACH

/**
 * Sculpture mapping (shown in the legend): angle = dimension (fixed order, precision
 * first), radius = value, height = evidence (n), wireframe = comparison window,
 * brass ring = 50. A missing dimension is an open notch, never a zero.
 */
export const dnaFacets = (
  dimensions: readonly DnaInput[],
  ghost: readonly DnaInput[] | null
): DnaFacet[] => {
  const ordered = DNA_ORDER.flatMap(id => dimensions.filter(d => d.id === id))
  const rest = dimensions.filter(d => !(DNA_ORDER as readonly string[]).includes(d.id))
  const all = [...ordered, ...rest]
  const step = TAU / Math.max(1, all.length)
  const gap = step * 0.08
  const maxLog = Math.max(1, ...all.map(d => Math.log1p(d.n)))
  return all.map((d, index) => {
    const g = ghost?.find(item => item.id === d.id) ?? null
    const ghostValue = g?.value ?? null
    return {
      id: d.id,
      label: d.label,
      value: d.value,
      n: d.n,
      start: index * step + gap / 2,
      length: step - gap,
      radius: dnaRadius(d.value),
      height: 0.2 + 1.4 * (Math.log1p(d.n) / maxLog),
      ghostValue,
      ghostRadius: dnaRadius(ghostValue),
      delta: d.value === null || ghostValue === null ? null : d.value - ghostValue,
    }
  })
}

/** Month id `YYYY-MM` to a short French label. */
export const monthLabel = (id: string) => {
  const [year, month] = id.split('-').map(Number)
  if (!year || !month) return id
  return new Intl.DateTimeFormat('fr-FR', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)))
}

/* --------------------------------------------------------- C-09 Opening galaxy */

export type GalaxyNodeInput = {
  key: string
  depth: number
  games: number
  playerScore: number | null
  isTransposition: boolean
  family: string | null
  opening: string | null
  line: string
  gameIds: readonly string[]
}
export type GalaxyEdgeInput = {
  from: string
  to: string
  san: string
  byPlayer: boolean
  games: number
}

export type GalaxyNode = GalaxyNodeInput & {
  position: [number, number, number]
  size: number
  color: string
}
export type GalaxyEdge = {
  from: [number, number, number]
  to: [number, number, number]
  transposition: boolean
  games: number
}
export type GalaxyCluster = { family: string; games: number; position: [number, number, number] }

/** Deterministic 32-bit FNV-1a hash in [0, 1). */
export const hash01 = (text: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) / 4294967296
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5))
export const GALAXY_STEP = 0.62

/**
 * Galaxy mapping: the start position at the centre; each opening family is an arm
 * (golden-angle directions, most played first); a node sits on its family arm at
 * distance depth x GALAXY_STEP, spread by a hash of its key; size = sqrt(games);
 * colour = player score (slate below 50 %, brass above). Edges are the moves, and
 * an edge into a transposition (a position with several parents) is brass.
 */
export const galaxyLayout = (
  nodes: readonly GalaxyNodeInput[],
  edges: readonly GalaxyEdgeInput[]
) => {
  const totals = new Map<string, number>()
  for (const node of nodes)
    if (node.depth > 0 && node.family)
      totals.set(node.family, Math.max(totals.get(node.family) ?? 0, node.games))
  const families = [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const direction = new Map(
    families.map(([family], index) => {
      const angle = index * GOLDEN
      const tilt = (index % 3) - 1
      return [family, [Math.cos(angle), tilt * 0.18, Math.sin(angle)] as const]
    })
  )
  const placed: GalaxyNode[] = nodes.map(node => {
    const dir = (node.family ? direction.get(node.family) : undefined) ?? [0, 0, 0]
    const r = node.depth * GALAXY_STEP
    const spread = 0.12 + node.depth * 0.06
    const a = hash01(node.key) * TAU
    const b = hash01(`${node.key}#y`) - 0.5
    const position: [number, number, number] =
      node.depth === 0
        ? [0, 0, 0]
        : [
            dir[0] * r + Math.cos(a) * spread,
            dir[1] * r + b * spread * 1.4,
            dir[2] * r + Math.sin(a) * spread,
          ]
    return {
      ...node,
      position,
      size: 0.03 + 0.018 * Math.sqrt(node.games),
      color: performanceColor(node.playerScore),
    }
  })
  const byKey = new Map(placed.map(node => [node.key, node]))
  const lines: GalaxyEdge[] = edges.flatMap(edge => {
    const from = byKey.get(edge.from)
    const to = byKey.get(edge.to)
    return from && to
      ? [
          {
            from: from.position,
            to: to.position,
            transposition: to.isTransposition,
            games: edge.games,
          },
        ]
      : []
  })
  const clusters: GalaxyCluster[] = families.map(([family, games]) => {
    const members = placed.filter(n => n.family === family && n.depth > 0 && n.depth <= 6)
    const count = Math.max(1, members.length)
    const axis = (i: 0 | 1 | 2) => members.reduce((acc, n) => acc + n.position[i], 0) / count
    return { family, games, position: [axis(0), axis(1) + 0.35, axis(2)] }
  })
  return { nodes: placed, edges: lines, clusters }
}

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()

/** Search positions by opening name, family or move sequence (accent and case insensitive). */
export const searchGalaxy = <T extends GalaxyNodeInput>(
  nodes: readonly T[],
  query: string,
  limit = 8
): T[] => {
  const q = fold(query)
  if (q.length < 2) return []
  return nodes
    .filter(node => node.depth > 0)
    .filter(node =>
      [node.opening ?? '', node.family ?? '', node.line].some(field => fold(field).includes(q))
    )
    .sort((a, b) => b.games - a.games || a.depth - b.depth || a.key.localeCompare(b.key))
    .slice(0, limit)
}

/* ------------------------------------------------------- C-11 Tilt Landscape */

export type LandscapeInput = {
  sessions: readonly { id: string; index: number; date: string | null; games: number }[]
  points: readonly {
    gameId: string
    sessionId: string
    sessionIndex: number
    indexInSession: number
    date: string | null
    outcome: string
    accuracy: number | null
    performance: number | null
    drop: number | null
  }[]
  faultDrop: number
}

export const LANDSCAPE_CELL = 0.5
export const LANDSCAPE_RELIEF = 1.6

export type LandscapeColumn = {
  gameId: string
  sessionIndex: number
  indexInSession: number
  x: number
  z: number
  /** Signed elevation from sea level (expected performance); 0 when unknown. */
  elevation: number
  known: boolean
  color: string
}

/**
 * Landscape mapping: x = session (chronological), z = rank in the session,
 * elevation = rating-adjusted performance x LANDSCAPE_RELIEF above or below the
 * sea level of expected performance, colour = accuracy within the player's own
 * range (deep bronze to pale brass), fault line = big accuracy drop.
 */
export const landscapeModel = (input: LandscapeInput) => {
  const accuracies = input.points.flatMap(p => (p.accuracy === null ? [] : [p.accuracy]))
  const low = accuracies.length === 0 ? 0 : Math.min(...accuracies)
  const high = accuracies.length === 0 ? 100 : Math.max(...accuracies)
  const span = high - low || 1
  const sessions = Math.max(1, input.sessions.length)
  const depth = Math.max(1, ...input.points.map(p => p.indexInSession + 1))
  const x0 = ((sessions - 1) * LANDSCAPE_CELL) / 2
  const z0 = ((depth - 1) * LANDSCAPE_CELL) / 2
  const columns: LandscapeColumn[] = input.points.map(p => ({
    gameId: p.gameId,
    sessionIndex: p.sessionIndex,
    indexInSession: p.indexInSession,
    x: p.sessionIndex * LANDSCAPE_CELL - x0,
    z: p.indexInSession * LANDSCAPE_CELL - z0,
    elevation: (p.performance ?? 0) * LANDSCAPE_RELIEF,
    known: p.performance !== null,
    color: qualityColor(p.accuracy === null ? null : (p.accuracy - low) / span),
  }))
  const at = new Map(columns.map(c => [`${c.sessionIndex}:${c.indexInSession}`, c]))
  const faults = input.points.flatMap(p => {
    if (p.drop === null) return []
    const here = at.get(`${p.sessionIndex}:${p.indexInSession}`)
    const before = at.get(`${p.sessionIndex}:${p.indexInSession - 1}`)
    return here && before
      ? [{ gameId: p.gameId, drop: p.drop, x: here.x, z: (here.z + before.z) / 2 }]
      : []
  })
  return {
    columns,
    faults,
    accuracyRange: [low, high] as const,
    size: { x: sessions * LANDSCAPE_CELL, z: depth * LANDSCAPE_CELL },
  }
}

/**
 * Terrain field (C-11 at scale): the landscape aggregated into at most `maxColumns`
 * time columns (consecutive sessions merged, so 1,221 games stay one readable relief)
 * and `rows` rank rows (the last row gathers every later game). Each cell carries the
 * mean rating-adjusted performance, the mean accuracy (normalized on the player's own
 * range), its size, its faults and its game ids. Empty cells stay `n = 0`, never zero.
 */
export type TerrainCell = {
  col: number
  row: number
  n: number
  /** Mean performance (score minus expected), null when no game in the cell has one. */
  performance: number | null
  /** Mean accuracy (0 to 100), null when no game in the cell is analysed. */
  accuracy: number | null
  /** Accuracy normalized on the player's range (0 to 1), null when unknown. */
  quality: number | null
  faults: number
  gameIds: string[]
  sessions: { from: number; to: number }
  dates: { from: string | null; to: string | null }
}

export const TERRAIN_ROWS = 6

export const terrainField = (input: LandscapeInput, maxColumns = 72, rows = TERRAIN_ROWS) => {
  const sessionCount = Math.max(1, input.sessions.length)
  const cols = Math.max(1, Math.min(maxColumns, sessionCount))
  const perColumn = sessionCount / cols
  const colOf = (sessionIndex: number) =>
    Math.min(cols - 1, Math.floor(Math.max(0, sessionIndex) / perColumn))
  const accuracies = input.points.flatMap(p => (p.accuracy === null ? [] : [p.accuracy]))
  const low = accuracies.length === 0 ? 0 : Math.min(...accuracies)
  const high = accuracies.length === 0 ? 100 : Math.max(...accuracies)
  const span = high - low || 1
  type Acc = { perf: number[]; acc: number[]; faults: number; ids: string[] }
  const acc: Acc[] = Array.from({ length: cols * rows }, () => ({
    perf: [],
    acc: [],
    faults: 0,
    ids: [],
  }))
  for (const p of input.points) {
    const cell = acc[Math.min(rows - 1, p.indexInSession) * cols + colOf(p.sessionIndex)]
    if (!cell) continue
    cell.ids.push(p.gameId)
    if (p.performance !== null) cell.perf.push(p.performance)
    if (p.accuracy !== null) cell.acc.push(p.accuracy)
    if (p.drop !== null) cell.faults += 1
  }
  const mean = (values: readonly number[]) =>
    values.length === 0 ? null : values.reduce((s, v) => s + v, 0) / values.length
  const sessionsOf = (col: number) => ({
    from: Math.floor(col * perColumn),
    to: Math.max(Math.floor(col * perColumn), Math.ceil((col + 1) * perColumn) - 1),
  })
  const cells: TerrainCell[] = acc.map((cell, index) => {
    const col = index % cols
    const row = Math.floor(index / cols)
    const accuracy = mean(cell.acc)
    const sessions = sessionsOf(col)
    return {
      col,
      row,
      n: cell.ids.length,
      performance: mean(cell.perf),
      accuracy,
      quality: accuracy === null ? null : (accuracy - low) / span,
      faults: cell.faults,
      gameIds: cell.ids,
      sessions,
      dates: {
        from: input.sessions[sessions.from]?.date ?? null,
        to: input.sessions[Math.min(sessions.to, sessionCount - 1)]?.date ?? null,
      },
    }
  })
  return { cols, rows, cells, accuracyRange: [low, high] as const, perColumn }
}

const signedPoints = (value: number) => `${value >= 0 ? '+' : ''}${Math.round(value * 100)}`

/** Short caption of a terrain cell, shared by the 3D label and the 2D panel. */
export const cellCaption = (cell: TerrainCell) =>
  cell.performance === null
    ? `${cell.n} parties, analyse en cours`
    : `${signedPoints(cell.performance)} pts, précision ${Math.round(cell.accuracy ?? 0)} (n ${cell.n})`

/**
 * Galaxy level of detail: the `budget` most played positions (the start and the first
 * two plies always included) become lit, pickable nodes with edges; every other
 * position joins the dust layer (one point each, no edge, no label). Order is stable.
 */
export const galaxyLod = <T extends { key: string; depth: number; games: number }>(
  nodes: readonly T[],
  budget = 420
) => {
  if (nodes.length <= budget) return { lit: [...nodes], dust: [] as T[] }
  const ranked = [...nodes].sort(
    (a, b) =>
      Number(b.depth <= 2) - Number(a.depth <= 2) ||
      b.games - a.games ||
      a.depth - b.depth ||
      a.key.localeCompare(b.key)
  )
  const keep = new Set(ranked.slice(0, budget).map(n => n.key))
  return {
    lit: nodes.filter(n => keep.has(n.key)),
    dust: nodes.filter(n => !keep.has(n.key)),
  }
}

/* --------------------------------------------------------- C-12 Multiverse */

export type BranchInput = {
  rank: number
  firstSan: string
  line: readonly string[]
  expectedScore: number
  isPlayed: boolean
  fenAfter: string | null
}

export type BranchView = BranchInput & {
  /** Expected-score delta to the engine's best branch, for the side to move (0 for the best). */
  delta: number
  position: [number, number, number]
}

/** Floating boards on an arc above the critical position, best branch in the middle. */
export const multiverseLayout = (branches: readonly BranchInput[]) => {
  const best = Math.max(...branches.map(b => b.expectedScore))
  const ordered = [...branches].sort((a, b) => a.rank - b.rank)
  const count = ordered.length
  // Middle-out order: rank 1 centre, then alternate right and left.
  const slots = ordered.map((_, i) =>
    i === 0 ? 0 : i % 2 === 1 ? Math.ceil(i / 2) : -Math.ceil(i / 2)
  )
  // Boards are 2.7 units wide: 3.3 between centres leaves a visible gap; outer
  // boards step back and up slightly so the row reads as a shallow arc.
  return ordered.map((branch, i): BranchView => {
    const slot = count <= 1 ? 0 : (slots[i] ?? 0)
    return {
      ...branch,
      delta: branch.expectedScore - best,
      position: [slot * 3.3, 2.9 + Math.abs(slot) * 0.2, -1.4 - Math.abs(slot) * 0.6],
    }
  })
}

/** Candidate moves for practice mode: alphabetical, so the order never leaks the engine rank. */
export const practiceChoices = (branches: readonly { firstSan: string; rank: number }[]) =>
  [...branches]
    .sort((a, b) => a.firstSan.localeCompare(b.firstSan) || a.rank - b.rank)
    .map(b => b.firstSan)

export const PIECE_HEIGHT: Record<string, number> = {
  p: 0.32,
  n: 0.5,
  b: 0.56,
  r: 0.6,
  q: 0.78,
  k: 0.9,
}

/** Board tokens: 64 squares (a8 first) and one column per piece, height by piece. */
export const boardTokens = (fen: string, flipped = false) => {
  const squares = boardFromFen(fen, flipped)
  return {
    squares: squares.map((square, index) => ({
      x: (index % 8) - 3.5,
      z: Math.floor(index / 8) - 3.5,
      dark: square.dark,
    })),
    pieces: squares.flatMap((square, index) =>
      square.piece
        ? [
            {
              x: (index % 8) - 3.5,
              z: Math.floor(index / 8) - 3.5,
              height: PIECE_HEIGHT[square.piece.toLowerCase()] ?? 0.4,
              white: square.piece === square.piece.toUpperCase(),
              royal: square.piece.toLowerCase() === 'k' || square.piece.toLowerCase() === 'q',
            },
          ]
        : []
    ),
  }
}
