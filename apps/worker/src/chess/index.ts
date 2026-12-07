import { Effect } from 'effect'
import { ChessCoreRunnerLive } from './chess-core-runner'
import { chessTick, defaultChessWorkerConfig, resumeChessQueue } from './pipeline'
import type { ChessTickResult } from './pipeline'
import { createChessWorkerSqlStore, type SqlExecutor } from './sql-store'

export { createChessWorkerSqlStore } from './sql-store'
export * from './pipeline'

/** Outcome of one scheduled tick, handed to the reliability reporter. */
export type ChessTickOutcome =
  | { readonly status: 'ok'; readonly result: ChessTickResult; readonly durationMs: number }
  | { readonly status: 'error'; readonly durationMs: number }

/**
 * Chess scheduler entry point, registered by the lead in `apps/worker/src/index.ts`.
 * Disabled (returns null) unless `CHESS_ANALYSIS_ENABLED` is true (kill switch, default off)
 * and both binaries are configured: `CHESS_CORE_BIN` (the Rust CLI) and
 * `CHESS_ENGINE_PATH` (Stockfish). A tick never overlaps the previous one, runs at most
 * `tickBudgetMs` of analysis and uses one engine thread.
 */
export const startChessScheduler = ({
  db,
  enabled,
  chessCoreBin,
  enginePath,
  intervalMs = 5 * 60_000,
  log,
  onTick,
}: {
  readonly db: SqlExecutor
  readonly enabled: boolean
  readonly chessCoreBin: string | undefined
  readonly enginePath: string | undefined
  readonly intervalMs?: number
  readonly log: (event: {
    level: 'info' | 'warn' | 'error'
    msg: string
    [key: string]: unknown
  }) => void
  readonly onTick?: (outcome: ChessTickOutcome) => void
}) => {
  if (!enabled) {
    log({ level: 'info', msg: 'chess scheduler disabled: CHESS_ANALYSIS_ENABLED is off' })
    return null
  }
  if (!chessCoreBin || !enginePath) {
    log({
      level: 'info',
      msg: 'chess scheduler disabled: CHESS_CORE_BIN or CHESS_ENGINE_PATH not set',
    })
    return null
  }
  const store = createChessWorkerSqlStore(db)
  const config = defaultChessWorkerConfig(enginePath)
  const layer = ChessCoreRunnerLive(chessCoreBin)
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    const startedAt = Date.now()
    try {
      const result = await Effect.runPromise(chessTick(store, config).pipe(Effect.provide(layer)))
      onTick?.({ status: 'ok', result, durationMs: Date.now() - startedAt })
      log({
        level: 'info',
        msg: 'chess tick',
        documents: result.normalized.documents,
        games: result.normalized.games,
        analyses: result.analyses.length,
      })
    } catch (error) {
      log({
        level: 'warn',
        msg: 'chess tick failed',
        errName: error instanceof Error ? error.name : 'unknown',
      })
      onTick?.({ status: 'error', durationMs: Date.now() - startedAt })
    } finally {
      running = false
    }
  }
  void Effect.runPromise(resumeChessQueue(store)).catch(() => undefined)
  const timer = setInterval(() => void tick(), intervalMs)
  return { tick, stop: () => clearInterval(timer) }
}
