#!/usr/bin/env bun
/**
 * Operates the serving graph (Neo4j), a projection of the assertion journal in PostgreSQL
 * (docs/finance-os-intelligence/04 §3 and §16). The journal is the source of truth: a rebuild
 * deletes only the projection's `FoEntity` nodes and replays the journal, then compares the result
 * with the journal and records a graph snapshot.
 *
 * Usage, from a checkout with dependencies installed:
 *
 *   DATABASE_URL=postgres://... GRAPH_PROJECTION_HTTP_URL=http://neo4j:7474 \
 *     NEO4J_USERNAME=neo4j NEO4J_PASSWORD=... bun scripts/graph-projection.ts <command>
 *
 * Commands: status (lag behind the journal), catch-up (project new statements),
 * verify (compare with the journal, record a snapshot), rebuild (from the journal, then verify).
 * catch-up and rebuild write the projection: they take the worker's Redis lock (REDIS_URL), so
 * they never run while the worker projects; without REDIS_URL they require `--without-lock`,
 * which states that the worker's projection is switched off (GRAPH_PROJECTION_ENABLED=false).
 * Exit code: 0 succeeded, 1 failed, drifted or locked by the worker, 2 misconfigured.
 */
import { randomUUID } from 'node:crypto'
import {
  GRAPH_PROJECTION_LOCK_KEY,
  GRAPH_PROJECTION_LOCK_TTL_SECONDS,
} from '../apps/worker/src/intelligence/graph-projection-job'
import { createDbClient } from '../packages/db/src/client'
import { createNeo4jHttpClient } from '../packages/db/src/graph-projection/neo4j-http'
import { createGraphProjector } from '../packages/db/src/graph-projection/projector'
import { createGraphJournalRepository } from '../packages/db/src/research/repository'
import { createRedisClient, withRedisLock } from '../packages/redis/src/index'

const COMMANDS = ['status', 'catch-up', 'verify', 'rebuild'] as const
type Command = (typeof COMMANDS)[number]

const log = (event: Record<string, unknown> & { level: string; msg: string }) => {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    service: 'graph-projection',
    ...event,
  })
  if (event.level === 'error' || event.level === 'warn') console.error(line)
  else console.log(line)
}

const command = process.argv[2] as Command | undefined
const { DATABASE_URL, GRAPH_PROJECTION_HTTP_URL, NEO4J_USERNAME, NEO4J_PASSWORD, REDIS_URL } =
  process.env
const writes = command === 'catch-up' || command === 'rebuild'
const withoutLock = process.argv.includes('--without-lock')
if (!command || !COMMANDS.includes(command)) {
  log({
    level: 'error',
    msg: 'graph projection aborted',
    reason: `command must be one of ${COMMANDS.join(', ')}`,
  })
  process.exit(2)
}
if (!DATABASE_URL || !GRAPH_PROJECTION_HTTP_URL || !NEO4J_USERNAME || !NEO4J_PASSWORD) {
  log({
    level: 'error',
    msg: 'graph projection aborted',
    reason:
      'DATABASE_URL, GRAPH_PROJECTION_HTTP_URL, NEO4J_USERNAME and NEO4J_PASSWORD are required',
  })
  process.exit(2)
}

if (writes && !REDIS_URL && !withoutLock) {
  log({
    level: 'error',
    msg: 'graph projection aborted',
    reason:
      'catch-up and rebuild need REDIS_URL (worker lock), or --without-lock once GRAPH_PROJECTION_ENABLED=false on the worker',
  })
  process.exit(2)
}

const client = createDbClient(DATABASE_URL)
const projector = createGraphProjector({
  neo4j: createNeo4jHttpClient({
    url: GRAPH_PROJECTION_HTTP_URL,
    username: NEO4J_USERNAME,
    password: NEO4J_PASSWORD,
    timeoutMs: 120_000,
  }),
  journal: createGraphJournalRepository(client.db),
  now: () => new Date(),
  newId: () => randomUUID(),
})

/** Runs a write under the worker's lock; `null` when the worker holds it. */
const underWorkerLock = async <TValue>(run: () => Promise<TValue>): Promise<TValue | null> => {
  if (!REDIS_URL || withoutLock) return run()
  const redis = createRedisClient(REDIS_URL)
  await redis.connect()
  try {
    const outcome = await withRedisLock(
      {
        client: redis.client,
        key: GRAPH_PROJECTION_LOCK_KEY,
        ttlSeconds: GRAPH_PROJECTION_LOCK_TTL_SECONDS,
        log,
      },
      run
    )
    return outcome.status === 'skipped' ? null : outcome.value
  } finally {
    await redis.close()
  }
}

let exitCode = 0
try {
  if (command === 'status') {
    log({ level: 'info', msg: 'graph projection status', ...(await projector.status()) })
  } else if (command === 'catch-up') {
    const result = await underWorkerLock(async () => {
      await projector.ensureSchema()
      return projector.catchUp()
    })
    if (!result) {
      log({ level: 'error', msg: 'graph projection locked by the worker, retry later' })
      exitCode = 1
    } else {
      log({
        level: result.status === 'rebuild_required' ? 'warn' : 'info',
        msg: 'graph projection caught up',
        ...result,
      })
      if (result.status === 'rebuild_required') exitCode = 1
    }
  } else if (command === 'verify') {
    const result = await projector.verify()
    log({ level: result.ok ? 'info' : 'error', msg: 'graph projection verified', ...result })
    if (!result.ok) exitCode = 1
  } else {
    const result = await underWorkerLock(() => projector.rebuild())
    if (!result) {
      log({ level: 'error', msg: 'graph projection locked by the worker, retry later' })
      exitCode = 1
    } else {
      log({
        level: result.verification.ok ? 'info' : 'error',
        msg: 'graph projection rebuilt',
        projected: result.projected,
        lastAssertionId: result.lastAssertionId,
        ...result.verification,
      })
      if (!result.verification.ok) exitCode = 1
    }
  }
} catch (error) {
  log({
    level: 'error',
    msg: 'graph projection failed',
    errName: error instanceof Error ? error.name : 'UnknownError',
    errCode: error instanceof Error && 'code' in error ? String(error.code) : undefined,
  })
  exitCode = 1
} finally {
  await client.close()
}
process.exit(exitCode)
