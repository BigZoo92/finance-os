import type { CardState, ChessDataset } from '@finance-os/chess'
import type { ChessJournalInput, ChessSettingsInput } from '@finance-os/chess/contracts'

/**
 * Owner-side storage port of the chess routes. The SQL adapter lives in
 * `sql-store.ts`; tests use an in-memory implementation. Everything returned here
 * except `loadPublishedDataset` is owner-private.
 */

export interface ChessSettingsView {
  readonly chesscomUsername: string | null
  readonly syncEnabled: boolean
  readonly publicationEnabled: boolean
  readonly timezone: string
  readonly updatedAt: string | null
}

export interface ChessJournalEntryView {
  readonly id: string
  readonly entryDate: string
  readonly gameId: string | null
  readonly note: string
  readonly tags: readonly string[]
  readonly createdAt: string
}

export type AnalysisRequestResult =
  | { readonly status: 'queued'; readonly jobId: string }
  | { readonly status: 'already_queued'; readonly jobId: string }
  | { readonly status: 'game_not_found' }

export interface ChessOwnerStore {
  getSettings(): Promise<ChessSettingsView>
  /** Saves settings and mirrors the Chess.com target into `ingest_target` (collector input). */
  saveSettings(input: ChessSettingsInput): Promise<ChessSettingsView>
  setPublication(enabled: boolean): Promise<ChessSettingsView>
  /**
   * Cheap fingerprint of the published dataset (publication flag, game and analysis
   * counts and latest timestamps), or null when publication is off. The routes reload
   * `loadPublishedDataset` only when it changes.
   */
  publishedVersion(): Promise<string | null>
  /** Published owner data, or null when publication is off or nothing is stored. */
  loadPublishedDataset(): Promise<ChessDataset | null>
  /** All owner games (private scope), or null when nothing is stored. */
  loadOwnerDataset(): Promise<ChessDataset | null>
  listJournal(): Promise<readonly ChessJournalEntryView[]>
  addJournal(input: ChessJournalInput): Promise<ChessJournalEntryView>
  deleteJournal(id: string): Promise<boolean>
  listTrainingCards(): Promise<readonly CardState[]>
  saveTrainingCard(card: CardState): Promise<void>
  /** Queues analysis of a stored, completed game. Never takes a position. */
  requestAnalysis(gameId: string, depth: 'fast' | 'deep'): Promise<AnalysisRequestResult>
}
