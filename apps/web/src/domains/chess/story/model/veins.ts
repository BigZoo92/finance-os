import type { ChessStoryOpeningNode, ChessStoryRepertoire } from '@finance-os/chess/story-contract'
import { mix } from '@/domains/shared/story/easing'
import { START_POSITION, playMove } from './board'
import { seededRandom } from './random'

/** Lays an opening tree out as veins that run through the page, one branch per move. */

export interface VeinFrame {
  readonly width: number
  readonly height: number
  readonly portrait: boolean
}

export interface Vein {
  readonly node: ChessStoryOpeningNode
  readonly parent: Vein | null
  readonly children: readonly Vein[]
  readonly depth: number
  readonly x: number
  readonly y: number
  readonly path: string
  readonly thickness: number
}

export interface VeinLabel {
  readonly vein: Vein
  readonly x: number
  readonly y: number
}

export interface VeinLayout {
  readonly trunk: { readonly path: string; readonly thickness: number }
  /** Widest first. */
  readonly veins: readonly Vein[]
  readonly labels: readonly VeinLabel[]
}

const SEGMENTS = 9

const depthOf = (node: ChessStoryOpeningNode): number =>
  1 + Math.max(0, ...node.children.map(depthOf))
const leavesOf = (node: ChessStoryOpeningNode): number =>
  node.children.length === 0 ? 1 : node.children.reduce((sum, child) => sum + leavesOf(child), 0)

const point = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`

/** Hand-drawn line between two points: it eases sideways and trembles by `wobble` pixels. */
const veinPath = (
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
  wobble: number,
  random: () => number
) => {
  let drift = 0
  const points = Array.from({ length: SEGMENTS + 1 }, (_, index) => {
    const t = index / SEGMENTS
    drift = drift * 0.6 + (random() - 0.5) * wobble
    return {
      x: mix(from.x, to.x, t),
      y: mix(from.y, to.y, t * t * (3 - 2 * t)) + drift * Math.sin(t * Math.PI),
    }
  })
  const curves = points.slice(1, -1).map((current, index) => {
    const next = points[index + 2] ?? current
    return `Q${point(current.x, current.y)} ${point((current.x + next.x) / 2, (current.y + next.y) / 2)}`
  })
  return `M${point(from.x, from.y)}${curves.join('')}L${point(to.x, to.y)}`
}

export const layoutVeins = (
  { tree, score }: ChessStoryRepertoire,
  { width, height, portrait }: VeinFrame
): VeinLayout => {
  const random = seededRandom(11)
  const left = portrait ? -10 : width * 0.27
  const right = portrait ? width * 0.93 : width - Math.min(width * 0.29, 390)
  const top = height * (portrait ? 0.35 : 0.17)
  const bottom = height * (portrait ? 0.66 : 0.83)
  const root = { x: left, y: height * (portrait ? 0.5 : 0.6) }
  const leaves = tree.reduce((sum, node) => sum + leavesOf(node), 0)
  const stepX = (right - left) / Math.max(1, ...tree.map(depthOf))
  const games = Math.max(1, score.games)
  const thicknessOf = (count: number) => 1.2 + (portrait ? 17 : 30) * Math.sqrt(count / games)

  let leaf = 0
  const veins: Vein[] = []
  /** Height of each node: leaves share the page, a parent sits at the weighted middle. */
  const heights = new Map<ChessStoryOpeningNode, number>()
  const placeHeights = (node: ChessStoryOpeningNode): number => {
    let y: number
    if (node.children.length === 0) {
      y = top + ((leaf + 0.5) / leaves) * (bottom - top)
      leaf += 1
    } else {
      let weighted = 0
      let weight = 0
      for (const child of node.children) {
        weighted += placeHeights(child) * child.score.games
        weight += child.score.games
      }
      y = weighted / Math.max(1, weight)
    }
    heights.set(node, y)
    return y
  }
  for (const node of tree) placeHeights(node)

  const grow = (node: ChessStoryOpeningNode, depth: number, parent: Vein | null): Vein => {
    const x = left + stepX * depth + (random() - 0.5) * stepX * 0.22
    const y = heights.get(node) ?? root.y
    const children: Vein[] = []
    const vein: Vein = {
      node,
      parent,
      children,
      depth,
      x,
      y,
      path: veinPath(parent ?? root, { x, y }, 22, random),
      thickness: thicknessOf(node.score.games),
    }
    veins.push(vein)
    for (const child of node.children) children.push(grow(child, depth + 1, vein))
    return vein
  }
  for (const node of tree) grow(node, 1, null)
  veins.sort((a, b) => b.node.score.games - a.node.score.games)

  const minimum = Math.max(2, games * (portrait ? 0.042 : 0.019))
  const labels: VeinLabel[] = []
  for (const vein of veins) {
    if (vein.node.score.games < minimum) continue
    const x = vein.x - 6
    const y = vein.y - vein.thickness / 2 - 5
    if (x < 24 || labels.some(label => Math.abs(label.x - x) < 44 && Math.abs(label.y - y) < 17)) {
      continue
    }
    labels.push({ vein, x, y })
  }
  return {
    trunk: {
      path: veinPath({ x: -30, y: root.y - height * 0.05 }, root, 26, random),
      thickness: thicknessOf(games),
    },
    veins,
    labels,
  }
}

/** Moves from the start to this vein. */
export const veinLine = (vein: Vein): readonly Vein[] =>
  vein.parent ? [...veinLine(vein.parent), vein] : [vein]

export const veinPosition = (vein: Vein) =>
  veinLine(vein).reduce((position, { node }) => playMove(position, node.uci), START_POSITION)

/** Where the reader starts: the main line, four moves deep. */
export const mainVein = ({ veins }: VeinLayout) => {
  let vein = veins[0]
  while (vein && vein.depth < 4 && vein.children[0]) vein = vein.children[0]
  return vein ?? null
}
