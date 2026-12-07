import { randomUUID } from 'node:crypto'
import { createDecisionRepository, type DecisionRepository } from '@finance-os/db/decision'
import type { LedgerDb } from '@finance-os/db/ledger'
import { createFileRawArtifactStore } from './raw-store'
import { type RegisterRunSummary, type RegistersLogger, runRegisterRefresh } from './run-registers'

/**
 * Daily register refresh on the durable PostgreSQL job queue: each tick
 * enqueues the day's job (idempotency key = UTC date, so one job per day
 * whatever the number of workers) and claims due jobs with a lease. A worker
 * that dies mid-run leaves the lease to expire and the job is claimed again;
 * a run where every download failed is retried with the queue's backoff.
 */
export const REGISTER_REFRESH_QUEUE = 'regulatory.registers.refresh'

const TICK_INTERVAL_MS = 15 * 60_000
const LEASE_SECONDS = 15 * 60
const MAX_ATTEMPTS = 5

type JobQueue = Pick<DecisionRepository, 'enqueueJob' | 'claimJob' | 'completeJob' | 'failJob'>

export type RegisterTickOutcome =
  | { status: 'idle' }
  | { status: 'completed'; summary: RegisterRunSummary }
  | { status: 'failed'; errorCode: string }
  | { status: 'interrupted' }

export const runRegisterRefreshTick = async (input: {
  jobs: JobQueue
  workerId: string
  now: () => Date
  run: (requestId: string) => Promise<RegisterRunSummary>
  log: RegistersLogger
  signal?: AbortSignal
}): Promise<RegisterTickOutcome> => {
  const { jobs, workerId, now, log } = input
  const at = now()
  const day = at.toISOString().slice(0, 10)
  await jobs.enqueueJob({
    queue: REGISTER_REFRESH_QUEUE,
    payload: { day },
    idempotencyKey: day,
    maxAttempts: MAX_ATTEMPTS,
  })
  const job = await jobs.claimJob({
    queue: REGISTER_REFRESH_QUEUE,
    workerId,
    leaseSeconds: LEASE_SECONDS,
    now: at,
  })
  if (!job) return { status: 'idle' }

  const finish = async (errorCode: string | null): Promise<void> => {
    if (errorCode) {
      await jobs.failJob({ id: job.id, workerId, errorCode, now: now() })
    } else {
      await jobs.completeJob({ id: job.id, workerId, now: now() })
    }
  }
  try {
    const summary = await input.run(`wrk-registers-${job.id}-${job.attempts}`)
    // On shutdown the lease simply expires and another tick resumes the job.
    if (input.signal?.aborted) return { status: 'interrupted' }
    if (summary.sources.every(source => source.status === 'failed')) {
      await finish('all_sources_failed')
      return { status: 'failed', errorCode: 'all_sources_failed' }
    }
    await finish(null)
    return { status: 'completed', summary }
  } catch (error) {
    if (input.signal?.aborted) return { status: 'interrupted' }
    log({
      level: 'error',
      msg: 'worker regulatory registers run failed',
      jobId: job.id,
      errMessage: (error instanceof Error ? error.message : String(error)).slice(0, 300),
    })
    await finish('run_failed')
    return { status: 'failed', errorCode: 'run_failed' }
  }
}

export const startRegisterRefreshJobs = ({
  db,
  rawDirectory,
  log,
}: {
  db: LedgerDb
  /** Root of the content-addressed raw files; raw storage is skipped when absent. */
  rawDirectory: string | null
  log: RegistersLogger
}) => {
  const jobs = createDecisionRepository(db)
  const controller = new AbortController()
  const workerId = `worker-${process.pid}-${randomUUID().slice(0, 8)}`
  const rawStore = rawDirectory ? createFileRawArtifactStore({ root: rawDirectory }) : null
  let running = false

  const tick = async () => {
    if (running || controller.signal.aborted) return
    running = true
    try {
      const outcome = await runRegisterRefreshTick({
        jobs,
        workerId,
        now: () => new Date(),
        log,
        signal: controller.signal,
        run: requestId =>
          runRegisterRefresh({ db, rawStore, log, requestId, signal: controller.signal }),
      })
      if (outcome.status === 'failed') {
        log({
          level: 'warn',
          msg: 'worker regulatory registers job failed',
          errorCode: outcome.errorCode,
        })
      }
    } catch (error) {
      log({
        level: 'error',
        msg: 'worker regulatory registers tick failed',
        errMessage: (error instanceof Error ? error.message : String(error)).slice(0, 300),
      })
    } finally {
      running = false
    }
  }

  const handle = setInterval(() => void tick(), TICK_INTERVAL_MS)
  void tick()
  log({
    level: 'info',
    msg: 'worker regulatory registers job started',
    queue: REGISTER_REFRESH_QUEUE,
    tickIntervalMs: TICK_INTERVAL_MS,
    rawStorage: rawStore ? 'filesystem' : 'disabled',
  })
  return {
    stop: () => {
      clearInterval(handle)
      controller.abort()
    },
  }
}
