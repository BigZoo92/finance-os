import { describe, expect, it } from 'vitest'
import {
  findMate,
  isDarkSquare,
  materialBalance,
  parseFen,
  playMove,
  plyBefore,
  START_POSITION,
  squareIndex,
  squareName,
} from './board'
import { balanceOutline } from './replay'

const at = (position: readonly string[], square: string) => position[squareIndex(square)]

describe('board', () => {
  it('places a FEN on the squares', () => {
    const position = parseFen('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1')
    expect(position).toHaveLength(64)
    expect(at(position, 'g8')).toBe('k')
    expect(at(position, 'a1')).toBe('R')
    expect(at(position, 'e4')).toBe('')
    expect(squareName(squareIndex('c6'))).toBe('c6')
    expect(isDarkSquare(squareIndex('a1'))).toBe(true)
    expect(isDarkSquare(squareIndex('h1'))).toBe(false)
  })

  it('plays castling, en passant and promotion', () => {
    const castled = playMove(parseFen('4k3/8/8/8/8/8/8/4K2R'), 'e1g1')
    expect([at(castled, 'g1'), at(castled, 'f1'), at(castled, 'h1')]).toEqual(['K', 'R', ''])
    const taken = playMove(parseFen('4k3/8/8/3pP3/8/8/8/4K3'), 'e5d6')
    expect([at(taken, 'd6'), at(taken, 'd5')]).toEqual(['P', ''])
    expect(at(playMove(parseFen('8/P7/8/8/8/8/8/8'), 'a7a8q'), 'a8')).toBe('Q')
  })

  it('counts the material of a side', () => {
    expect(materialBalance(START_POSITION, 'white')).toBe(0)
    const position = parseFen('6k1/5ppp/8/8/8/8/5PPP/R5K1')
    expect(materialBalance(position, 'white')).toBe(5)
    expect(materialBalance(position, 'black')).toBe(-5)
  })

  it('recognises a mate in one, whatever the promotion', () => {
    const mates = [{ uci: 'a1a8' }, { uci: 'b7b8q' }]
    expect(findMate(mates, squareIndex('a1'), squareIndex('a8'))).toEqual({ uci: 'a1a8' })
    expect(findMate(mates, squareIndex('b7'), squareIndex('b8'))).toEqual({ uci: 'b7b8q' })
    expect(findMate(mates, squareIndex('a1'), squareIndex('a7'))).toBeNull()
  })

  it('finds the half-move before a full move', () => {
    expect(plyBefore(1, 'white')).toBe(0)
    expect(plyBefore(26, 'white')).toBe(50)
    expect(plyBefore(26, 'black')).toBe(51)
  })
})

describe('balanceOutline', () => {
  it('closes on the middle line and stays inside the drawing', () => {
    expect(balanceOutline([0, 40, -40], 100, 20)).toBe('0,10 0.0,10.0 50.0,0.0 100.0,20.0 100,10')
  })
})
