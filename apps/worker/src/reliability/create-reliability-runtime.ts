/**
 * Wires the reliability runtime for the worker: PostgreSQL store, Discord
 * notices through the existing notification outbox (`discord_system`, the
 * same `DISCORD_WEBHOOK_SYSTEM_URL` and relay as production health alerts:
 * no second webhook), env kill switches read live, and the repair executor
 * of the configured mode. In the worker container mode B always refuses
 * (container) and mode C has no client unless one is injected: no paid call
 * can happen by default and there is no fallback to another mode.
 */
import type { DecisionRepository } from '@finance-os/db/decision'
import type { LedgerDb } from '@finance-os/db/ledger'
import {
  createIntegrationReporter,
  createIntegrationRuntimeLayer,
  envKillSwitchReader,
  NoticeSinkError,
  type NoticeSinkService,
  type ReliabilityEnvConfig,
  type ReliabilityLog,
} from '@finance-os/integrations'
import { DrizzleReliabilityStoreLayer } from '@finance-os/integrations/drizzle-store'
import {
  createPaidApiExecutor,
  createSubscriptionRunnerExecutor,
  createTaskArtefactExecutor,
  EnvKillSwitchReader,
  type PaidPatchClient,
  RepairConfig,
  RepairExecutor,
  type RepairExecutorService,
} from '@finance-os/integrations/repair'
import { Effect, Layer } from 'effect'
import type { ReliabilityWorkerLayer } from './reliability-loop'

export const createRelayNoticeSink = (
  decision: Pick<DecisionRepository, 'enqueueNotification'>
): NoticeSinkService => ({
  enqueue: input =>
    Effect.tryPromise({
      try: () =>
        decision.enqueueNotification({
          channel: input.channel,
          privacyLevel: input.privacyLevel,
          idempotencyKey: input.idempotencyKey,
          payload: { ...input.payload },
        }),
      catch: cause => new NoticeSinkError({ cause }),
    }),
})

export const selectRepairExecutor = (
  config: ReliabilityEnvConfig,
  environment: { ci: boolean; container: boolean },
  paidClient?: PaidPatchClient
): RepairExecutorService => {
  switch (config.repair.mode) {
    case 'B':
      return createSubscriptionRunnerExecutor({ enabled: config.modeB.enabled, environment })
    case 'C':
      return createPaidApiExecutor({
        enabled: config.modeC.enabled,
        apiKeyConfigured: config.modeC.apiKeyConfigured,
        budget: config.modeC.budget,
        ...(paidClient ? { client: paidClient } : {}),
      })
    case 'A':
      return createTaskArtefactExecutor()
  }
}

export const createWorkerReliability = (input: {
  db: LedgerDb
  decision: Pick<DecisionRepository, 'enqueueNotification'>
  config: ReliabilityEnvConfig
  env: Readonly<Record<string, string | undefined>>
  log: ReliabilityLog
  environment: { ci: boolean; container: boolean }
}) => {
  const runtimeLayer = createIntegrationRuntimeLayer({
    store: DrizzleReliabilityStoreLayer(input.db),
    settings: input.config.settings,
    sink: createRelayNoticeSink(input.decision),
    log: input.log,
  })
  const layer: ReliabilityWorkerLayer = Layer.mergeAll(
    runtimeLayer,
    Layer.succeed(RepairConfig, input.config.repair),
    Layer.succeed(RepairExecutor, selectRepairExecutor(input.config, input.environment)),
    Layer.succeed(EnvKillSwitchReader, envKillSwitchReader(input.env))
  )
  const reporter = createIntegrationReporter({
    layer: runtimeLayer,
    log: input.log,
    enabled: input.config.enabled,
  })
  return { layer, reporter }
}
