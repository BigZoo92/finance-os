import type { Side } from '../contracts/records'
import type { ChessStoryOpeningNode, ChessStoryRepertoire } from '../contracts/story'
import { scoreOf, type StoryView } from './window'

/** Move tree and opening families of each colour. */

const TREE_DEPTH = 9

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const groupBy = (views: readonly StoryView[], keyOf: (view: StoryView) => string | null) => {
  const groups = new Map<string, StoryView[]>()
  for (const view of views) {
    const key = keyOf(view)
    if (key === null) continue
    const group = groups.get(key)
    if (group) group.push(view)
    else groups.set(key, [view])
  }
  return groups
}

/** Most played first, ties alphabetically. */
const ranked = (groups: ReadonlyMap<string, StoryView[]>, minimum: number) =>
  [...groups]
    .filter(([, group]) => group.length >= minimum)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))

const branches = (
  views: readonly StoryView[],
  ply: number,
  minimum: number
): ChessStoryOpeningNode[] =>
  ranked(
    groupBy(views, view => view.moves[ply]?.san ?? null),
    minimum
  )
    .slice(0, ply < 2 ? 4 : 3)
    .map(([san, group]) => ({
      san,
      uci: group[0]?.moves[ply]?.uci ?? '',
      opening:
        ranked(
          groupBy(group, view => view.opening.family),
          1
        )[0]?.[0] ?? '',
      score: scoreOf(group),
      children: ply + 1 < TREE_DEPTH ? branches(group, ply + 1, minimum) : [],
    }))

export const repertoire = (views: readonly StoryView[], color: Side): ChessStoryRepertoire => {
  const own = views.filter(view => view.playerColor === color)
  return {
    score: scoreOf(own),
    tree: branches(own, 0, clamp(Math.round(own.length / 95), 3, 10)),
    families: ranked(
      groupBy(own, view => view.opening.family),
      clamp(Math.round(own.length / 63), 3, 15)
    ).map(([name, group]) => ({ name, score: scoreOf(group) })),
  }
}
