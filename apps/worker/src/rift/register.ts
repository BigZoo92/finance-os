/**
 * Worker registration entry for RIFT//OS (the lead wires it in src/index.ts).
 * Disabled unless RIFT_NORMALIZER_ENABLED is true, so the worker keeps working
 * before migrations 0056 (ingest) and 0057 (rift) are applied.
 */
import type { createDbClient } from '@finance-os/db'
import { type RiftNormalizerPass, startRiftNormalizerScheduler } from './normalizer'

type WorkerDb = ReturnType<typeof createDbClient>['db']

export const startRiftNormalizer = ({
  db,
  enabled,
  intervalMs = 60_000,
  log,
  onPass,
}: {
  db: WorkerDb
  enabled: boolean
  intervalMs?: number
  log: (event: { level: 'info' | 'warn' | 'error'; msg: string; [key: string]: unknown }) => void
  onPass?: (pass: RiftNormalizerPass) => void
}) => {
  if (!enabled) {
    log({ level: 'info', msg: 'rift normalizer disabled' })
    return null
  }
  return startRiftNormalizerScheduler({ db, intervalMs, log, ...(onPass ? { onPass } : {}) })
}
