import { describe, expect, it } from 'vitest'
import type { AdvisorGraph } from './advisor-graph-data'
import { advisorGraphAsOf, advisorGraphTimeline, resolveAsOfDay } from './advisor-graph-timeline'

const graph: AdvisorGraph = {
  nodes: [
    { id: 'a', label: 'Ancien', kind: 'goal', observedAt: '2026-01-10T00:00:00.000Z' },
    { id: 'b', label: 'Récent', kind: 'goal', observedAt: '2026-03-02T00:00:00.000Z' },
    { id: 'c', label: 'Hors du temps', kind: 'concept' },
    { id: 'd', label: 'Même jour', kind: 'goal', observedAt: '2026-01-10T12:00:00.000Z' },
  ],
  links: [
    { source: 'a', target: 'c', kind: 'related_to' },
    { source: 'a', target: 'b', kind: 'supports' },
    { source: 'a', target: 'd', kind: 'supports', observedAt: '2026-04-01T00:00:00.000Z' },
  ],
  meta: { nodeCount: 4, linkCount: 3, exampleNodeCount: 0 } as AdvisorGraph['meta'],
}

const day = (iso: string) => Date.parse(iso)

describe('advisor graph timeline', () => {
  it('lists the distinct observation days in order and ignores invalid dates', () => {
    const withInvalid: AdvisorGraph = {
      ...graph,
      nodes: [...graph.nodes, { id: 'x', label: 'x', kind: 'goal', observedAt: 'not-a-date' }],
    }
    expect(advisorGraphTimeline(withInvalid)).toEqual([
      day('2026-01-10T00:00:00.000Z'),
      day('2026-03-02T00:00:00.000Z'),
      day('2026-04-01T00:00:00.000Z'),
    ])
  })

  it('keeps what was known at the end of that day, timeless nodes included', () => {
    const asOf = advisorGraphAsOf(graph, day('2026-01-10T00:00:00.000Z'))
    expect(asOf.nodes.map(node => node.id)).toEqual(['a', 'c', 'd'])
    // a-b needs b (not yet observed); a-d is a later link.
    expect(asOf.links).toEqual([{ source: 'a', target: 'c', kind: 'related_to' }])
    expect(asOf.meta.nodeCount).toBe(3)
    expect(asOf.meta.linkCount).toBe(1)
  })

  it('returns the graph untouched without a cursor', () => {
    expect(advisorGraphAsOf(graph, null)).toBe(graph)
  })
})

describe('resolveAsOfDay', () => {
  const days = [1, 2, 3].map(index => index * 86_400_000)
  it('keeps a cursor only while its day exists and there is a history to scrub', () => {
    expect(resolveAsOfDay(days, days[0] ?? null)).toBe(days[0])
    expect(resolveAsOfDay(days, 42)).toBeNull()
    expect(resolveAsOfDay(days.slice(0, 2), days[0] ?? null)).toBeNull()
    expect(resolveAsOfDay(days, null)).toBeNull()
  })
})
