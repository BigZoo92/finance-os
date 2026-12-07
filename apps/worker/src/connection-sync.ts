import { type RedisLockClient, withRedisLock } from '@finance-os/redis'

export interface ConnectionSyncParams {
  connectionId: string
  requestId?: string
  fullResync?: boolean
}

type Log = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

/**
 * Runs one connection sync under its Redis lease. The lease is released on every exit,
 * including a failure at the first step of `syncLocked` (recording the run), and
 * contention is logged instead of returning silently. Dependencies are injected so the
 * lifecycle is testable without starting the worker.
 */
export const createConnectionSync =
  ({
    redis,
    keyPrefix,
    ttlSeconds,
    log,
    syncLocked,
  }: {
    redis: RedisLockClient
    keyPrefix: string
    ttlSeconds: number
    log: Log
    /** Calls `onRunRecorded` once the sync run row exists, so lease logs can name it. */
    syncLocked: (
      params: ConnectionSyncParams,
      onRunRecorded: (syncId: string) => void
    ) => Promise<void>
  }) =>
  async (params: ConnectionSyncParams) => {
    const { connectionId, requestId } = params
    const context: Record<string, string> = { connectionId, requestId: requestId ?? 'n/a' }
    const outcome = await withRedisLock(
      {
        client: redis,
        key: `${keyPrefix}${connectionId}`,
        ttlSeconds,
        log: event => log({ ...event, ...context }),
      },
      () =>
        syncLocked(params, syncId => {
          context.syncId = syncId
        })
    )
    if (outcome.status === 'skipped') {
      log({
        level: 'info',
        msg: 'worker connection sync skipped because another run holds the lock',
        ...context,
      })
    }
  }
