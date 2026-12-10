import { describe, expect, it } from 'bun:test'
import { positionAfter } from './branches'
import { assignSessions } from './collection'
import { dnaPeriods } from './dna'
import { buildOpeningUniverse } from './opening-universe'
import { gameDetailDto, identityDto, openingsDto, spaceDto } from './public-dto'
import { loadShowcaseDataset } from './showcase/load'
import { eloExpected, FAULT_DROP_FLOOR, faultThreshold, sessionLandscape } from './space'
import { buildExercises, type CardState, newCard, transferReport } from './training'
import { TWIN_ERROR_LOSS, twinCases, twinEvaluation } from './twin'

/** View-model additions behind the CHESS LAB scenes (C-07, C-09, C-11, C-12, C-13, C-21). */
const dataset = loadShowcaseDataset()
const views = dataset.views

describe('DNA periods (C-07 time scrubber)', () => {
  it('groups dated games by month, in order, with the nine dimensions', () => {
    const periods = dnaPeriods(views)
    expect(periods.length).toBeGreaterThanOrEqual(2)
    expect(periods.map(p => p.id)).toEqual(periods.map(p => p.id).sort())
    for (const period of periods) {
      expect(period.id).toMatch(/^\d{4}-\d{2}$/)
      expect(period.games).toBeGreaterThanOrEqual(5)
      expect(period.dimensions).toHaveLength(9)
    }
    expect(periods.reduce((sum, p) => sum + p.games, 0)).toBeLessThanOrEqual(views.length)
  })

  it('drops months below the minimum sample instead of showing noise', () => {
    const month = views.find(v => v.date)?.date?.slice(0, 7) ?? ''
    const sparse = [
      ...views.filter(v => v.date?.slice(0, 7) !== month),
      ...views.filter(v => v.date?.slice(0, 7) === month).slice(0, 3),
    ]
    expect(dnaPeriods(sparse).some(p => p.id === month)).toBe(false)
  })

  it('is exposed on the identity DTO', () => {
    expect(identityDto(dataset).periods.length).toBe(dnaPeriods(views).length)
  })
})

describe('Opening Universe metadata (C-09)', () => {
  const universe = buildOpeningUniverse(views)
  it('gives every node its line, family and games', () => {
    for (const node of universe.nodes) {
      if (node.key === universe.rootKey) expect(node.line).toHaveLength(0)
      else expect(node.line.length).toBeGreaterThanOrEqual(node.depth)
      expect(node.family).not.toBeNull()
      expect(node.gameIds.length).toBe(node.games)
    }
    const deep = universe.nodes.find(n => n.depth === 4)
    expect(deep?.line.length).toBe(4)
  })

  it('keeps transposition-aware keys: a node reached by two parents has one entry', () => {
    const keys = universe.nodes.map(n => n.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const node of universe.nodes.filter(n => n.isTransposition)) {
      expect(universe.edges.filter(e => e.to === node.key).length).toBeGreaterThan(1)
    }
  })

  it('exposes searchable names and game ids on the DTO', () => {
    const dto = openingsDto(dataset)
    const node = dto.nodes.find(n => n.depth === 2)
    expect(typeof node?.line).toBe('string')
    expect(node?.opening).toBeTruthy()
    expect(node?.gameIds.length).toBe(node?.games)
  })
})

describe('Tilt Landscape (C-11)', () => {
  it('uses the Elo expectation', () => {
    expect(eloExpected(1500, 1500)).toBeCloseTo(0.5, 10)
    expect(eloExpected(1700, 1500)).toBeCloseTo(0.7597, 3)
  })

  it('derives the fault threshold from the player spread with a floor', () => {
    expect(faultThreshold([])).toBe(FAULT_DROP_FLOOR)
    expect(faultThreshold([0, 0, 0])).toBe(FAULT_DROP_FLOOR)
    // Sample sd of [-10, 10] is sqrt(200) = 14.142..., x1.5.
    expect(faultThreshold([-10, 10])).toBeCloseTo(1.5 * Math.sqrt(200), 6)
  })

  it('places every game at (session, rank) with bounded elevation and session-local faults', () => {
    const landscape = sessionLandscape(views, assignSessions(views))
    expect(landscape.points).toHaveLength(views.filter(v => v.playedAt).length)
    expect(landscape.sessions.map(s => s.index)).toEqual(landscape.sessions.map((_, i) => i))
    expect(landscape.sessions.reduce((sum, s) => sum + s.games, 0)).toBe(landscape.points.length)
    for (const point of landscape.points) {
      if (point.performance !== null) expect(Math.abs(point.performance)).toBeLessThanOrEqual(1)
      if (point.drop !== null) {
        expect(point.indexInSession).toBeGreaterThan(0)
        expect(point.drop).toBeGreaterThanOrEqual(landscape.faultDrop)
      }
    }
    const dates = landscape.sessions.map(s => s.date ?? '')
    expect(dates).toEqual([...dates].sort())
    expect(spaceDto(dataset, {}).landscape.points.length).toBe(landscape.points.length)
  })
})

