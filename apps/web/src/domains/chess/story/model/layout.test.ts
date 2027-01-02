import { describe, expect, it } from 'vitest'
import { fullStory } from '../fixtures/story.fixture'
import { COLUMN_HEIGHT, columnIndex, columnOutline, columnRadii, columnY } from './column'
import { angleHour, busiestHour, describeScore, hourAngle, hourDots, shortestTurn } from './dial'
import { knightTour } from './knight-tour'
import { layoutVeins, mainVein, veinLine } from './veins'

describe('sundial', () => {
  it('turns hours into angles and back', () => {
    for (const hour of [0, 6, 13, 23]) expect(angleHour(hourAngle(hour))).toBe(hour)
    expect(angleHour(hourAngle(26))).toBe(2)
    expect(angleHour(hourAngle(-1))).toBe(23)
  })

  it('crosses midnight by the short way', () => {
    expect(shortestTurn(hourAngle(23), hourAngle(1))).toBeCloseTo(hourAngle(2))
    expect(shortestTurn(hourAngle(1), hourAngle(23))).toBeCloseTo(-hourAngle(2))
  })

  it('finds the busiest hour and never concludes from a few games', () => {
    expect(busiestHour(fullStory.hours)).toBe(21)
    expect(describeScore({ games: 3, score: 1, expected: 0.5, error: 0.2 })).toMatch(/Trop peu/)
  })

  it('draws no more dots than the panel can hold', () => {
    const { total, filled, gamesPerDot } = hourDots({
      games: 3000,
      score: 0.5,
      expected: 0.5,
      error: 0.01,
    })
    expect(total * gamesPerDot).toBeGreaterThanOrEqual(3000)
    expect(total).toBeLessThan(500)
    expect(filled).toBeLessThanOrEqual(total)
  })
})

describe('column', () => {
  it('climbs one groove per game', () => {
    expect(columnY(0, 50)).toBeLessThan(columnY(49, 50))
    for (const index of [0, 17, 49]) expect(columnIndex(columnY(index, 50), 50)).toBe(index)
    expect(columnIndex(-5, 50)).toBe(0)
    expect(columnIndex(COLUMN_HEIGHT * 2, 50)).toBe(49)
  })

  it('is wider where the rating is higher, and stays finite when it never moves', () => {
    const radii = columnRadii([600, 600, 600, 900, 900, 900])
    expect(radii[5]).toBeGreaterThan(radii[0] ?? Number.POSITIVE_INFINITY)
    const flat = columnOutline(columnRadii([700, 700]))
    expect(flat.flat().every(Number.isFinite)).toBe(true)
  })
})

describe('veins', () => {
  const layout = layoutVeins(fullStory.openings.white, {
    width: 1440,
    height: 900,
    portrait: false,
  })

  it('draws every move, wider where more games go', () => {
    expect(layout.veins.map(({ node }) => node.san).sort()).toEqual(['c5', 'd4', 'e4', 'e5'])
    const thickness = (san: string) =>
      layout.veins.find(({ node }) => node.san === san)?.thickness ?? 0
    expect(thickness('e4')).toBeGreaterThan(thickness('d4'))
  })

  it('opens on the busiest line', () => {
    const vein = mainVein(layout)
    expect(vein && veinLine(vein).map(({ node }) => node.san)).toEqual(['e4', 'e5'])
  })

  it('stays on the page of a phone', () => {
    const phone = layoutVeins(fullStory.openings.white, { width: 390, height: 844, portrait: true })
    for (const { y } of phone.veins) {
      expect(y).toBeGreaterThan(0)
      expect(y).toBeLessThan(844)
    }
  })
})

describe('knightTour', () => {
  it('ranks the sixty-four squares', () => {
    const order = knightTour()
    expect(order).toHaveLength(64)
    expect(Math.min(...order)).toBe(0)
    expect(Math.max(...order)).toBeLessThan(64)
  })
})
