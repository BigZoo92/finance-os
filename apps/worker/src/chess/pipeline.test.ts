import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import type { ChessGameRecord } from '@finance-os/chess/records'
import { Duration, Effect, Fiber, Layer } from 'effect'
import { ChessCoreError, ChessCoreRunner, runProcess } from './chess-core-runner'
import { extractArchiveGames } from './normalize'
import {
  analyzeNext,
  type ChessJob,
  type ChessWorkerStore,
  chessTick,
  defaultChessWorkerConfig,
  normalizeDocuments,
  resumeChessQueue,
} from './pipeline'

const fixtures = new URL('../../../../contracts/fixtures/', import.meta.url)
const gameRecord = JSON.parse(
  readFileSync(new URL('chess-game/rules.jsonl', fixtures), 'utf8').split('\n')[0] ?? '{}'
) as ChessGameRecord
const analysisLine = readFileSync(
  new URL('chess-analysis/scholars-mate.fake-engine.jsonl', fixtures),
  'utf8'
).trim()

const archive = {
  games: [
    {
      url: 'https://www.chess.com/game/live/1',
      pgn: '[Event "a"]\n\n1. e4 e5 *',
      rules: 'chess',
      time_class: 'blitz',
      end_time: 1764000000,
      white: { username: 'owner' },
      black: { username: 'x' },
    },
    {
      url: 'https://www.chess.com/game/live/2',
      pgn: '[Event "b"]\n\n1. e4 *',
      rules: 'chess960',
      time_class: 'blitz',
      end_time: 1764000100,
      white: { username: 'owner' },
      black: { username: 'y' },
    },
  ],
}

const createMemoryStore = () => {
  const games = new Map<string, { id: number; sha: string }>()
  const processed = new Set<number>()
  const jobs: {
    id: number
    gameId: number
    depth: 'fast' | 'deep'
    priority: number
    status: string
    attempts: number
    errorCode: string | null
  }[] = []
  const analyses: unknown[] = []
  const store: ChessWorkerStore = {
    playerUsername: async () => 'owner',
    unprocessedDocuments: async () => (processed.has(1) ? [] : [{ id: 1, payload: archive }]),
    upsertGame: async input => {
      const existing = games.get(input.sourceGameId)
      if (existing && existing.sha === input.pgnSha256)
        return { gameId: existing.id, changed: false }
      const id = existing?.id ?? games.size + 1
      games.set(input.sourceGameId, { id, sha: input.pgnSha256 })
      return { gameId: id, changed: true }
    },
    markProcessed: async id => {
      processed.add(id)
    },
    enqueue: async (gameId, depth, priority) => {
      if (
        !jobs.some(
          j =>
            j.gameId === gameId &&
            j.depth === depth &&
            (j.status === 'queued' || j.status === 'running')
        )
      ) {
        jobs.push({
          id: jobs.length + 1,
          gameId,
          depth,
          priority,
          status: 'queued',
          attempts: 0,
          errorCode: null,
        })
      }
    },
    requeueRunning: async () => {
      const running = jobs.filter(j => j.status === 'running')
      for (const j of running) j.status = 'queued'
      return running.length
    },
    claimNextJob: async () => {
      const next = jobs
        .filter(j => j.status === 'queued')
        .sort((a, b) => b.priority - a.priority || a.id - b.id)[0]
      if (!next) return null
      next.status = 'running'
      const job: ChessJob = {
        id: next.id,
        gameId: next.gameId,
        depth: next.depth,
        attempts: next.attempts,
        record: gameRecord,
      }
      next.attempts += 1
      return job
    },
    isCancelled: async id => jobs.find(j => j.id === id)?.status === 'cancelled',
    completeJob: async (id, analysis) => {
      analyses.push(analysis)
      const job = jobs.find(j => j.id === id)
      if (job) job.status = 'done'
    },
    failJob: async (id, code, retry) => {
      const job = jobs.find(j => j.id === id)
      if (job) {
        job.status = retry ? 'queued' : 'failed'
        job.errorCode = code
      }
    },
  }
  return { store, games, jobs, analyses, processed }
}

const runnerLayer = (
  behaviour: 'ok' | 'timeout' | 'output_too_large' | 'parse_exit' | 'parse_spawn',
  calls: string[][] = []
) =>
  Layer.succeed(ChessCoreRunner, {
    run: (args, stdin) => {
      calls.push([...args])
      if (args[0] === 'parse' && (behaviour === 'parse_exit' || behaviour === 'parse_spawn')) {
        const reason = behaviour === 'parse_exit' ? 'exit' : 'spawn'
        return Effect.fail(new ChessCoreError({ reason, exitCode: 1, detail: 'boom' }))
      }
      if (args[0] === 'parse') {
        const count = stdin.split('[Event ').length - 1
        return Effect.succeed(
          Array.from({ length: count }, () => JSON.stringify(gameRecord)).join('\n')
        )
      }
      if (behaviour === 'timeout') {
        return Effect.fail(
          new ChessCoreError({ reason: 'timeout', exitCode: null, detail: 'timed out' })
        )
      }
      if (behaviour === 'output_too_large') {
        return Effect.fail(
          new ChessCoreError({ reason: 'output_too_large', exitCode: null, detail: 'cap' })
        )
      }
      return Effect.succeed(`${analysisLine}\n`)
    },
  })

const config = { ...defaultChessWorkerConfig('/opt/engines/stockfish'), tickBudgetMs: 10_000 }

