import { z } from 'zod'

/**
 * BigZoo-OS CHESS LAB worker environment. Both paths are optional: without them
 * the chess scheduler stays disabled and the worker boots normally. Stockfish
 * (GPL-3.0) runs as a separate process, never linked.
 */
export const chessWorkerEnvShape = {
  /** Release binary of crates/chess-core (PGN parsing and UCI orchestration). */
  CHESS_CORE_BIN: z.string().trim().min(1).optional(),
  /** Stockfish executable used by chess-core for completed-game analysis. */
  CHESS_ENGINE_PATH: z.string().trim().min(1).optional(),
}