describe('Multiverse boards (C-12)', () => {
  it('plays a precomputed line from a FEN and refuses illegal moves', () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
    expect(positionAfter(start, ['e4'])).toBe(
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    )
    expect(positionAfter(start, ['Ke2'])).toBeNull()
  })

  it('adds the position after each branch to the game DTO', () => {
    const detail = views
      .map(v => gameDetailDto(dataset, v.id))
      .find(d => (d?.multiverse.length ?? 0) > 0)
    const branches = detail?.multiverse.flatMap(n => n.branches) ?? []
    expect(branches.length).toBeGreaterThan(0)
    expect(branches.every(b => b.fenAfter !== null)).toBe(true)
  })
})

describe('Chess Twin evaluation (C-13)', () => {
  const evaluation = twinEvaluation(views)
  it('splits games chronologically and scores four methods', () => {
    expect(evaluation.trainGames + evaluation.testGames).toBe(views.length)
    expect(evaluation.methods.map(m => m.id)).toEqual(['knn', 'material', 'random', 'mean'])
    expect(evaluation.baseRate).not.toBeNull()
  })

  it('kNN beats every baseline on the showcase held-out set', () => {
    const [knn, ...baselines] = evaluation.methods
    for (const baseline of baselines) {
      expect(knn?.mae ?? 1).toBeLessThan(baseline.mae ?? 0)
      expect(knn?.precisionAtTop ?? 0).toBeGreaterThan(baseline.precisionAtTop ?? 1)
    }
    expect(evaluation.methods.find(m => m.id === 'mean')?.precisionAtTop).toBe(evaluation.baseRate)
  })

  it('is deterministic', () => {
    expect(twinEvaluation(views)).toEqual(evaluation)
  })

  it('lists twins from other games, nearest first', () => {
    const cases = twinCases(views)
    expect(cases.length).toBeGreaterThan(0)
    for (const item of cases) {
      expect(item.query.esLoss).toBeGreaterThanOrEqual(0.2)
      expect(item.twins.every(t => t.gameId !== item.query.gameId)).toBe(true)
      const distances = item.twins.map(t => t.distance)
      expect(distances).toEqual([...distances].sort((a, b) => a - b))
      const errors = item.twins.filter(t => (t.esLoss ?? 0) >= TWIN_ERROR_LOSS).length
      expect(item.twinErrorShare).toBeCloseTo(errors / item.twins.length, 10)
    }
  })
})

describe('Transfer to real games (C-21)', () => {
  const exercises = buildExercises(views)
  it('is empty without mastered cards', () => {
    expect(transferReport(views, exercises, new Map())).toEqual([])
  })

  it('subtracts the trend of the other motifs (difference in differences)', () => {
    const motif = exercises[0]?.motif
    const dates = views.flatMap(v => (v.date ? [v.date] : [])).sort()
    const pivot = dates[Math.floor(dates.length / 2)] ?? ''
    const cards = new Map<string, CardState>(
      exercises
        .filter(e => e.motif === motif)
        .map(e => [e.id, { ...newCard(e.id, pivot), repetitions: 3, masteredOn: pivot }])
    )
    const [row] = transferReport(views, exercises, cards)
    expect(row?.motif).toBe(motif ?? 'other')
    expect(row?.masteredOn).toBe(pivot)
    expect(row?.status).toBe('measured')
    const expected =
      (row?.rateAfter ?? 0) -
      (row?.rateBefore ?? 0) -
      ((row?.controlAfter ?? 0) - (row?.controlBefore ?? 0))
    expect(row?.effect ?? Number.NaN).toBeCloseTo(expected, 12)
  })
})
