import { describe, expect, it } from 'bun:test'
import { REGISTER_REFRESH_QUEUE, runRegisterRefreshTick } from './job'
import type { RegisterRunSummary } from './run-registers'

type Call = { method: string; input: Record<string, unknown> }

/** In-memory stand-in for the job-queue methods of the decision repository. */
const fakeQueue = (claimed: { id: number; attempts: number } | null) => {
  const calls: Call[] = []
  return {
    calls,
    jobs: {
      enqueueJob: async (input: Record<string, unknown>) => {
        calls.push({ method: 'enqueueJob', input })
        return { id: 1, created: true }
      },
      // Only `id` and `attempts` of the claimed row are read by the tick.
      claimJob: async (input: Record<string, unknown>) => {
        calls.push({ method: 'claimJob', input })
        return claimed as never
      },
      completeJob: async (input: Record<string, unknown>) => {
        calls.push({ method: 'completeJob', input })
        return true
      },
      failJob: async (input: Record<string, unknown>) => {
        calls.push({ method: 'failJob', input })
        return { dead: false, owned: true }
      },
    },
  }
}

const summary = (statuses: Array<'recorded' | 'failed'>): RegisterRunSummary => ({
  requestId: 'r',
  sources: statuses.map(status =>
    status === 'failed'
      ? { source: 'esma_casps', status, errorCode: 'http_503' }
      : { source: 'esma_casps', status, snapshots: [] }
  ),
  changes: { detected: 0, recorded: 0 },
})

const NOW = new Date('2026-10-11T00:05:00Z')
const log = () => {}

describe('runRegisterRefreshTick', () => {
  it('enqueues one job per UTC day and stays idle when nothing is due', async () => {
    const { calls, jobs } = fakeQueue(null)
    let runs = 0
    const outcome = await runRegisterRefreshTick({
      jobs,
      workerId: 'w1',
      now: () => NOW,
      log,
      run: async () => {
        runs += 1
        return summary(['recorded'])
      },
    })
    expect(outcome).toEqual({ status: 'idle' })
    expect(runs).toBe(0)
    expect(calls[0]).toEqual({
      method: 'enqueueJob',
      input: {
        queue: REGISTER_REFRESH_QUEUE,
        payload: { day: '2026-10-11' },
        idempotencyKey: '2026-10-11',
        maxAttempts: 5,
      },
    })
    expect(calls[1]?.input).toMatchObject({
      queue: REGISTER_REFRESH_QUEUE,
      workerId: 'w1',
      now: NOW,
    })
  })

  it('completes a run where at least one register was recorded', async () => {
    const { calls, jobs } = fakeQueue({ id: 7, attempts: 1 })
    const requestIds: string[] = []
    const outcome = await runRegisterRefreshTick({
      jobs,
      workerId: 'w1',
      now: () => NOW,
      log,
      run: async requestId => {
        requestIds.push(requestId)
        return summary(['failed', 'recorded'])
      },
    })
    expect(outcome.status).toBe('completed')
    expect(requestIds).toEqual(['wrk-registers-7-1'])
    expect(calls.at(-1)).toEqual({
      method: 'completeJob',
      input: { id: 7, workerId: 'w1', now: NOW },
    })
  })

  it('fails the job for a retry when every download failed or the run threw', async () => {
    const allFailed = fakeQueue({ id: 8, attempts: 1 })
    expect(
      await runRegisterRefreshTick({
        jobs: allFailed.jobs,
        workerId: 'w1',
        now: () => NOW,
        log,
        run: async () => summary(['failed', 'failed']),
      })
    ).toEqual({ status: 'failed', errorCode: 'all_sources_failed' })
    expect(allFailed.calls.at(-1)?.input).toMatchObject({ id: 8, errorCode: 'all_sources_failed' })

    const threw = fakeQueue({ id: 9, attempts: 2 })
    expect(
      await runRegisterRefreshTick({
        jobs: threw.jobs,
        workerId: 'w1',
        now: () => NOW,
        log,
        run: async () => {
          throw new Error('database unavailable')
        },
      })
    ).toEqual({ status: 'failed', errorCode: 'run_failed' })
    expect(threw.calls.at(-1)?.input).toMatchObject({ id: 9, errorCode: 'run_failed' })
  })

  it('leaves an interrupted job to its lease on shutdown', async () => {
    const { calls, jobs } = fakeQueue({ id: 10, attempts: 1 })
    const controller = new AbortController()
    const outcome = await runRegisterRefreshTick({
      jobs,
      workerId: 'w1',
      now: () => NOW,
      log,
      signal: controller.signal,
      run: async () => {
        controller.abort()
        return summary(['failed'])
      },
    })
    expect(outcome).toEqual({ status: 'interrupted' })
    expect(calls.map(call => call.method)).toEqual(['enqueueJob', 'claimJob'])
  })
})
