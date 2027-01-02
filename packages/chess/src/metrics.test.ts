import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import type { ChessAnalysisRecord, ChessGameRecord } from './contracts/records'
import {
  averageCpLoss,
  buildGameView,
  classifyLoss,
  gameAccuracy,
  moveAccuracy,
  timeClassOf,
} from './game-view'
import { cappedCp, expectedScore, formatScore, forSide } from './score'

const contracts = new URL('../../../contracts/fixtures/', import.meta.url)
const records = readFileSync(new URL('chess-game/rules.jsonl', contracts), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map(line => JSON.parse(line))
const games = records.filter((r): r is ChessGameRecord => r.kind === 'game')
const scholar = games[0] as ChessGameRecord
const analysis = JSON.parse(
  readFileSync(new URL('chess-analysis/scholars-mate.stockfish.jsonl', contracts), 'utf8').trim()
) as ChessAnalysisRecord

describe('score perspective (contract §7)', () => {
  it('flips centipawns and mates for Black', () => {
    expect(forSide({ cp: 120 }, 'black')).toEqual({ cp: -120 })
    expect(forSide({ mate: 3 }, 'black')).toEqual({ mate: -3 })
    expect(forSide({ mate: -2 }, 'white')).toEqual({ mate: -2 })
  })

  it('maps scores to expected score with known values', () => {
    expect(expectedScore({ cp: 0 })).toBe(0.5)
    expect(expectedScore({ mate: 5 })).toBe(1)
    expect(expectedScore({ mate: -1 })).toBe(0)
    // 1 / (1 + e^-0.368208) for +100 cp.
    expect(expectedScore({ cp: 100 })).toBeCloseTo(0.59103, 4)
    expect(expectedScore({ cp: -100 })).toBeCloseTo(1 - 0.59103, 4)
  })

  it('caps centipawns and formats mates in moves', () => {
    expect(cappedCp({ cp: 4000 })).toBe(1000)
    expect(cappedCp({ mate: -4 })).toBe(-1000)
    expect(formatScore({ mate: 3 })).toBe('#2')
    expect(formatScore({ mate: -2 })).toBe('#-1')
    expect(formatScore({ cp: -40 })).toBe('-0.40')
  })
})

describe('move classification and accuracy', () => {
  it('uses fixed thresholds on expected-score loss', () => {
    expect(classifyLoss(0.01)).toBe('excellent')
    expect(classifyLoss(0.04)).toBe('good')
    expect(classifyLoss(0.09)).toBe('inaccuracy')
    expect(classifyLoss(0.15)).toBe('mistake')
    expect(classifyLoss(0.3)).toBe('blunder')
    expect(moveAccuracy(0)).toBe(100)
    expect(moveAccuracy(0.2)).toBeCloseTo(100 * Math.exp(-1), 6)
  })
})

describe('buildGameView on the shared fixtures', () => {
  const view = buildGameView({ game: scholar, analysis, player: 'fixture_black' })

  it('takes the player perspective and keeps the outcome', () => {
    expect(view.playerColor).toBe('black')
    expect(view.outcome).toBe('loss')
    expect(view.timeClass).toBe('blitz')
    expect(view.analysis.engine).toBe('Stockfish 19')
    expect(view.analysis.coverage).toBe(1)
  })

  it('derives thinking time from clocks and the increment', () => {
    // 180 s base, 2 s increment, first clock 3:01.5 -> 180000 - 181500 + 2000 = 500 ms.
    expect(view.moves[0]?.spentMs).toBe(500)
    // Black's first clock is 3:00.9 -> 180000 - 180900 + 2000 = 1100 ms.
    expect(view.moves[1]?.spentMs).toBe(1100)
    // 3...Nf6 at 2:40 after 2:58.2 -> 178200 - 160000 + 2000 = 20200 ms.
    expect(view.moves[5]?.spentMs).toBe(20200)
  })

  it('flags the losing blunder before mate', () => {
    const blunder = view.moves[5]
    expect(blunder?.san).toBe('Nf6')
    expect(blunder?.moveClass).toBe('blunder')
    expect(blunder?.esAfter).toBe(0)
    expect(gameAccuracy(view)).not.toBeNull()
    expect(averageCpLoss(view)).toBeGreaterThan(0)
  })

  it('keeps missing clocks and missing analysis as null', () => {
    const noClock = games.find(
      g => g.tags.Event === 'Resignation without clocks'
    ) as ChessGameRecord
    const plain = buildGameView({ game: noClock, player: 'fixture_black' })
    expect(plain.moves.every(m => m.clockMs === null && m.spentMs === null)).toBe(true)
    expect(plain.moves.every(m => m.esLoss === null && m.accuracy === null)).toBe(true)
    expect(gameAccuracy(plain)).toBeNull()
    expect(plain.analysis.coverage).toBe(0)
    expect(timeClassOf(noClock)).toBe('unknown')
    const daily = games.find(g => g.tags.Event === 'Threefold repetition') as ChessGameRecord
    expect(timeClassOf(daily)).toBe('daily')
  })
})
