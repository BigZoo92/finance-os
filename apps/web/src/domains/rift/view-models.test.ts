import { positionsAt, type ReplayData } from '@finance-os/rift/analytics'
import { createRiftViews, datasetFromShowcase } from '@finance-os/rift/dto'
import { getShowcaseDataset } from '@finance-os/rift/showcase'
import { describe, expect, it, vi } from 'vitest'
import { fmtInterval, fmtPct, fmtPoints, fmtSigned, toBadgeProvenance } from './format'
import {
  buildCockpit,
  continuityLinks,
  linePath,
  nebulaCloud,
  replayFrame,
  RIFT_SECTIONS,
  rollingWinRate,
  sculptureRadii,
  toMapPoint,
} from './view-models'

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }))

const views = createRiftViews(datasetFromShowcase(getShowcaseDataset()), 'showcase')

describe('rift formatting', () => {
  it('never renders a missing value as zero', () => {
    expect(fmtPct(null)).toBe('n/d')
    expect(fmtSigned(Number.NaN)).toBe('n/d')
    expect(fmtInterval(null)).toBe('n/d')
  })

  it('signs gold and points with a true minus sign', () => {
    expect(fmtSigned(-1200)).toMatch(/^−1\s?200$/)
    expect(fmtPoints(0.125)).toBe('+13 pts')
  })

  it('maps API provenance to the shared badge vocabulary', () => {
    expect(toBadgeProvenance('published')).toBe('public')
    expect(toBadgeProvenance('showcase')).toBe('showcase')
    expect(toBadgeProvenance('private')).toBe('private')
  })
})

describe('rift view models', () => {
  it('lists one coherent navigation with unique routes', () => {
    const paths = RIFT_SECTIONS.map(section => section.to)
    expect(new Set(paths).size).toBe(paths.length)
    expect(paths.every(path => path.startsWith('/rift'))).toBe(true)
  })

  it('builds the cockpit from the overview DTO', () => {
    const model = buildCockpit(views.overview())
    expect(model.title).toBe('Showcase#BZOO')
    expect(model.recentRecord.games).toBe(20)
    expect(model.strongest?.score).toBeGreaterThanOrEqual(model.weakest?.score ?? 0)
  })

  it('links every discovery to matches, replay, comparison, coach and quest', () => {
    const links = continuityLinks({
      matchIds: ['EUW1_1', 'EUW1_2'],
      coachQuestion: 'tilt',
      questMetric: 'csPerMin',
    })
    expect(links).toEqual({
      matches: ['EUW1_1', 'EUW1_2'],
      replay: 'EUW1_2',
      comparison: 'EUW1_1',
      coach: 'tilt',
      quest: 'csPerMin',
    })
  })

  it('projects map coordinates with y up in game and down in SVG', () => {
    const blueBase = toMapPoint(560, 580, 100)
    const redBase = toMapPoint(14300, 14380, 100)
    expect(blueBase.y).toBeGreaterThan(redBase.y)
    expect(blueBase.x).toBeLessThan(redBase.x)
  })

  it('flags interpolated markers between frames in the replay frame', () => {
    const game = views.game(getShowcaseDataset().playerGames[0]!.matchId, 10)!
    const replay = game.replay as ReplayData
    const between = replayFrame(game, positionsAt(replay, 90_000), 90_000, 360)!
    expect(between.markers.every(marker => !marker.observed)).toBe(true)
    const onFrame = replayFrame(game, positionsAt(replay, 120_000), 120_000, 360)!
    expect(onFrame.markers.every(marker => marker.observed)).toBe(true)
    expect(onFrame.markers.filter(marker => marker.isFocus)).toHaveLength(1)
  })

  it('centres the nebula on the median game, inside a unit cube', () => {
    const cloud = nebulaCloud(views.lab().nebula)
    expect(cloud.length).toBeGreaterThan(250)
    for (const point of cloud)
      for (const axis of [point.x, point.y, point.z])
        expect(Math.abs(axis)).toBeLessThanOrEqual(1.0001)
    const median = (values: number[]) =>
      values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!
    for (const key of ['x', 'y', 'z'] as const)
      expect(Math.abs(median(cloud.map(point => point[key])))).toBeLessThan(0.05)
  })

  it('keeps rolling win rates undefined until the window has enough games', () => {
    const rolling = rollingWinRate(
      [true, false, true, true, false, true, true, true, false, true, true, true],
      20
    )
    expect(rolling.slice(0, 9).every(value => value === null)).toBe(true)
    expect(rolling[11]).toBeCloseTo(9 / 12, 6)
  })

  it('maps DNA scores to sculpture radii, missing scores to a neutral value', () => {
    expect(
      sculptureRadii([
        { id: 'combat', score: 100 },
        { id: 'macro', score: null },
      ])
    ).toEqual([
      { id: 'combat', radius: 1 },
      { id: 'macro', radius: 0.35 },
    ])
  })

  it('draws line paths that skip missing values', () => {
    expect(linePath([0, null, 10], 100, 10, [0, 10])).toBe('M0.0,10.0L100.0,0.0')
  })
})

describe('rift at the owner scale (100 real games)', () => {
  const showcase = getShowcaseDataset()
  const hundred = createRiftViews(
    { ...datasetFromShowcase(showcase), playerGames: showcase.playerGames.slice(0, 100) },
    'showcase'
  )

  it('keeps the nebula inside the cube with a third of the games', () => {
    const cloud = nebulaCloud(hundred.lab().nebula)
    expect(cloud.length).toBeGreaterThan(80)
    expect(cloud.length).toBeLessThanOrEqual(100)
    for (const point of cloud)
      for (const axis of [point.x, point.y, point.z])
        expect(Math.abs(axis)).toBeLessThanOrEqual(1.0001)
  })

  it('leaves the rolling win rate empty until 10 games, then defined', () => {
    const rolling = rollingWinRate(hundred.lab().ocean.map(point => point.win))
    expect(rolling.slice(0, 9).every(value => value === null)).toBe(true)
    expect(rolling.slice(19).every(value => value !== null)).toBe(true)
  })
})
