import type { ChessGameRecord } from '@finance-os/chess/records'
import { Duration, Effect } from 'effect'
import { ChessCoreRunner } from './chess-core-runner'
import { extractArchiveGames, parseJsonLines, pgnSha256 } from './normalize'

/**
 * CHESS LAB worker pipeline.
 *
 * 1. Normalize: unprocessed `ingest_raw_document` rows of provider `chesscom` are
 *    parsed by `chess-core parse --features`, upserted idempotently by game URL and
 *    PGN hash, and the document is marked processed. A new game queues a low
 *    priority fast analysis.
 * 2. Analyze: jobs run one at a time (one engine, one thread), highest priority
 *    first, each with a wall-clock budget; a tick stops when its CPU budget is spent
 *    so Finance jobs are never starved. Running jobs found at start are re-queued
 *    (resume). A failed job is retried up to `maxAttempts`.
 */

export interface RawChessDocument {
  readonly id: number
  readonly payload: unknown
}

export interface ChessJob {
  readonly id: number
  readonly gameId: number
  readonly depth: 'fast' | 'deep'
  readonly attempts: number
  readonly record: ChessGameRecord
}

export interface ChessWorkerStore {
  readonly playerUsername: () => Promise<string | null>
  readonly unprocessedDocuments: (limit: number) => Promise<readonly RawChessDocument[]>
  /** Returns the game id and whether it was inserted or its PGN changed. */
  readonly upsertGame: (input: {
    readonly sourceGameId: string
    readonly rawDocumentId: number
    readonly playerUsername: string
    readonly playedAt: string | null
    readonly timeClass: string
    readonly pgnSha256: string
    readonly record: ChessGameRecord
  }) => Promise<{ readonly gameId: number; readonly changed: boolean }>
  readonly markProcessed: (documentId: number) => Promise<void>
  readonly enqueue: (gameId: number, depth: 'fast' | 'deep', priority: number) => Promise<void>
  readonly requeueRunning: () => Promise<number>
  /** Atomically moves the best queued job to `running` (null when the queue is empty). */
  readonly claimNextJob: () => Promise<ChessJob | null>
  readonly isCancelled: (jobId: number) => Promise<boolean>
  readonly completeJob: (
    jobId: number,
    analysis: { engineName: string; planKey: string; record: unknown }
  ) => Promise<void>
  readonly failJob: (jobId: number, errorCode: string, retry: boolean) => Promise<void>
}

export interface ChessWorkerConfig {
  readonly enginePath: string
  readonly threads: number
  readonly hashMb: number
  readonly fastNodes: number
  readonly deepNodes: number
  readonly jobTimeout: Duration.DurationInput
  /** Wall-clock budget of analysis work per tick. */
  readonly tickBudgetMs: number
  readonly maxAttempts: number
}

export const defaultChessWorkerConfig = (enginePath: string): ChessWorkerConfig => ({
  enginePath,
  threads: 1,
  hashMb: 16,
  fastNodes: 120_000,
  deepNodes: 800_000,
  jobTimeout: Duration.minutes(5),
  tickBudgetMs: 60_000,
  maxAttempts: 3,
})

const planKey = (config: ChessWorkerConfig, depth: 'fast' | 'deep') =>
  depth === 'fast'
    ? `fast=nodes:${config.fastNodes}`
    : `fast=nodes:${config.fastNodes}|deep=nodes:${config.deepNodes}x3`

export const normalizeDocuments = (store: ChessWorkerStore, limit = 20) =>
  Effect.gen(function* () {
    const runner = yield* ChessCoreRunner
    const username = yield* Effect.promise(() => store.playerUsername())
    if (!username) return { documents: 0, games: 0, skipped: 0 }
    const documents = yield* Effect.promise(() => store.unprocessedDocuments(limit))
    let games = 0
    let skipped = 0
    for (const document of documents) {
      const archive = extractArchiveGames(document.payload)
      skipped += archive.skipped
      if (archive.games.length > 0) {
        const output = yield* runner.run(
          ['parse', '--features'],
          archive.games.map(g => g.pgn).join('\n\n'),
          Duration.seconds(60)
        )
        let records = parseJsonLines<ChessGameRecord | { kind: 'error' }>(output)
        if (records.length !== archive.games.length) {
          // A malformed PGN merged or split chunks: parse game by game to keep the mapping exact.
          records = []
          for (const game of archive.games) {
            const single = yield* runner.run(
              ['parse', '--features'],
              game.pgn,
              Duration.seconds(10)
            )
            records.push(
              parseJsonLines<ChessGameRecord | { kind: 'error' }>(single)[0] ?? { kind: 'error' }
            )
          }
        }
        for (const [index, game] of archive.games.entries()) {
          const record = records[index]
          if (!record || record.kind !== 'game') {
            skipped += 1
            continue
          }
          const result = yield* Effect.promise(() =>
            store.upsertGame({
              sourceGameId: game.url,
              rawDocumentId: document.id,
              playerUsername: username,
              playedAt: game.endTime === null ? null : new Date(game.endTime * 1000).toISOString(),
              timeClass: game.timeClass,
              pgnSha256: pgnSha256(game.pgn),
              record: { ...record, index: 0 },
            })
          )
          if (result.changed) {
            games += 1
            yield* Effect.promise(() => store.enqueue(result.gameId, 'fast', 10))
          }
        }
      }
      yield* Effect.promise(() => store.markProcessed(document.id))
    }
    return { documents: documents.length, games, skipped }
  })

