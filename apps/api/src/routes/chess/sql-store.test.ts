import { describe, expect, it } from 'bun:test'
import type { ChessGameRecord } from '@finance-os/chess/records'
import { PgDialect } from 'drizzle-orm/pg-core'
import { createChessSqlStore } from './sql-store'

const ADDRESS = 'https://www.chess.com/game/live/42'

const game: ChessGameRecord = {
  schemaVersion: 1,
  kind: 'game',
  index: 0,
  tags: {
    White: 'fixture',
    Black: 'other',
    Result: '1-0',
    Link: 'https://www.chess.com/game/live/00000000-0000-0000-0000-000000000000',
  },
  variant: 'standard',
  initialFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  initialPositionKey: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -',
  result: '1-0',
  termination: 'declared',
  repetitionPlies: [],
  timeControl: { baseSeconds: 180, incrementSeconds: 0, secondsPerMove: null, raw: '180' },
  warnings: [],
  plies: [],
}

/** Answers each statement by the first table name it reads, and records its parameters. */
const createExecutor = (answers: Record<string, Record<string, unknown>[]>) => {
  const dialect = new PgDialect()
  const params: unknown[][] = []
  return {
    params,
    execute: async (query: Parameters<PgDialect['sqlToQuery']>[0]) => {
      const statement = dialect.sqlToQuery(query)
      params.push(statement.params)
      const table = /(?:from|into) (\w+)/.exec(statement.sql)?.[1] ?? ''
      return answers[table] ?? []
    },
  }
}

describe('chess SQL store', () => {
  it('identifies a game by its Chess.com address, in one URL segment', async () => {
    const store = createChessSqlStore(
      createExecutor({
        chess_settings: [{ chesscom_username: 'fixture', timezone: 'Europe/Paris' }],
        chess_game: [{ source_game_id: ADDRESS, game, player_username: 'fixture', analysis: null }],
      })
    )
    const dataset = await store.loadOwnerDataset()
    expect(dataset?.views.map(view => view.id)).toEqual(['live-42'])
    expect(dataset?.views[0]?.source).toBe('chesscom')
  })

  it('finds the stored game from its public id when an analysis is asked', async () => {
    const executor = createExecutor({ chess_game: [{ id: 7 }], chess_analysis_job: [{ id: 3 }] })
    const result = await createChessSqlStore(executor).requestAnalysis('live-42', 'deep')
    expect(result).toEqual({ status: 'queued', jobId: '3' })
    expect(executor.params[0]).toEqual([ADDRESS])
  })
})
