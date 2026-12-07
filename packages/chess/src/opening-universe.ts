import type { ChessGameView } from './game-view'
import { mean } from './stats'

/**
 * Opening Universe: a graph of positions (nodes keyed by the transposition-aware
 * position key) and moves (edges) over the first plies of every game. A node with
 * several distinct parents is a transposition.
 */

export const UNIVERSE_DEPTH = 16

export interface UniverseNode {
  readonly key: string
  readonly depth: number
  readonly games: number
  readonly playerScore: number | null
  /** Mean player-perspective expected score at this node (engine-derived). */
  readonly expectedScore: number | null
  readonly parents: number
  readonly isTransposition: boolean
  readonly gameIds: readonly string[]
  /** SAN moves from the start position, as reached by the first game through this node. */
  readonly line: readonly string[]
  /** Most frequent opening family and name among the games through this node. */
  readonly family: string | null
  readonly opening: string | null
}

export interface UniverseEdge {
  readonly from: string
  readonly to: string
  readonly san: string
  readonly byPlayer: boolean
  readonly games: number
}

export interface OpeningUniverse {
  readonly nodes: readonly UniverseNode[]
  readonly edges: readonly UniverseEdge[]
  readonly rootKey: string | null
}

const points = (outcome: ChessGameView['outcome']) =>
  outcome === 'win' ? 1 : outcome === 'draw' ? 0.5 : outcome === 'loss' ? 0 : null

/** Most frequent key, ties broken alphabetically so the result is deterministic. */
const mostFrequent = (counts: ReadonlyMap<string, number>): string | null =>
  [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null

export const buildOpeningUniverse = (
  views: readonly ChessGameView[],
  depth = UNIVERSE_DEPTH
): OpeningUniverse => {
  interface Acc {
    depth: number
    gameIds: Set<string>
    scores: number[]
    es: number[]
    parents: Set<string>
    line: readonly string[]
    families: Map<string, number>
    openings: Map<string, number>
  }
  const nodes = new Map<string, Acc>()
  const edges = new Map<
    string,
    { from: string; to: string; san: string; byPlayer: boolean; games: Set<string> }
  >()
  const touch = (key: string, d: number, line: readonly string[]) => {
    const existing = nodes.get(key)
    if (existing) return existing
    const created: Acc = {
      depth: d,
      gameIds: new Set(),
      scores: [],
      es: [],
      parents: new Set(),
      line,
      families: new Map(),
      openings: new Map(),
    }
    nodes.set(key, created)
    return created
  }
  const count = (acc: Acc, view: ChessGameView) => {
    acc.gameIds.add(view.id)
    acc.families.set(view.opening.family, (acc.families.get(view.opening.family) ?? 0) + 1)
    acc.openings.set(view.opening.name, (acc.openings.get(view.opening.name) ?? 0) + 1)
  }
  let rootKey: string | null = null
  for (const view of views) {
    const first = view.moves[0]
    if (!first) continue
    const rootPosition = first.fenBefore.split(' ').slice(0, 4).join(' ')
    rootKey ??= rootPosition
    const root = touch(rootPosition, 0, [])
    if (!root.gameIds.has(view.id)) count(root, view)
    let parentKey = rootPosition
    const line: string[] = []
    for (const move of view.moves.slice(0, depth)) {
      line.push(move.san)
      const node = touch(move.positionKey, move.ply, [...line])
      node.depth = Math.min(node.depth, move.ply)
      if (!node.gameIds.has(view.id)) {
        count(node, view)
        const p = points(view.outcome)
        if (p !== null) node.scores.push(p)
        if (move.esAfter !== null) node.es.push(move.isPlayer ? move.esAfter : 1 - move.esAfter)
      }
      node.parents.add(parentKey)
      const edgeId = `${parentKey}|${move.positionKey}`
      const edge = edges.get(edgeId) ?? {
        from: parentKey,
        to: move.positionKey,
        san: move.san,
        byPlayer: move.isPlayer,
        games: new Set<string>(),
      }
      edge.games.add(view.id)
      edges.set(edgeId, edge)
      parentKey = move.positionKey
    }
  }
  return {
    rootKey,
    nodes: [...nodes.entries()].map(([key, acc]) => ({
      key,
      depth: acc.depth,
      games: acc.gameIds.size,
      playerScore: mean(acc.scores),
      expectedScore: mean(acc.es),
      parents: acc.parents.size,
      isTransposition: acc.parents.size > 1,
      gameIds: [...acc.gameIds],
      line: acc.line,
      family: mostFrequent(acc.families),
      opening: mostFrequent(acc.openings),
    })),
    edges: [...edges.values()].map(edge => ({
      from: edge.from,
      to: edge.to,
      san: edge.san,
      byPlayer: edge.byPlayer,
      games: edge.games.size,
    })),
  }
}

export interface RepertoireGap {
  readonly key: string
  readonly reason: 'low_score' | 'opponent_deviation' | 'evaluation_drop'
  readonly games: number
  readonly detail: string
  readonly gameIds: readonly string[]
}

/** Gaps: frequent nodes with a poor score, rare opponent deviations, or evaluation drops. */
export const repertoireGaps = (universe: OpeningUniverse, minGames = 3): RepertoireGap[] => {
  const byKey = new Map(universe.nodes.map(node => [node.key, node]))
  const gaps: RepertoireGap[] = []
  for (const node of universe.nodes) {
    if (node.depth === 0 || node.games < minGames) continue
    if (node.playerScore !== null && node.playerScore < 0.35) {
      gaps.push({
        key: node.key,
        reason: 'low_score',
        games: node.games,
        detail: `Score ${Math.round(node.playerScore * 100)} % sur ${node.games} parties`,
        gameIds: node.gameIds,
      })
    } else if (node.expectedScore !== null && node.expectedScore < 0.4) {
      gaps.push({
        key: node.key,
        reason: 'evaluation_drop',
        games: node.games,
        detail: `Espérance moteur ${Math.round(node.expectedScore * 100)} %`,
        gameIds: node.gameIds,
      })
    }
  }
  for (const edge of universe.edges) {
    const parent = byKey.get(edge.from)
    if (!edge.byPlayer && parent && parent.games >= minGames && edge.games === 1) {
      gaps.push({
        key: edge.to,
        reason: 'opponent_deviation',
        games: 1,
        detail: `Déviation adverse ${edge.san} rencontrée une fois`,
        gameIds: byKey.get(edge.to)?.gameIds ?? [],
      })
    }
  }
  return gaps.sort((a, b) => b.games - a.games).slice(0, 30)
}

/** Mean player-perspective expected score after ply N, by opening family. */
export const evaluationAtMove = (views: readonly ChessGameView[], ply = 20) => {
  const families = new Map<string, number[]>()
  for (const view of views) {
    const move = view.moves.find(m => m.ply === ply)
    if (!move || move.esAfter === null) continue
    const es = move.isPlayer ? move.esAfter : 1 - move.esAfter
    families.set(view.opening.family, [...(families.get(view.opening.family) ?? []), es])
  }
  return [...families.entries()]
    .map(([family, values]) => ({ family, n: values.length, expectedScore: mean(values) }))
    .sort((a, b) => b.n - a.n)
}