/** One analysis attempt; a failure carries the stable code stored on the job. */
export type AnalysisAttempt =
  | { readonly status: 'idle' | 'cancelled' | 'done' }
  | { readonly status: 'failed'; readonly code: string }

const analyzeNextAttempt = (store: ChessWorkerStore, config: ChessWorkerConfig) =>
  Effect.gen(function* () {
    const runner = yield* ChessCoreRunner
    const job = yield* Effect.promise(() => store.claimNextJob())
    if (!job) return { status: 'idle' } satisfies AnalysisAttempt
    if (yield* Effect.promise(() => store.isCancelled(job.id)))
      return { status: 'cancelled' } satisfies AnalysisAttempt
    const args = [
      'analyze',
      '--engine',
      config.enginePath,
      '--threads',
      String(config.threads),
      '--hash',
      String(config.hashMb),
      '--fast-nodes',
      String(config.fastNodes),
      '--deep-nodes',
      String(config.deepNodes),
      '--max-deep',
      job.depth === 'deep' ? '12' : '0',
    ]
    const outcome = yield* runner
      .run(args, `${JSON.stringify(job.record)}\n`, config.jobTimeout)
      .pipe(Effect.either)
    if (outcome._tag === 'Left') {
      const retry = job.attempts + 1 < config.maxAttempts && outcome.left.reason !== 'spawn'
      const code = `CHESS_CORE_${outcome.left.reason.toUpperCase()}`
      yield* Effect.promise(() => store.failJob(job.id, code, retry))
      return { status: 'failed', code } satisfies AnalysisAttempt
    }
    const record = parseJsonLines<{ kind: string; engine: { name: string } }>(outcome.right).find(
      r => r.kind === 'analysis'
    )
    if (!record) {
      yield* Effect.promise(() => store.failJob(job.id, 'CHESS_CORE_EMPTY_OUTPUT', false))
      return { status: 'failed', code: 'CHESS_CORE_EMPTY_OUTPUT' } satisfies AnalysisAttempt
    }
    yield* Effect.promise(() =>
      store.completeJob(job.id, {
        engineName: record.engine.name,
        planKey: planKey(config, job.depth),
        record,
      })
    )
    return { status: 'done' } satisfies AnalysisAttempt
  })

export const analyzeNext = (store: ChessWorkerStore, config: ChessWorkerConfig) =>
  analyzeNextAttempt(store, config).pipe(Effect.map(attempt => attempt.status))

/** One scheduler tick: normalize, then analyze jobs until the queue or the budget is exhausted. */
export const chessTick = (
  store: ChessWorkerStore,
  config: ChessWorkerConfig,
  now: () => number = Date.now
) =>
  Effect.gen(function* () {
    const normalized = yield* normalizeDocuments(store)
    const started = now()
    const results: string[] = []
    const failures: string[] = []
    while (now() - started < config.tickBudgetMs) {
      const attempt = yield* analyzeNextAttempt(store, config)
      if (attempt.status === 'idle') break
      results.push(attempt.status)
      if (attempt.status === 'failed') failures.push(attempt.code)
    }
    return { normalized, analyses: results, failures }
  })

export type ChessTickResult = Effect.Effect.Success<ReturnType<typeof chessTick>>

/** Startup: jobs left `running` by a stopped worker go back to the queue. */
export const resumeChessQueue = (store: ChessWorkerStore) =>
  Effect.promise(() => store.requeueRunning())
