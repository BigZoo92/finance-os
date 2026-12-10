import { describe, expect, it } from 'vitest'
import { performanceColor, qualityColor, SCENE } from '../palette'
import {
  boardTokens,
  DNA_CORE,
  DNA_REACH,
  dnaFacets,
  dnaRadius,
  GALAXY_STEP,
  galaxyLayout,
  galaxyLod,
  hash01,
  LANDSCAPE_CELL,
  LANDSCAPE_RELIEF,
  landscapeModel,
  monthLabel,
  multiverseLayout,
  practiceChoices,
  searchGalaxy,
  TERRAIN_ROWS,
  terrainField,
} from './models'

const dims = [
  { id: 'tactics', label: 'Vigilance tactique', value: 60, n: 40 },
  { id: 'precision', label: 'Précision', value: 90, n: 72 },
  { id: 'endgames', label: 'Finales', value: null, n: 0 },
]

describe('DNA sculpture mapping (C-07)', () => {
  const facets = dnaFacets(dims, [{ id: 'precision', label: 'Précision', value: 80, n: 20 }])

  it('orders facets by the fixed dimension order, precision first', () => {
    expect(facets.map(f => f.id)).toEqual(['precision', 'tactics', 'endgames'])
  })

  it('maps value to radius and keeps a missing dimension null (never zero)', () => {
    expect(dnaRadius(0)).toBe(DNA_CORE)
    expect(dnaRadius(100)).toBeCloseTo(DNA_CORE + DNA_REACH, 10)
    expect(facets[0]?.radius).toBeCloseTo(DNA_CORE + 0.9 * DNA_REACH, 10)
    expect(facets[2]?.radius).toBeNull()
    expect(dnaRadius(140)).toBe(dnaRadius(100))
  })

  it('maps evidence to height, larger n is taller', () => {
    const [precision, tactics, endgames] = facets
    expect(precision?.height).toBeGreaterThan(tactics?.height ?? 0)
    expect(endgames?.height).toBeCloseTo(0.2, 10)
  })

  it('tiles the circle without overlap', () => {
    for (let i = 1; i < facets.length; i += 1) {
      const previous = facets[i - 1]
      expect((previous?.start ?? 0) + (previous?.length ?? 0)).toBeLessThan(facets[i]?.start ?? 0)
    }
    expect((facets.at(-1)?.start ?? 0) + (facets.at(-1)?.length ?? 0)).toBeLessThan(Math.PI * 2)
  })

  it('computes the ghost radius and delta against the comparison window', () => {
    expect(facets[0]?.ghostRadius).toBeCloseTo(DNA_CORE + 0.8 * DNA_REACH, 10)
    expect(facets[0]?.delta).toBe(10)
    expect(facets[1]?.delta).toBeNull()
  })

  it('labels months in French', () => {
    expect(monthLabel('2025-10')).toMatch(/oct/)
    expect(monthLabel('bad')).toBe('bad')
  })
})

const nodes = [
  {
    key: 'root',
    depth: 0,
    games: 10,
    playerScore: null,
    isTransposition: false,
    family: 'e4 e5',
    opening: 'Départ',
    line: '',
    gameIds: [],
  },
  {
    key: 'a',
    depth: 1,
    games: 6,
    playerScore: 0.8,
    isTransposition: false,
    family: 'e4 e5',
    opening: 'Partie ouverte',
    line: 'e4',
    gameIds: ['g1'],
  },
  {
    key: 'b',
    depth: 2,
    games: 2,
    playerScore: 0.2,
    isTransposition: true,
    family: 'Caro-Kann',
    opening: 'Défense Caro-Kann',
    line: 'e4 c6',
    gameIds: ['g2'],
  },
]
const edges = [
  { from: 'root', to: 'a', san: 'e4', byPlayer: true, games: 6 },
  { from: 'a', to: 'b', san: 'c6', byPlayer: false, games: 2 },
  { from: 'a', to: 'missing', san: 'x', byPlayer: false, games: 1 },
]

