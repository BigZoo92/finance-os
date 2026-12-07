import { describe, expect, it } from 'vitest'
import {
  boardFromFen,
  curvePath,
  describePosition,
  formatClock,
  formatPercent,
  MISSING,
  normalize,
  playerCurve,
} from './view-model'
import { toQueryString, validateChessSearch } from './search'

describe('chess view model', () => {
  it('renders missing values as n.d., never as 0', () => {
    expect(formatPercent(null)).toBe(MISSING)
    expect(formatPercent(0)).toBe('0 %')
    expect(formatClock(null)).toBe(MISSING)
    expect(formatClock(125_000)).toBe('2:05')
    expect(formatClock(9_400)).toBe('9.4 s')
  })

  it('breaks the evaluation curve on missing points', () => {
    const path = curvePath(
      [
        { ply: 1, value: 0.5 },
        { ply: 2, value: null },
        { ply: 4, value: 1 },
      ],
      100,
      10
    )
    expect(path).toBe('M25.0 5.0 M100.0 0.0')
  })

  it('flips the curve for the black player', () => {
    expect(playerCurve([{ ply: 1, expectedScore: 0.8 }], 'black')[0]?.value).toBeCloseTo(0.2, 10)
    expect(playerCurve([{ ply: 1, expectedScore: null }], 'white')[0]?.value).toBeNull()
  })

  it('reads a FEN into 64 squares and describes it', () => {
    const squares = boardFromFen('k7/8/2K5/8/8/8/8/1Q6 w - - 0 1')
    expect(squares).toHaveLength(64)
    expect(squares[0]).toMatchObject({ square: 'a8', piece: 'k' })
    expect(squares.find(s => s.square === 'b1')?.piece).toBe('Q')
    expect(boardFromFen('8/8/8/8/8/8/8/8 w - - 0 1', true)[0]?.square).toBe('h1')
    expect(describePosition('k7/8/8/8/8/8/8/7K b - - 0 1')).toBe('Trait aux noirs. roi noir a8, roi blanc h1')
  })

  it('normalizes heat values', () => {
    expect(normalize([0, 2, 4])).toEqual([0, 0.5, 1])
    expect(normalize([0, 0])).toEqual([0, 0])
  })
})

describe('chess cross-filters', () => {
  it('keeps only known values', () => {
    expect(validateChessSearch({ timeClass: 'blitz', color: 'green', from: '2026-01-01', to: 'yesterday', piece: 'n' })).toEqual({
      timeClass: 'blitz',
      from: '2026-01-01',
      piece: 'n',
    })
    expect(toQueryString({ timeClass: 'rapid', color: 'black' })).toBe('?timeClass=rapid&color=black')
    expect(toQueryString({})).toBe('')
  })
})
