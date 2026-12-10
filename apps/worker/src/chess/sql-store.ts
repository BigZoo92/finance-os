import type { ChessGameRecord } from '@finance-os/chess/records'
import { type SQL, sql } from 'drizzle-orm'
import type { ChessJob, ChessWorkerStore } from './pipeline'

/** SQL adapter of the worker store (`chess_*` tables, `ingest_raw_document`). */

export interface SqlExecutor {
  execute(query: SQL): Promise<readonly Record<string, unknown>[]>
}

export const createChessWorkerSqlStore = (db: SqlExecutor): ChessWorkerStore => ({
  async playerUsername() {
    const row = (
      await db.execute(sql`select chesscom_username from chess_settings where id = 1`)
    )[0]
    return (row?.chesscom_username as string | null | undefined) ?? null
  },
  async unprocessedDocuments(limit) {
    const rows = await db.execute(sql`
      select id, payload from ingest_raw_document
      where provider = 'chesscom' and processed_at is null and http_status = 200
      order by fetched_at, id limit ${limit}`)
    return rows.map(row => ({ id: Number(row.id), payload: row.payload }))
  },
  async upsertGame(input) {
    const rows = await db.execute(sql`
      insert into chess_game (source, source_game_id, raw_document_id, player_username, played_at,
        time_class, result, termination, pgn_sha256, record)
      values ('chesscom', ${input.sourceGameId}, ${input.rawDocumentId}, ${input.playerUsername}, ${input.playedAt},
        ${input.timeClass}, ${input.record.result}, ${input.record.termination}, ${input.pgnSha256},
        ${JSON.stringify(input.record)}::jsonb)
      on conflict (source, source_game_id) do update set
        raw_document_id = excluded.raw_document_id, record = excluded.record, result = excluded.result,
        termination = excluded.termination, pgn_sha256 = excluded.pgn_sha256, updated_at = now()
      where chess_game.pgn_sha256 <> excluded.pgn_sha256
      returning id, (xmax = 0) as inserted`)
    const row = rows[0]
    if (!row) {
      const existing = (
        await db.execute(
          sql`select id from chess_game where source = 'chesscom' and source_game_id = ${input.sourceGameId}`
        )
      )[0]
      return { gameId: Number(existing?.id), changed: false }
    }
    const gameId = Number(row.id)
    await db.execute(sql`delete from chess_move where game_id = ${gameId}`)
    const record: ChessGameRecord = input.record
    for (const ply of record.plies) {
      await db.execute(
        sql`insert into chess_position (position_key) values (${ply.positionKey}) on conflict do nothing`
      )
      await db.execute(sql`insert into chess_move (game_id, ply, san, uci, position_key, clock_ms)
        values (${gameId}, ${ply.ply}, ${ply.san}, ${ply.uci}, ${ply.positionKey}, ${ply.clockMs})`)
    }
    return { gameId, changed: true }
  },
  async markProcessed(documentId) {
    await db.execute(
      sql`update ingest_raw_document set processed_at = now() where id = ${documentId}`
    )
  },
  async enqueue(gameId, depth, priority) {
    await db.execute(sql`insert into chess_analysis_job (game_id, depth, priority) values (${gameId}, ${depth}, ${priority})
      on conflict (game_id, depth) where status in ('queued', 'running') do nothing`)
  },
  async requeueRunning() {
    const rows =
      await db.execute(sql`update chess_analysis_job set status = 'queued', started_at = null
      where status = 'running' returning id`)
    return rows.length
  },
  async claimNextJob() {
    const rows = await db.execute(sql`
      update chess_analysis_job j set status = 'running', started_at = now(), attempts = j.attempts + 1
      where j.id = (
        select id from chess_analysis_job where status = 'queued'
        order by priority desc, created_at, id limit 1 for update skip locked
      )
      returning j.id, j.game_id, j.depth, j.attempts - 1 as attempts,
        (select record from chess_game g where g.id = j.game_id) as record`)
    const row = rows[0]
    if (!row) return null
    const job: ChessJob = {
      id: Number(row.id),
      gameId: Number(row.game_id),
      depth: row.depth === 'deep' ? 'deep' : 'fast',
      attempts: Number(row.attempts),
      record: row.record as ChessGameRecord,
    }
    return job
  },
  async isCancelled(jobId) {
    const row = (
      await db.execute(sql`select status from chess_analysis_job where id = ${jobId}`)
    )[0]
    return row?.status === 'cancelled'
  },
  async completeJob(jobId, analysis) {
    await db.execute(sql`
      insert into chess_analysis (game_id, engine_name, plan_key, record)
      select game_id, ${analysis.engineName}, ${analysis.planKey}, ${JSON.stringify(analysis.record)}::jsonb
      from chess_analysis_job where id = ${jobId}
      on conflict (game_id, engine_name, plan_key) do update set record = excluded.record, analyzed_at = now()`)
    await db.execute(
      sql`update chess_analysis_job set status = 'done', finished_at = now(), error_code = null where id = ${jobId}`
    )
  },
  async failJob(jobId, errorCode, retry) {
    await db.execute(sql`update chess_analysis_job set status = ${retry ? 'queued' : 'failed'},
      error_code = ${errorCode}, finished_at = case when ${retry} then null else now() end where id = ${jobId}`)
  },
})