describe('Opening galaxy mapping (C-09)', () => {
  const galaxy = galaxyLayout(nodes, edges)

  it('puts the start position at the centre and depth on the family arm', () => {
    expect(galaxy.nodes[0]?.position).toEqual([0, 0, 0])
    const a = galaxy.nodes[1]?.position ?? [0, 0, 0]
    expect(Math.hypot(a[0], a[2])).toBeGreaterThan(GALAXY_STEP * 0.5)
  })

  it('sizes by sqrt(games) and colours by score', () => {
    expect(galaxy.nodes[1]?.size).toBeGreaterThan(galaxy.nodes[2]?.size ?? 1)
    expect(galaxy.nodes[1]?.color).toBe(performanceColor(0.8))
    expect(performanceColor(null)).toBe(SCENE.graphite)
    expect(performanceColor(1)).toBe(SCENE.brass)
    expect(performanceColor(0)).toBe(SCENE.slate)
  })

  it('keeps only edges with both ends and flags transposition edges', () => {
    expect(galaxy.edges).toHaveLength(2)
    expect(galaxy.edges.map(e => e.transposition)).toEqual([false, true])
  })

  it('is deterministic', () => {
    expect(galaxyLayout(nodes, edges)).toEqual(galaxy)
    expect(hash01('abc')).toBe(hash01('abc'))
    expect(hash01('abc')).toBeGreaterThanOrEqual(0)
    expect(hash01('abc')).toBeLessThan(1)
  })

  it('searches names, families and moves without accents or case', () => {
    expect(searchGalaxy(nodes, 'defense caro').map(n => n.key)).toEqual(['b'])
    expect(searchGalaxy(nodes, 'E4').map(n => n.key)).toEqual(['a', 'b'])
    expect(searchGalaxy(nodes, 'e')).toEqual([])
  })
})

describe('Tilt Landscape mapping (C-11)', () => {
  const model = landscapeModel({
    sessions: [
      { id: 's0', index: 0, date: '2025-09-01', games: 2 },
      { id: 's1', index: 1, date: '2025-09-02', games: 1 },
    ],
    points: [
      {
        gameId: 'g1',
        sessionId: 's0',
        sessionIndex: 0,
        indexInSession: 0,
        date: null,
        outcome: 'win',
        accuracy: 95,
        performance: 0.4,
        drop: null,
      },
      {
        gameId: 'g2',
        sessionId: 's0',
        sessionIndex: 0,
        indexInSession: 1,
        date: null,
        outcome: 'loss',
        accuracy: 85,
        performance: -0.6,
        drop: 10,
      },
      {
        gameId: 'g3',
        sessionId: 's1',
        sessionIndex: 1,
        indexInSession: 0,
        date: null,
        outcome: 'win',
        accuracy: null,
        performance: null,
        drop: null,
      },
    ],
    faultDrop: 5,
  })

  it('maps performance to signed elevation and holes stay unknown', () => {
    expect(model.columns[0]?.elevation).toBeCloseTo(0.4 * LANDSCAPE_RELIEF, 10)
    expect(model.columns[1]?.elevation).toBeCloseTo(-0.6 * LANDSCAPE_RELIEF, 10)
    expect(model.columns[2]?.known).toBe(false)
    expect(model.columns[2]?.elevation).toBe(0)
  })

  it('colours accuracy within the player range and centres the grid', () => {
    expect(model.accuracyRange).toEqual([85, 95])
    expect(model.columns[0]?.color).toBe(qualityColor(1))
    expect(model.columns[1]?.color).toBe(qualityColor(0))
    expect(model.columns[0]?.x).toBeCloseTo(-LANDSCAPE_CELL / 2, 10)
  })

  it('draws a fault between the dropped game and the previous one', () => {
    expect(model.faults).toEqual([{ gameId: 'g2', drop: 10, x: model.columns[1]?.x, z: 0 }])
  })
})

describe('Multiverse mapping (C-12)', () => {
  const branches = [
    {
      rank: 2,
      firstSan: 'Nf3',
      line: ['Nf3'],
      expectedScore: 0.55,
      isPlayed: true,
      fenAfter: null,
    },
    { rank: 1, firstSan: 'e4', line: ['e4'], expectedScore: 0.6, isPlayed: false, fenAfter: null },
    { rank: 3, firstSan: 'a3', line: ['a3'], expectedScore: 0.4, isPlayed: false, fenAfter: null },
  ]

  it('centres the best branch and gives deltas to the best', () => {
    const layout = multiverseLayout(branches)
    expect(layout.map(b => b.rank)).toEqual([1, 2, 3])
    expect(layout[0]?.position[0]).toBeCloseTo(0, 10)
    expect(layout[0]?.delta).toBe(0)
    expect(layout[1]?.delta).toBeCloseTo(-0.05, 10)
    expect(Math.sign(layout[1]?.position[0] ?? 0)).toBe(-Math.sign(layout[2]?.position[0] ?? 0))
  })

  it('never leaks the engine rank in practice mode', () => {
    expect(practiceChoices(branches)).toEqual(['a3', 'e4', 'Nf3'])
  })

  it('turns a FEN into 64 squares and one column per piece', () => {
    const tokens = boardTokens('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')
    expect(tokens.squares).toHaveLength(64)
    expect(tokens.pieces).toHaveLength(32)
    expect(tokens.pieces.filter(p => p.white)).toHaveLength(16)
    expect(Math.max(...tokens.pieces.map(p => p.height))).toBe(0.9)
  })
})