describe('Chess.com archive normalization', () => {
  it('keeps completed standard games and counts the others', () => {
    const { games, skipped } = extractArchiveGames(archive)
    expect(games.map(g => g.url)).toEqual(['https://www.chess.com/game/live/1'])
    expect(skipped).toBe(1)
    expect(extractArchiveGames({ nope: true })).toEqual({ games: [], skipped: 0 })
  })

  it('is idempotent across repeated documents', async () => {
    const memory = createMemoryStore()
    const first = await Effect.runPromise(
      normalizeDocuments(memory.store).pipe(Effect.provide(runnerLayer('ok')))
    )
    expect(first).toEqual({ documents: 1, games: 1, skipped: 1, failedDocuments: 0 })
    memory.processed.clear()
    const second = await Effect.runPromise(
      normalizeDocuments(memory.store).pipe(Effect.provide(runnerLayer('ok')))
    )
    expect(second.games).toBe(0)
    expect(memory.games.size).toBe(1)
    expect(memory.jobs).toHaveLength(1)
  })
})

describe('archive normalization failures', () => {
  it('marks a poison archive processed and keeps the tick alive', async () => {
    const memory = createMemoryStore()
    const result = await Effect.runPromise(
      normalizeDocuments(memory.store).pipe(Effect.provide(runnerLayer('parse_exit')))
    )
    expect(result.failedDocuments).toBe(1)
    expect(result.games).toBe(0)
    expect(memory.processed.has(1)).toBe(true)
  })

  it('stops the tick without consuming documents when chess-core is missing', async () => {
    const memory = createMemoryStore()
    const exit = await Effect.runPromiseExit(
      normalizeDocuments(memory.store).pipe(Effect.provide(runnerLayer('parse_spawn')))
    )
    expect(exit._tag).toBe('Failure')
    expect(memory.processed.has(1)).toBe(false)
  })

  it('does not retry an oversized output: the same input would overflow again', async () => {
    const memory = createMemoryStore()
    await memory.store.enqueue(7, 'fast', 10)
    await Effect.runPromise(
      analyzeNext(memory.store, config).pipe(Effect.provide(runnerLayer('output_too_large')))
    )
    const job = memory.jobs[0]
    expect(job?.status).toBe('failed')
    expect(job?.attempts).toBe(1)
    expect(job?.errorCode).toBe('CHESS_CORE_OUTPUT_TOO_LARGE')
  })
})

describe('analysis queue', () => {
  it('runs one job at a time by priority with low engine settings', async () => {
    const memory = createMemoryStore()
    await memory.store.enqueue(5, 'fast', 0)
    await memory.store.enqueue(6, 'deep', 100)
    const calls: string[][] = []
    const result = await Effect.runPromise(
      analyzeNext(memory.store, config).pipe(Effect.provide(runnerLayer('ok', calls)))
    )
    expect(result).toBe('done')
    expect(memory.jobs.find(j => j.gameId === 6)?.status).toBe('done')
    expect(memory.jobs.find(j => j.gameId === 5)?.status).toBe('queued')
    const args = calls[0] ?? []
    expect(args[args.indexOf('--threads') + 1]).toBe('1')
    expect(args[args.indexOf('--max-deep') + 1]).toBe('12')
  })

  it('retries timeouts then fails after the attempt budget', async () => {
    const memory = createMemoryStore()
    await memory.store.enqueue(7, 'fast', 10)
    const layer = runnerLayer('timeout')
    for (let i = 0; i < 3; i += 1)
      await Effect.runPromise(analyzeNext(memory.store, config).pipe(Effect.provide(layer)))
    const job = memory.jobs[0]
    expect(job?.status).toBe('failed')
    expect(job?.errorCode).toBe('CHESS_CORE_TIMEOUT')
  })

  it('skips cancelled jobs and resumes running ones at startup', async () => {
    const memory = createMemoryStore()
    await memory.store.enqueue(8, 'fast', 10)
    const job = memory.jobs[0]
    if (job) job.status = 'running'
    expect(await Effect.runPromise(resumeChessQueue(memory.store))).toBe(1)
    expect(job?.status).toBe('queued')
  })

  it('stops a tick when the queue is empty', async () => {
    const memory = createMemoryStore()
    const result = await Effect.runPromise(
      chessTick(memory.store, config).pipe(Effect.provide(runnerLayer('ok')))
    )
    expect(result.normalized.games).toBe(1)
    expect(result.analyses).toEqual(['done'])
    expect(result.failures).toEqual([])
  })

  it('returns the failure code of every failed analysis in the tick', async () => {
    const memory = createMemoryStore()
    const result = await Effect.runPromise(
      chessTick(memory.store, config).pipe(Effect.provide(runnerLayer('timeout')))
    )
    expect(result.analyses).toEqual(['failed', 'failed', 'failed'])
    expect(result.failures).toEqual([
      'CHESS_CORE_TIMEOUT',
      'CHESS_CORE_TIMEOUT',
      'CHESS_CORE_TIMEOUT',
    ])
  })
})

describe('chess-core process runner', () => {
  it('kills the child process on interruption', async () => {
    const fiber = Effect.runFork(
      runProcess(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], '', Duration.seconds(20))
    )
    const started = Date.now()
    await Effect.runPromise(Fiber.interrupt(fiber))
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('maps a timeout to a typed error', async () => {
    const error = await Effect.runPromise(
      runProcess(
        process.execPath,
        ['-e', 'setTimeout(() => {}, 30000)'],
        '',
        Duration.millis(200)
      ).pipe(Effect.flip)
    )
    expect(error.reason).toBe('timeout')
  })

  it('reports a missing binary as a spawn error', async () => {
    const error = await Effect.runPromise(
      runProcess('/nonexistent/chess-core', [], '', Duration.seconds(2)).pipe(Effect.flip)
    )
    expect(error.reason).toBe('spawn')
  })
})
