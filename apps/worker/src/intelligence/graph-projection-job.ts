/**
 * Keeps the serving graph (Neo4j) in step with the assertion journal (docs/finance-os-intelligence
 * 04 §3 and §16). PostgreSQL stays the source of truth; the graph is a projection.
 *
 * - Every tick projects the journal statements recorded since the checkpoint.
 * - Once a day (a Redis marker set with NX) the projection is compared with the journal and the
 *   result is recorded as a graph snapshot; a projection that drifted is rebuilt from the journal.
 * - A projection built by another projector or ontology version is rebuilt, never mixed.
 * - A Redis lock keeps one run at a time; errors are logged, never thrown.
 */
import { randomUUID } from 'node:crypto'
import type { GraphProjector } from '@finance-os/db/graph-projection'
import { REDIS_LOCK_RELEASE_SCRIPT, type RedisLockClient, withRedisLock } from '@finance-os/redis'
import { toSafeErrorMessage } from '../observability/safe-error-message'
import type { IntervalScheduler } from '../scheduler-types'

export const GRAPH_PROJECTION_LOCK_KEY = 'intelligence:graph-projection:lock'
export const GRAPH_PROJECTION_LOCK_TTL_SECONDS = 15 * 60
export const GRAPH_VERIFY_MARKER_PREFIX = 'intelligence:graph-projection:verified:'
const VERIFY_MARKER_TTL_SECONDS = 3 * 24 * 60 * 60

type JobLogger = (event: {
  level: 'info' | 'warn' | 'error'
  msg: string
  [key: string]: unknown
}) => void

export const runGraphProjection = async ({
  redisClient,
  projector,
  log,
  now = () => new Date(),
  requestId = `wrk-graph-${randomUUID()}`,
}: {
  redisClient: RedisLockClient
  projector: Pick<GraphProjector, 'ensureSchema' | 'catchUp' | 'verify' | 'rebuild'>
  log: JobLogger
  now?: () => Date
  requestId?: string
}) => {
  const outcome = await withRedisLock(
    {
      client: redisClient,
      key: GRAPH_PROJECTION_LOCK_KEY,
      ttlSeconds: GRAPH_PROJECTION_LOCK_TTL_SECONDS,
      log,
    },
    async () => {
      const markerKey = `${GRAPH_VERIFY_MARKER_PREFIX}${now().toISOString().slice(0, 10)}`
      let verifying = false
      try {
        await projector.ensureSchema()
        const projected = await projector.catchUp()
        if (projected.status === 'rebuild_required') {
          const rebuilt = await projector.rebuild()
          log({
            level: 'warn',
            msg: 'worker graph projection rebuilt for a new projector or ontology version',
            requestId,
            projected: rebuilt.projected,
            verified: rebuilt.verification.ok,
          })
          return { status: 'rebuilt' as const, verified: rebuilt.verification.ok }
        }
        verifying =
          (await redisClient.set(markerKey, requestId, {
            NX: true,
            EX: VERIFY_MARKER_TTL_SECONDS,
          })) === 'OK'
        if (!verifying) {
          log({
            level: 'info',
            msg: 'worker graph projection completed',
            requestId,
            projected: projected.projected,
            lastAssertionId: projected.lastAssertionId,
          })
          return { status: projected.status, projected: projected.projected }
        }
        const verification = await projector.verify()
        if (verification.ok) {
          log({
            level: 'info',
            msg: 'worker graph projection verified',
            requestId,
            projected: projected.projected,
            edges: verification.projectedEdges,
            snapshotId: verification.snapshotId,
          })
          return { status: 'verified' as const, projected: projected.projected }
        }
        // The failed comparison is recorded as a snapshot; the journal rebuilds the graph.
        log({
          level: 'error',
          msg: 'worker graph projection drifted from the journal',
          requestId,
          expectedEdges: verification.expectedEdges,
          projectedEdges: verification.projectedEdges,
          snapshotId: verification.snapshotId,
        })
        const rebuilt = await projector.rebuild()
        log({
          level: rebuilt.verification.ok ? 'warn' : 'error',
          msg: 'worker graph projection rebuilt after drift',
          requestId,
          verified: rebuilt.verification.ok,
        })
        return { status: 'rebuilt' as const, verified: rebuilt.verification.ok }
      } catch (error) {
        if (verifying) {
          // Let the next tick verify again (only this run's marker is removed).
          await redisClient
            .eval(REDIS_LOCK_RELEASE_SCRIPT, { keys: [markerKey], arguments: [requestId] })
            .catch(() => undefined)
        }
        log({
          level: 'error',
          msg: 'worker graph projection failed',
          requestId,
          errName: error instanceof Error ? error.name : 'UnknownError',
          errCode:
            error instanceof Error && 'code' in error && typeof error.code === 'string'
              ? error.code
              : undefined,
          errMessage: toSafeErrorMessage(error),
        })
        return { status: 'failed' as const }
      }
    }
  )
  if (outcome.status === 'skipped') {
    log({
      level: 'info',
      msg: 'worker graph projection skipped because another run is active',
      requestId,
    })
    return { status: 'skipped' as const }
  }
  return outcome.value
}

export const startGraphProjectionScheduler = ({
  enabled,
  configured,
  intervalMs,
  run,
  log,
  setIntervalFn = setInterval,
}: {
  enabled: boolean
  /** Credentials present: without them the projection cannot authenticate. */
  configured: boolean
  intervalMs: number
  run: () => Promise<unknown>
  log: JobLogger
  setIntervalFn?: IntervalScheduler
}) => {
  if (!enabled) {
    log({
      level: 'info',
      msg: 'worker graph projection disabled',
      reason: 'GRAPH_PROJECTION_ENABLED=false',
    })
    return null
  }
  if (!configured) {
    log({
      level: 'warn',
      msg: 'worker graph projection not started',
      reason: 'NEO4J_USERNAME or NEO4J_PASSWORD missing',
    })
    return null
  }
  void run()
  const timer = setIntervalFn(() => {
    void run()
  }, intervalMs)
  log({
    level: 'info',
    msg: 'worker graph projection scheduler started',
    schedulerIntervalMs: intervalMs,
  })
  return timer
}
