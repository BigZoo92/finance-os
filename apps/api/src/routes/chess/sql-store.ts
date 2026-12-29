import {
  buildGameView,
  type CardState,
  type ChessDataset,
  chessComGameUrl,
} from '@finance-os/chess'
import type { ChessAnalysisRecord, ChessGameRecord } from '@finance-os/chess/records'
import { type SQL, sql } from 'drizzle-orm'
import type { ChessJournalEntryView, ChessOwnerStore, ChessSettingsView } from './store'

/**
 * SQL adapter of the owner store over the `chess_*` tables
 * (`packages/db/src/schema/chess.ts`) and `ingest_target` (contract §6).
 * Raw parameterized SQL keeps this module independent of the schema barrel export.
 */

export interface SqlExecutor {
  execute(query: SQL): Promise<readonly Record<string, unknown>[]>
}

/** The PGN `Link` carries an internal id of Chess.com: the stored address is the one that opens. */
const toGame = (row: Record<string, unknown>): ChessGameRecord => {
  const game = row.game as ChessGameRecord
  return { ...game, tags: { ...game.tags, Link: String(row.source_game_id) } }
}

const iso = (value: unknown): string | null =>
  value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : null

const toSettings = (row: Record<string, unknown> | undefined): ChessSettingsView => ({
  chesscomUsername: (row?.chesscom_username as string | null | undefined) ?? null,
  syncEnabled: row?.sync_enabled === true,
  publicationEnabled: row?.publication_enabled === true,
  timezone: (row?.timezone as string | undefined) ?? 'UTC',
  updatedAt: iso(row?.updated_at),
})

const toJournal = (row: Record<string, unknown>): ChessJournalEntryView => ({
  id: String(row.id),
  entryDate: iso(row.entry_date)?.slice(0, 10) ?? '',
  gameId: (row.game_source_id as string | null) ?? null,
  note: typeof row.note === 'string' ? row.note : '',
  tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
  createdAt: iso(row.created_at) ?? '',
})

