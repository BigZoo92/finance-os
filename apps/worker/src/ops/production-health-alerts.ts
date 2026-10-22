/**
 * Production health alerting (AlphaFabric operations): on an interval, the
 * worker reads the data plane's health facts from PostgreSQL, adds the graph
 * projector's lag when the projection runs here, evaluates the shared rule
 * set (`@finance-os/db/ops`) and routes every CRITICAL check to
 * `#finance-system` through the notification outbox: one P0 message per
 * check and UTC day (idempotency key), delivered by the relay, which applies
 * the privacy guard again. Messages carry counts, durations and technical
 * percentages only. Fail-soft: a failed pass is logged and the next one
 * runs; nothing here can stop another job.
 */
import type { DecisionRepository } from '@finance-os/db/decision'
import {
  evaluateProductionHealth,
  type ProductionHealthRepository,
  type ProjectorHealth,
} from '@finance-os/db/ops'
import { findPrivacyViolation } from '../intelligence/privacy-guard'
import type { IntervalScheduler } from '../scheduler-types'

type HealthLogger = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

export const runProductionHealthAlerts = async (input: {
  health: Pick<ProductionHealthRepository, 'collectFacts'>
  decision: Pick<DecisionRepository, 'enqueueNotification'>
  /** The graph projector of this worker, or null when the projection is not run here. */
  projectorStatus: (() => Promise<{ lag: number; rebuildRequired: boolean }>) | null
  now: Date
  log: HealthLogger
}) => {
  const facts = await input.health.collectFacts(input.now)
  let projector: ProjectorHealth = { state: 'disabled' }
  if (input.projectorStatus) {
    try {
      const status = await input.projectorStatus()
      projector = { state: 'ok', lag: status.lag, rebuildRequired: status.rebuildRequired }
    } catch {
      projector = { state: 'unavailable' }
    }
  }
  const report = evaluateProductionHealth({ facts, projector, now: input.now })
  const day = input.now.toISOString().slice(0, 10)
  let enqueued = 0
  for (const check of report.checks.filter(item => item.status === 'critical')) {
    const text = `[SYSTÈME] ${check.summary}`
    const privacyRule = findPrivacyViolation('P0', text)
    if (privacyRule) {
      // The relay would dead-letter it anyway; it is never written.
      input.log({
        level: 'error',
        msg: 'production health notice refused',
        check: check.id,
        privacyRule,
      })
      continue
    }
    const result = await input.decision.enqueueNotification({
      channel: 'discord_system',
      privacyLevel: 'P0',
      idempotencyKey: `system:health:${check.id}:${day}`,
      payload: { text, check: check.id },
    })
    if (result.created) enqueued += 1
  }
  input.log({
    level: report.status === 'critical' ? 'warn' : 'info',
    msg: 'production health evaluated',
    status: report.status,
    critical: report.checks.filter(item => item.status === 'critical').map(item => item.id),
    warnings: report.checks.filter(item => item.status === 'warning').map(item => item.id),
    enqueued,
  })
  return { report, enqueued }
}

/** Runs passes on an interval; a pass never overlaps the previous one. */
export const startProductionHealthAlerts = ({
  enabled,
  intervalMs,
  run,
  log,
  setIntervalFn = setInterval,
}: {
  enabled: boolean
  intervalMs: number
  run: () => Promise<unknown>
  log: HealthLogger
  setIntervalFn?: IntervalScheduler
}) => {
  if (!enabled) {
    log({
      level: 'warn',
      msg: 'worker production health alerts disabled',
      reason: 'PRODUCTION_HEALTH_ALERTS_ENABLED=false',
    })
    return null
  }
  let running = false
  const timer = setIntervalFn(() => {
    if (running) return
    running = true
    run()
      .catch(error => {
        log({
          level: 'error',
          msg: 'worker production health pass failed',
          errName: error instanceof Error ? error.name : typeof error,
        })
      })
      .finally(() => {
        running = false
      })
  }, intervalMs)
  log({ level: 'info', msg: 'worker production health alerts started', intervalMs })
  return timer
}
