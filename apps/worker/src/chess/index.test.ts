import { describe, expect, it } from 'bun:test'
import { startChessScheduler } from './index'

const noDb = {
  execute: () => {
    throw new Error('the database must not be touched while disabled')
  },
} as unknown as Parameters<typeof startChessScheduler>[0]['db']

describe('startChessScheduler kill switch', () => {
  it('stays off without CHESS_ANALYSIS_ENABLED even when both binaries exist', () => {
    const logs: string[] = []
    const scheduler = startChessScheduler({
      db: noDb,
      enabled: false,
      chessCoreBin: '/usr/local/bin/chess-core',
      enginePath: '/usr/local/bin/stockfish',
      log: event => logs.push(event.msg),
    })
    expect(scheduler).toBeNull()
    expect(logs).toEqual(['chess scheduler disabled: CHESS_ANALYSIS_ENABLED is off'])
  })

  it('stays off when enabled but a binary path is missing', () => {
    const logs: string[] = []
    const scheduler = startChessScheduler({
      db: noDb,
      enabled: true,
      chessCoreBin: '/usr/local/bin/chess-core',
      enginePath: undefined,
      log: event => logs.push(event.msg),
    })
    expect(scheduler).toBeNull()
    expect(logs).toEqual(['chess scheduler disabled: CHESS_CORE_BIN or CHESS_ENGINE_PATH not set'])
  })
})
