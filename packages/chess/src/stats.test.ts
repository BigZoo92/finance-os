import { describe, expect, it } from 'bun:test'
import {
  benjaminiHochberg,
  compareMeans,
  correlation,
  mean,
  median,
  normalCdf,
  stdDev,
  wilsonInterval,
} from './stats'
import { newCard, nextDifficulty, review } from './training'
import { distance, nearestTwins, type TwinEntry } from './twin'

describe('statistics on known-truth data', () => {
  it('computes moments', () => {
    expect(mean([2, 4, 4, 4, 5, 5, 7, 9])).toBe(5)
    // Sample standard deviation of the classic example: sqrt(32/7).
    expect(stdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(Math.sqrt(32 / 7), 10)
    expect(median([5, 1, 3])).toBe(3)
    expect(median([])).toBeNull()
    expect(mean([])).toBeNull()
  })

  it('matches the normal CDF', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7)
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3)
  })

  it('compares two samples with Welch and Hedges g', () => {
    const a = [10, 12, 11, 13, 12, 11]
    const b = [8, 9, 7, 8, 9, 8]
    const result = compareMeans(a, b)
    expect(result?.difference).toBeCloseTo(11.5 - 8.1666667, 5)
    expect(result?.effectSize ?? 0).toBeGreaterThan(2)
    expect(result?.pValue ?? 1).toBeLessThan(0.001)
    expect(compareMeans([1], [2, 3])).toBeNull()
  })

  it('applies Benjamini-Hochberg like the reference example', () => {
    // p = [0.01, 0.04, 0.03, 0.005], m = 4 -> sorted 0.005, 0.01, 0.03, 0.04 -> 0.02, 0.02, 0.04, 0.04.
    const adjusted = benjaminiHochberg([0.01, 0.04, 0.03, 0.005])
    expect(adjusted.map(v => Number(v.toFixed(4)))).toEqual([0.02, 0.04, 0.04, 0.02])
  })

  it('computes Wilson intervals and correlation', () => {
    const interval = wilsonInterval(5, 10)
    expect(interval?.low).toBeCloseTo(0.2366, 3)
    expect(interval?.high).toBeCloseTo(0.7634, 3)
    expect(correlation([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1, 10)
    expect(correlation([1, 1, 1], [1, 2, 3])).toBeNull()
  })
})

describe('SM-2 scheduling', () => {
  it('follows the 1, 6, I x EF intervals and resets on failure', () => {
    let card = newCard('x', '2026-01-01')
    card = review(card, 5, '2026-01-01')
    expect(card.intervalDays).toBe(1)
    expect(card.easiness).toBeCloseTo(2.6, 10)
    card = review(card, 4, '2026-01-02')
    expect(card.intervalDays).toBe(6)
    expect(card.dueOn).toBe('2026-01-08')
    card = review(card, 4, '2026-01-08')
    expect(card.intervalDays).toBe(Math.round(6 * 2.6))
    expect(card.masteredOn).toBe('2026-01-08')
    card = review(card, 1, '2026-01-24')
    expect(card.repetitions).toBe(0)
    expect(card.intervalDays).toBe(1)
    expect(card.masteredOn).toBe('2026-01-08')
  })

  it('adapts difficulty towards a 70 % success rate', () => {
    expect(nextDifficulty([5, 5, 5, 5, 5, 5], 2)).toBe(3)
    expect(nextDifficulty([1, 1, 2, 1, 5], 3)).toBe(2)
    expect(nextDifficulty([5, 5], 3)).toBe(3)
  })
})

describe('Chess Twin exact kNN', () => {
  const entry = (gameId: string, ply: number, vector: number[]): TwinEntry => ({
    gameId,
    ply,
    fen: '',
    vector,
    esLoss: null,
    san: '',
  })

  it('returns neighbours by Euclidean distance, excluding the query game', () => {
    const index = [
      entry('a', 1, [0, 0]),
      entry('b', 1, [3, 4]),
      entry('c', 1, [1, 0]),
      entry('q', 2, [0, 0]),
    ]
    const query = entry('q', 1, [0, 0])
    expect(distance([0, 0], [3, 4])).toBe(5)
    expect(nearestTwins(index, query, 2).map(n => n.entry.gameId)).toEqual(['a', 'c'])
  })
})
