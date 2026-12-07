/**
 * Worker reliability pass (docs/bigzoo-os/reliability.md), on an interval:
 * 1. freshness sweep (late providers become `delayed`, old incidents escalate);
 * 2. manual retries flagged from the Santé page are handed to the handler the
 *    owning job registered, then cleared;
 * 3. when repairs are enabled, each repairable active incident gets at most
 *    one repair attempt (mode A by default: a task artefact stored on the
 *    attempt, nothing executed). The orchestrator enforces kill switches,
 *    attempt limits and cooldowns itself.
 * Fail-soft: a failed pass is logged and the next one runs; nothing here can
 * stop another job. Passes never overlap.
 */
import {
  type IntegrationRuntimeLayer,
  ReliabilityStore,
  type ReliabilityLog,
  sweepFreshness,
} from '@finance-os/integrations'
import {
  type EnvKillSwitchReader,
  type RepairConfig,
  type RepairExecutor,
  startRepair,
} from '@finance-os/integrations/repair'
import { Effect, type Layer } from 'effect'
import type { IntervalScheduler } from '../scheduler-types'

export type RetryHandler = (input: { provider: string; requestId: string }) => Promise<void>

export type ReliabilityWorkerLayer = Layer.Layer<
  Layer.Layer.Success<IntegrationRuntimeLayer> | RepairConfig | RepairExecutor | EnvKillSwitchReader
>

export const runReliabilityPass = async (input: {
  layer: ReliabilityWorkerLayer
  retryHandlers: Readonly<Record<string, RetryHandler>>
  repairEnabled: boolean
  log: ReliabilityLog
  requestId?: () => string
}) => {
  const program = Effect.gen(function* () {
    const store = yield* ReliabilityStore
    const delayed = yield* sweepFreshness

    let retried = 0
    for (const snapshot of yield* store.listProviderStates()) {
      if (snapshot.retryRequestedAt === null) continue
      const handler = input.retryHandlers[snapshot.provider]
      // Cleared first: a failing handler must not be called again on every pass.
      yield* store.saveProviderState({ ...snapshot, retryRequestedAt: null })
      if (!handler) {
        input.log({
          level: 'warn',
          msg: 'reliability retry has no handler',
          provider: snapshot.provider,
        })
        continue
      }
      const requestId =
        input.requestId?.() ?? `reliability-retry-${snapshot.provider}-${Date.now()}`
      yield* Effect.tryPromise(() => handler({ provider: snapshot.provider, requestId })).pipe(
        Effect.tap(() => Effect.sync(() => void (retried += 1))),
        Effect.catchAll(() =>
          Effect.sync(() =>
            input.log({
              level: 'warn',
              msg: 'reliability retry handler failed',
              provider: snapshot.provider,
              requestId,
            })
          )
        )
      )
    }

    const repairs: string[] = []
    if (input.repairEnabled) {
      for (const incident of yield* store.listActiveIncidents()) {
        if (!incident.repairable) continue
        const outcome = yield* startRepair(incident.id)
        repairs.push(outcome.status)
      }
    }
    return { delayed: delayed.length, retried, repairs }
  })

  const summary = await Effect.runPromise(Effect.provide(program, input.layer))
  input.log({ level: 'info', msg: 'reliability pass done', ...summary })
  return summary
}

/** Runs passes on an interval; a pass never overlaps the previous one. */
export const startReliabilityLoop = ({
  enabled,
  intervalMs,
  run,
  log,
  setIntervalFn = setInterval,
}: {
  enabled: boolean
  intervalMs: number
  run: () => Promise<unknown>
  log: ReliabilityLog
  setIntervalFn?: IntervalScheduler
}) => {
  if (!enabled) {
    log({
      level: 'info',
      msg: 'worker reliability loop disabled',
      reason: 'RELIABILITY_ENABLED=false',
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
          msg: 'worker reliability pass failed',
          errName: error instanceof Error ? error.name : typeof error,
        })
      })
      .finally(() => {
        running = false
      })
  }, intervalMs)
  log({ level: 'info', msg: 'worker reliability loop started', intervalMs })
  return timer
}
