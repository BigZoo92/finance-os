import type { IntervalScheduler } from './scheduler-types'
type SchedulerLogger = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

export const startPowensAutoSyncScheduler = ({
  externalIntegrationsSafeMode,
  autoSyncEnabled,
  intervalMs,
  trigger,
  log,
  setIntervalFn = setInterval,
}: {
  externalIntegrationsSafeMode: boolean
  autoSyncEnabled: boolean
  intervalMs: number
  trigger: () => Promise<unknown>
  log: SchedulerLogger
  setIntervalFn?: IntervalScheduler
}) => {
  if (externalIntegrationsSafeMode) {
    log({
      level: 'warn',
      msg: 'worker scheduler disabled',
      reason: 'EXTERNAL_INTEGRATIONS_SAFE_MODE=true',
    })
    return null
  }

  if (!autoSyncEnabled) {
    log({
      level: 'warn',
      msg: 'worker scheduler disabled',
      reason: 'WORKER_AUTO_SYNC_ENABLED=false',
    })
    return null
  }

  // One trigger at a time: a slow enqueue makes later ticks skip instead of stacking, and a
  // rejected trigger is logged rather than becoming an unhandled rejection. Concurrent syncs of
  // one connection are prevented downstream by its Redis lock (connection-sync.ts).
  let running = false
  const timer = setIntervalFn(() => {
    if (running) {
      log({
        level: 'info',
        msg: 'worker scheduler tick skipped because the previous sync is still running',
      })
      return
    }
    running = true
    trigger()
      .catch(error => {
        log({
          level: 'error',
          msg: 'worker scheduler tick failed',
          errName: error instanceof Error ? error.name : 'UnknownError',
          errMessage: error instanceof Error ? error.message : String(error),
        })
      })
      .finally(() => {
        running = false
      })
  }, intervalMs)

  log({
    level: 'info',
    msg: 'worker scheduler started',
    schedulerIntervalMs: intervalMs,
  })

  return timer
}