/** The owner's real account: 1,221 games over about 300 sessions. */
const scaleLandscape = () => {
  const sessions = Array.from({ length: 300 }, (_, index) => ({
    id: `s${index}`,
    index,
    date: `2025-${String(1 + Math.floor(index / 30)).padStart(2, '0')}-01`,
    games: 0,
  }))
  const points = Array.from({ length: 1221 }, (_, index) => {
    const sessionIndex = Math.floor((index * 300) / 1221)
    const indexInSession = index - Math.ceil((sessionIndex * 1221) / 300)
    return {
      gameId: `g${index}`,
      sessionId: `s${sessionIndex}`,
      sessionIndex,
      indexInSession: Math.max(0, indexInSession),
      date: null,
      outcome: index % 3 === 0 ? 'loss' : 'win',
      // Analyses arrive gradually: one game in three is not analysed yet.
      accuracy: index % 3 === 2 ? null : 80 + (index % 17),
      performance: index % 3 === 2 ? null : ((index % 11) - 5) / 10,
      drop: index % 29 === 0 ? 8 : null,
    }
  })
  return { sessions, points, faultDrop: 5 }
}

describe('Terrain field at scale (C-11, 1,221 games)', () => {
  const field = terrainField(scaleLandscape(), 72)

  it('aggregates 300 sessions into at most 72 columns and keeps every game once', () => {
    expect(field.cols).toBe(72)
    expect(field.rows).toBe(TERRAIN_ROWS)
    expect(field.cells).toHaveLength(72 * TERRAIN_ROWS)
    expect(field.cells.reduce((sum, cell) => sum + cell.n, 0)).toBe(1221)
    expect(new Set(field.cells.flatMap(cell => cell.gameIds)).size).toBe(1221)
  })

  it('averages only analysed games and leaves empty cells null, never zero', () => {
    const empty = field.cells.filter(cell => cell.n === 0)
    expect(empty.every(cell => cell.performance === null && cell.accuracy === null)).toBe(true)
    const measured = field.cells.filter(cell => cell.accuracy !== null)
    expect(measured.every(cell => (cell.quality ?? -1) >= 0)).toBe(true)
    expect(field.cells.some(cell => cell.n > 0 && cell.accuracy !== null)).toBe(true)
  })

  it('keeps one column per session when there are few sessions', () => {
    const small = terrainField({
      ...scaleLandscape(),
      sessions: scaleLandscape().sessions.slice(0, 20),
      points: scaleLandscape().points.filter(p => p.sessionIndex < 20),
    })
    expect(small.cols).toBe(20)
    expect(small.cells[0]?.sessions).toEqual({ from: 0, to: 0 })
  })

  it('handles an empty landscape', () => {
    const empty = terrainField({ sessions: [], points: [], faultDrop: 5 })
    expect(empty.cols).toBe(1)
    expect(empty.cells.every(cell => cell.n === 0)).toBe(true)
  })
})

describe('Galaxy level of detail (C-09, thousands of positions)', () => {
  const nodes = Array.from({ length: 3200 }, (_, index) => ({
    key: `k${index}`,
    depth: index === 0 ? 0 : 1 + (index % 16),
    games: index === 0 ? 1221 : Math.max(2, Math.round(600 / (1 + index / 4))),
  }))

  it('lights at most the budget, always keeps the first two plies, dusts the rest', () => {
    const lod = galaxyLod(nodes, 420)
    expect(lod.lit).toHaveLength(420)
    expect(lod.dust).toHaveLength(3200 - 420)
    expect(lod.lit.some(node => node.depth === 0)).toBe(true)
    const shallow = nodes.filter(node => node.depth <= 2).length
    expect(lod.lit.filter(node => node.depth <= 2)).toHaveLength(Math.min(420, shallow))
  })

  it('leaves a small tree whole', () => {
    expect(galaxyLod(nodes.slice(0, 80), 420).dust).toHaveLength(0)
  })
})