export const createChessSqlStore = (db: SqlExecutor): ChessOwnerStore => {
  const loadDataset = async (publishedOnly: boolean): Promise<ChessDataset | null> => {
    const settings = toSettings(
      (await db.execute(sql`select * from chess_settings where id = 1`))[0]
    )
    if (publishedOnly && !settings.publicationEnabled) return null
    const rows = await db.execute(sql`
      select g.source_game_id, g.record as game, g.player_username, a.record as analysis
      from chess_game g
      left join lateral (
        select record from chess_analysis where game_id = g.id order by analyzed_at desc limit 1
      ) a on true
      order by g.played_at nulls last, g.id`)
    if (rows.length === 0) return null
    const views = rows.map(row =>
      buildGameView({
        game: toGame(row),
        analysis: (row.analysis as ChessAnalysisRecord | null) ?? null,
        player:
          typeof row.player_username === 'string'
            ? row.player_username
            : (settings.chesscomUsername ?? ''),
      })
    )
    return {
      provenance: publishedOnly ? 'published' : 'private',
      player: settings.chesscomUsername ?? '',
      generatedAt:
        views
          .map(v => v.playedAt ?? '')
          .sort()
          .at(-1) ?? new Date(0).toISOString(),
      views,
      timezone: settings.timezone,
    }
  }

  return {
    async getSettings() {
      return toSettings((await db.execute(sql`select * from chess_settings where id = 1`))[0])
    },
    async saveSettings(input) {
      const username = input.chesscomUsername?.toLowerCase() ?? null
      const rows = await db.execute(sql`
        insert into chess_settings (id, chesscom_username, sync_enabled, timezone, updated_at)
        values (1, ${username}, ${input.syncEnabled}, ${input.timezone}, now())
        on conflict (id) do update set chesscom_username = excluded.chesscom_username,
          sync_enabled = excluded.sync_enabled, timezone = excluded.timezone, updated_at = now()
        returning *`)
      // Collector target (public identifier only). Other usernames are disabled, not deleted.
      await db.execute(sql`update ingest_target set enabled = false, updated_at = now()
        where provider = 'chesscom' and target_key <> coalesce(${username}, '')`)
      if (username) {
        await db.execute(sql`
          insert into ingest_target (provider, target_key, config, enabled, updated_at)
          values ('chesscom', ${username}, ${JSON.stringify({ username })}::jsonb, ${input.syncEnabled}, now())
          on conflict (provider, target_key) do update set enabled = excluded.enabled, updated_at = now()`)
      }
      return toSettings(rows[0])
    },
    async setPublication(enabled) {
      const rows = await db.execute(sql`
        insert into chess_settings (id, publication_enabled, updated_at) values (1, ${enabled}, now())
        on conflict (id) do update set publication_enabled = excluded.publication_enabled, updated_at = now()
        returning *`)
      return toSettings(rows[0])
    },
    async publishedVersion() {
      const row = (
        await db.execute(sql`
          select s.publication_enabled, s.chesscom_username, s.updated_at::text as settings_at,
            (select count(*)::text || ':' || coalesce(max(updated_at)::text, '') from chess_game) as games,
            (select count(*)::text || ':' || coalesce(max(analyzed_at)::text, '') from chess_analysis) as analyses
          from chess_settings s where s.id = 1`)
      )[0]
      if (row?.publication_enabled !== true) return null
      return [row.chesscom_username, row.settings_at, row.games, row.analyses].map(String).join('|')
    },
    loadPublishedDataset: () => loadDataset(true),
    loadOwnerDataset: () => loadDataset(false),
    async listJournal() {
      const rows = await db.execute(
        sql`select * from chess_journal_entry order by entry_date desc, id desc limit 200`
      )
      return rows.map(toJournal)
    },
    async addJournal(input) {
      const rows = await db.execute(sql`
        insert into chess_journal_entry (entry_date, game_source_id, note, tags)
        values (${input.entryDate}, ${input.gameId}, ${input.note}, ${JSON.stringify(input.tags)}::jsonb)
        returning *`)
      const row = rows[0]
      if (!row) throw new Error('journal insert returned no row')
      return toJournal(row)
    },
    async deleteJournal(id) {
      if (!/^\d+$/.test(id)) return false
      const rows = await db.execute(
        sql`delete from chess_journal_entry where id = ${Number(id)} returning id`
      )
      return rows.length > 0
    },
    async listTrainingCards() {
      const rows = await db.execute(sql`select state from chess_training_card`)
      return rows.map(row => row.state as CardState)
    },
    async saveTrainingCard(card) {
      await db.execute(sql`
        insert into chess_training_card (exercise_id, state, due_on, updated_at)
        values (${card.exerciseId}, ${JSON.stringify(card)}::jsonb, ${card.dueOn}, now())
        on conflict (exercise_id) do update set state = excluded.state, due_on = excluded.due_on, updated_at = now()`)
    },
    async requestAnalysis(gameId, depth) {
      // Games are stored under their Chess.com address.
      const sourceId = chessComGameUrl(gameId) ?? gameId
      const game = (
        await db.execute(sql`select id from chess_game where source_game_id = ${sourceId}`)
      )[0]
      if (!game) return { status: 'game_not_found' }
      const inserted = await db.execute(sql`
        insert into chess_analysis_job (game_id, depth, priority, requested_by)
        values (${game.id}, ${depth}, 100, 'owner')
        on conflict (game_id, depth) where status in ('queued', 'running') do nothing
        returning id`)
      if (inserted[0]) return { status: 'queued', jobId: String(inserted[0].id) }
      const open = await db.execute(sql`select id from chess_analysis_job
        where game_id = ${game.id} and depth = ${depth} and status in ('queued', 'running')`)
      return { status: 'already_queued', jobId: open[0] ? String(Number(open[0].id)) : '' }
    },
  }
}
