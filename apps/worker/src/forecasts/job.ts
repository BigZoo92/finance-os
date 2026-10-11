import { randomUUID } from 'node:crypto'
import { createDecisionRepository } from '@finance-os/db/decision'
import { createLedgerRepository, type LedgerDb } from '@finance-os/db/ledger'
import { createResearchRepository } from '@finance-os/db/research'
import {
  issueHouseholdFlowForecasts,
  registerHouseholdFlowModels,
  resolveHouseholdFlowForecasts,
} from './household-flows-cycle'

/**
 * Daily forecast job on the durable queue (one job per UTC day, leased):
 * registers the pre-registered models, issues the month's forecasts in its
 * first days, and resolves the forecasts whose month has closed. It only
 * reads the ledger and appends to the research registry.
 */
export const FORECASTS_QUEUE = 'research.forecasts.daily'
const TICK_INTERVAL_MS = 60 * 60_000
const LEASE_SECONDS = 10 * 60

type ForecastsLogger = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

export const runForecastsOnce = async (input: {
  db: LedgerDb
  now: Date
  log: ForecastsLogger
}) => {
  const ledger = createLedgerRepository(input.db)
  const research = createResearchRepository(input.db)
  await registerHouseholdFlowModels(research, input.now)
  const issued = await issueHouseholdFlowForecasts({ ledger, research, now: input.now })
  const resolved = await resolveHouseholdFlowForecasts({ ledger, research, now: input.now })
  input.log({
    level: 'info',
    msg: 'worker forecasts run completed',
    family: 'household_flows',
    issue: issued.status,
    ...('created' in issued ? { created: issued.created } : {}),
    due: resolved.due,
    resolved: resolved.resolved,
    awaitingData: resolved.missing,
  })
  return { issued, resolved }
}

export const startForecastJobs = ({ db, log }: { db: LedgerDb; log: ForecastsLogger }) => {
  const jobs = createDecisionRepository(db)
  const workerId = `worker-${process.pid}-${randomUUID().slice(0, 8)}`
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try {
      const now = new Date()
      const day = now.toISOString().slice(0, 10)
      await jobs.enqueueJob({
        queue: FORECASTS_QUEUE,
        payload: { day },
        idempotencyKey: `forecasts:${day}`,
      })
      const job = await jobs.claimJob({
        queue: FORECASTS_QUEUE,
        workerId,
        leaseSeconds: LEASE_SECONDS,
        now,
      })
      if (!job) return
      try {
        await runForecastsOnce({ db, now, log })
        await jobs.completeJob({ id: job.id, workerId, now: new Date() })
      } catch (error) {
        log({
          level: 'error',
          msg: 'worker forecasts run failed',
          errName: error instanceof Error ? error.name : typeof error,
        })
        await jobs.failJob({ id: job.id, workerId, errorCode: 'run_failed', now: new Date() })
      }
    } catch (error) {
      log({
        level: 'error',
        msg: 'worker forecasts tick failed',
        errName: error instanceof Error ? error.name : typeof error,
      })
    } finally {
      running = false
    }
  }
  const handle = setInterval(() => void tick(), TICK_INTERVAL_MS)
  void tick()
  log({ level: 'info', msg: 'worker forecasts job started', queue: FORECASTS_QUEUE })
  return { stop: () => clearInterval(handle) }
}
