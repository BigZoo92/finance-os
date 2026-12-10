import { z } from 'zod'

/**
 * BigZoo-OS CHESS LAB worker environment. Analysis runs only when
 * `CHESS_ANALYSIS_ENABLED` is true (kill switch, default off) and both paths are
 * set; otherwise the chess scheduler stays disabled and the worker boots normally,
 * even in the worker image that ships both binaries. Stockfish (GPL-3.0) runs as a
 * separate process, never linked.
 */
export const chessWorkerEnvShape = {
  CHESS_ANALYSIS_ENABLED: z
    .string()
    .optional()
    .transform(value => ['1', 'true', 'yes', 'on'].includes((value ?? '').trim().toLowerCase())),
  /** Release binary of crates/chess-core (PGN parsing and UCI orchestration). */
  CHESS_CORE_BIN: z.string().trim().min(1).optional(),
  /** Stockfish executable used by chess-core for completed-game analysis. */
  CHESS_ENGINE_PATH: z.string().trim().min(1).optional(),
}
