import { describe, expect, it } from 'vitest'
import { flowArrows, POSTER_EXPORT, posterFileName, sankeyLayout } from './viz'

const links = [
  { source: '0:Égal', target: '1:Gagnant', value: 8 },
  { source: '0:Égal', target: '1:Perdant', value: 4 },
  { source: '1:Gagnant', target: '2:Gagnant', value: 8 },
  { source: '1:Perdant', target: '2:Perdant', value: 4 },
]

describe('Advantage Flow Sankey (C-19)', () => {
  const layout = sankeyLayout(links, { width: 300, height: 120, gap: 10 })

  it('sizes nodes by the games through them', () => {
    const equal = layout.nodes.find(n => n.id === '0:Égal')
    const winning = layout.nodes.find(n => n.id === '1:Gagnant')
    const losing = layout.nodes.find(n => n.id === '1:Perdant')
    expect(equal?.value).toBe(12)
    expect(winning?.height).toBeCloseTo((losing?.height ?? 0) * 2, 6)
  })

  it('keeps the state order: winning above losing', () => {
    const winning = layout.nodes.find(n => n.id === '1:Gagnant')
    const losing = layout.nodes.find(n => n.id === '1:Perdant')
    expect(winning?.y).toBeLessThan(losing?.y ?? 0)
  })

  it('conserves flow: link widths out of a node sum to its height', () => {
    const out = layout.links.filter(l => l.source === '0:Égal').reduce((s, l) => s + l.width, 0)
    expect(out).toBeCloseTo(layout.nodes.find(n => n.id === '0:Égal')?.height ?? 0, 6)
  })

  it('draws every link as a cubic path between columns', () => {
    for (const link of layout.links) expect(link.path).toMatch(/^M[\d.]+ [\d.]+ C/)
  })
})

describe('Ghost Board flow field (C-10, C-19)', () => {
  const flow = Array.from(
    { length: 64 },
    () => null as { dx: number; dy: number; n: number } | null
  )
  flow[12] = { dx: 0, dy: 2, n: 10 } // e2 forward two ranks
  flow[1] = { dx: 1, dy: 2, n: 2 } // b1, below the minimum sample
  flow[6] = { dx: 0.01, dy: 0.01, n: 9 } // g1, no displacement

  it('draws one arrow per square with enough departures and motion', () => {
    const arrows = flowArrows(flow)
    expect(arrows.map(a => a.square)).toEqual(['e2'])
  })

  it('points up the board for forward moves and caps the length', () => {
    const [arrow] = flowArrows(flow)
    expect(arrow?.x2).toBeCloseTo(arrow?.x1 ?? 0, 6)
    expect((arrow?.y1 ?? 0) - (arrow?.y2 ?? 0)).toBeCloseTo(1.4 * 40, 6)
    expect(arrow?.weight).toBe(1)
  })
})

describe('Poster export (C-16)', () => {
  it('uses a fixed raster and a safe deterministic file name', () => {
    expect(POSTER_EXPORT).toEqual({ width: 1200, height: 1600 })
    expect(posterFileName('showcase-001')).toBe('chess-lab-showcase-001.png')
    expect(posterFileName('../x?y')).toBe('chess-lab-___x_y.png')
  })
})
