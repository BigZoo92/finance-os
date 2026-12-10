import { describe, expect, it } from 'bun:test'
import type { MoveView } from './game-view'
import { classifyMotif } from './museum'

const move = (overrides: Partial<MoveView>): MoveView => ({
  ply: 20,
  color: 'white',
  isPlayer: true,
  san: 'Kf1',
  uci: 'e2f1',
  from: 'e2',
  to: 'f1',
  piece: 'k',
  capture: null,
  check: false,
  castle: null,
  promotion: null,
  fenBefore: '',
  fen: '',
  positionKey: '',
  clockMs: null,
  spentMs: null,
  evalBefore: { cp: 0 },
  evalAfter: { cp: -400 },
  esBefore: 0.5,
  esAfter: 0.2,
  esLoss: 0.3,
  cpLoss: 400,
  accuracy: 22,
  moveClass: 'blunder',
  bestUci: null,
  bestSan: null,
  bestLineSan: [],
  missedMate: false,
  missedTactic: false,
  alternatives: [],
  features: null,
  featuresBefore: null,
  ...overrides,
})

describe('Blunder Museum motifs', () => {
  it('detects a knight fork of king and rook', () => {
    const blunder = move({ fen: 'r3k3/8/8/8/1n6/8/8/R3K3 b - - 0 1' })
    const reply = move({
      color: 'black',
      isPlayer: false,
      bestUci: 'b4c2',
      bestSan: 'Nc2+',
      bestLineSan: ['Nc2+'],
    })
    expect(classifyMotif(blunder, reply)).toBe('fork')
  })

  it('detects a hanging piece', () => {
    const blunder = move({ fen: '3qk3/8/8/8/3N4/8/8/4K3 b - - 0 1' })
    const reply = move({
      color: 'black',
      isPlayer: false,
      bestUci: 'd8d4',
      bestSan: 'Qxd4',
      bestLineSan: ['Qxd4'],
    })
    expect(classifyMotif(blunder, reply)).toBe('hanging_piece')
  })

  it('detects a back-rank mate threat', () => {
    const blunder = move({
      fen: '3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1',
      evalAfter: { mate: -2 },
    })
    const reply = move({
      color: 'black',
      isPlayer: false,
      bestUci: 'd8d1',
      bestSan: 'Rd1#',
      bestLineSan: ['Rd1#'],
    })
    expect(classifyMotif(blunder, reply)).toBe('back_rank')
  })

  it('reports a missed mate first', () => {
    expect(classifyMotif(move({ missedMate: true }), undefined)).toBe('missed_mate')
  })
})
