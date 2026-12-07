import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { createDbClient, schema } from '@finance-os/db'
import { createDecisionRepository } from '@finance-os/db/decision'
import { createGraphProjector, createNeo4jHttpClient } from '@finance-os/db/graph-projection'
import { createLedgerRepository } from '@finance-os/db/ledger'
import { createProductionHealthRepository } from '@finance-os/db/ops'
import { createGraphJournalRepository } from '@finance-os/db/research'
import { pickReliabilityEnv } from '@finance-os/env'
import {
  EXTERNAL_INVESTMENTS_JOB_QUEUE_KEY,
  parseExternalInvestmentsJob,
} from '@finance-os/external-investments'
import { readReliabilityConfig } from '@finance-os/integrations'
import {
  createPowensClient,
  decryptString,
  POWENS_JOB_QUEUE_KEY,
  type PowensAccount,
  PowensApiError,
  type PowensJob,
  type PowensTransaction,
  parsePowensJob,
  serializePowensJob,
} from '@finance-os/powens'
import { buildRuntimeHealthWithFlags, resolveRuntimeVersion } from '@finance-os/prelude'
import { createRedisClient, withRedisLock } from '@finance-os/redis'
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import {
  startDashboardAdvisorScheduler,
  triggerDashboardAdvisorDailyRun,
} from './advisor-daily-scheduler'
import {
  startAttentionRebuildScheduler,
  triggerAttentionRebuild,
} from './attention-rebuild-scheduler'
import { startChessScheduler } from './chess'
import { type ConnectionSyncParams, createConnectionSync } from './connection-sync'
import {
  startDailyIntelligenceScheduler,
  triggerDailyIntelligenceRun,
} from './daily-intelligence-scheduler'
import { env } from './env'
import { createExternalInvestmentsSyncWorker } from './external-investments-sync'
import { buildWorkerFeatureFlagsAudit } from './feature-flags-audit'
import { startForecastJobs } from './forecasts/job'
import { writeHeartbeatFile } from './heartbeat-file'
import {
  createHomeEnergyJob,
  HOME_ENERGY_LOCK_KEY,
  HOME_ENERGY_LOCK_TTL_SECONDS,
  startHomeEnergyScheduler,
} from './home/home-energy-job'
import { createHomeEnergyRepository } from './home/repository'
import {
  startDecisionCycleScheduler,
  triggerDecisionCycle,
} from './intelligence/decision-cycle-scheduler'
import {
  runGraphProjection,
  startGraphProjectionScheduler,
} from './intelligence/graph-projection-job'
import { relayDueNotifications, startNotificationRelay } from './intelligence/notification-relay'
import { mapPowensSync, type PowensLedgerTransactionRow } from './ledger/powens'
import { createLedgerWriter } from './ledger/writer'
import {
  startDashboardMarketsScheduler,
  triggerDashboardMarketsRefresh,
} from './market-refresh-scheduler'
import { startDashboardNewsScheduler, triggerDashboardNewsIngest } from './news-ingest-scheduler'
import { logWorkerEvent } from './observability/logger'
import { toSafeErrorMessage } from './observability/safe-error-message'
import {
  runProductionHealthAlerts,
  startProductionHealthAlerts,
} from './ops/production-health-alerts'
import { startPostMortemScheduler, triggerAdvisorPostMortemRun } from './post-mortem-scheduler'
import {
  collectNormalizedIbans,
  dedupePowensAccountRows,
  normalizePowensIban,
} from './powens-account-dedupe'
import { resolveAssetTypeFromPowensAccountType } from './powens-account-type'
import { upsertPowensAccountAssets } from './powens-asset-upsert'
import { startPowensAutoSyncScheduler } from './powens-auto-sync-scheduler'
import {
  fetchPowensAccountInvestments,
  mirrorPowensInvestmentPositions,
} from './powens-investments-sync'
import {
  buildProviderRawImportRow,
  deriveAccountBalance,
  deriveAccountMetadata,
  derivePowensTransactionFields,
  deriveTransactionProviderObjectAt,
  type ProviderRawImportInsert,
} from './raw-import'
import { shouldRunReconnectRecoverySync } from './reconnect-recovery'
import { createWorkerReliability } from './reliability/create-reliability-runtime'
import {
  chessTickRunReports,
  type CollectorRunReport,
  COLLECTOR_PROVIDERS,
  createCollectorRunAdapter,
  homeRunReport,
  riftNormalizerRunReport,
} from './reliability/domain-adapters'
import { powensRunReport } from './reliability/finance-adapters'
import { runReliabilityPass, startReliabilityLoop } from './reliability/reliability-loop'
import { startRiftNormalizer } from './rift/register'
import { startSocialSignalScheduler, triggerSocialSignalIngest } from './social-signal-scheduler'
import { detectSyncIntegrityIssues } from './sync-integrity-checks'
import {
  type PersistedSyncReasonCode,
  type PersistedSyncStatus,
  resolvePersistedSyncSnapshot,
} from './sync-status-persistence'
import { parseDisabledProviders, resolveSyncWindow } from './sync-window'
import { detectTransactionGaps } from './transaction-gap-detection'
import { startXDailySyncScheduler, triggerXDailySync } from './x-twitter-daily-sync-scheduler'

const dbClient = createDbClient(env.DATABASE_URL)
const redisClient = createRedisClient(env.REDIS_URL)
const powensClient = createPowensClient({
  baseUrl: env.POWENS_BASE_URL,
  clientId: env.POWENS_CLIENT_ID,
  clientSecret: env.POWENS_CLIENT_SECRET,
  userAgent: 'finance-os-worker/1.0',
  maxRetries: 2,
})
const externalInvestmentsSyncWorker = createExternalInvestmentsSyncWorker({
  db: dbClient.db,
  redisClient: redisClient.client,
  env,
  log: logWorkerEvent,
})
const ledgerWriter = createLedgerWriter({
  ledger: createLedgerRepository(dbClient.db),
  log: logWorkerEvent,
})
const decisionRepository = createDecisionRepository(dbClient.db)
const reliabilityConfig = readReliabilityConfig(pickReliabilityEnv(env))
const reliability = createWorkerReliability({
  db: dbClient.db,
  decision: decisionRepository,
  config: reliabilityConfig,
  env: process.env,
  log: logWorkerEvent,
  environment: { ci: process.env.CI === 'true', container: true },
})
let reliabilityTimer: ReturnType<typeof setInterval> | null = null
// Go collector runs (ingest_cursor 'run:last'), recorded once each by the reliability loop.
const collectorRuns = createCollectorRunAdapter({
  readLastRuns: async () => {
    const rows = (await dbClient.db.execute(sql`
      select provider, cursor from ingest_cursor
      where scope_key = 'run:last' and provider in (${sql.join(
        COLLECTOR_PROVIDERS.map(provider => sql`${provider}`),
        sql`, `
      )})`)) as unknown as ReadonlyArray<{ provider: string; cursor: CollectorRunReport | null }>
    return rows.map(row => ({ provider: row.provider, report: row.cursor ?? {} }))
  },
  recordRun: run => reliability.reporter.recordRun(run),
  log: logWorkerEvent,
})

const TRANSACTION_BATCH_SIZE = 800
const POWENS_TRANSACTION_PAGE_LIMIT = 250
const LOCK_TTL_SECONDS = 15 * 60
const CONNECTION_LOCK_PREFIX = 'powens:lock:connection:'
const DEFAULT_SYNC_WINDOW_DAYS = 90
const FULL_RESYNC_WINDOW_DAYS = 3650
const INCREMENTAL_LOOKBACK_DAYS = env.POWENS_SYNC_INCREMENTAL_LOOKBACK_DAYS
const FORCE_FULL_SYNC_MODE = env.POWENS_FORCE_FULL_SYNC
const DISABLED_SYNC_PROVIDERS = parseDisabledProviders(env.POWENS_SYNC_DISABLED_PROVIDERS)
const TRANSACTION_GAP_THRESHOLD_DAYS = 45
const MAX_TRANSACTION_GAP_DETAILS = 5
const MAX_INTEGRITY_ISSUE_DETAILS = 5
const RECONNECT_REQUIRED_STATUS_CODES = new Set([401, 403])
const METRIC_RETENTION_SECONDS = 3 * 24 * 60 * 60
const SYNC_COUNT_METRIC_PREFIX = 'powens:metrics:sync:count:'
const SYNC_STATUS_COUNT_METRIC_PREFIX = 'powens:metrics:sync_status:count:'
const POWENS_CALLS_METRIC_PREFIX = 'powens:metrics:powens_calls:count:'
const LAST_SYNC_STARTED_AT_KEY = 'powens:metrics:sync:last_started_at'
const LAST_SYNC_STARTED_CONNECTION_KEY = 'powens:metrics:sync:last_started_connection'
const LAST_SYNC_ENDED_AT_KEY = 'powens:metrics:sync:last_ended_at'
const LAST_SYNC_ENDED_CONNECTION_KEY = 'powens:metrics:sync:last_ended_connection'
const LAST_SYNC_RESULT_KEY = 'powens:metrics:sync:last_result'
const SYNC_RUNS_LIST_KEY = 'powens:metrics:sync:runs'
const SYNC_RUN_KEY_PREFIX = 'powens:metrics:sync:run:'
const NOTIFICATION_DELIVERY_METRIC_PREFIX = 'notifications:metrics:delivery:count:'
const SYNC_RUN_RETENTION_SECONDS = 30 * 24 * 60 * 60
const SYNC_RUN_MAX_ITEMS = 40
const WORKER_HEALTHCHECK_FILE = process.env.WORKER_HEALTHCHECK_FILE ?? '/tmp/worker-heartbeat'
const WORKER_STATUS_HOST = '127.0.0.1'
const WORKER_STATUS_PORT = 3002

let heartbeatTimer: ReturnType<typeof setInterval> | null = null
let schedulerTimer: ReturnType<typeof setInterval> | null = null
let newsSchedulerTimer: ReturnType<typeof setInterval> | null = null
let marketSchedulerTimer: ReturnType<typeof setInterval> | null = null
let advisorSchedulerTimer: ReturnType<typeof setInterval> | null = null
let dailyIntelligenceSchedulerTimer: ReturnType<typeof setInterval> | null = null
let postMortemSchedulerTimer: ReturnType<typeof setInterval> | null = null
let socialSchedulerTimer: ReturnType<typeof setInterval> | null = null
let attentionSchedulerTimer: ReturnType<typeof setInterval> | null = null
let decisionCycleTimer: ReturnType<typeof setInterval> | null = null
let notificationRelayTimer: ReturnType<typeof setInterval> | null = null
let graphProjectionTimer: ReturnType<typeof setInterval> | null = null
let productionHealthTimer: ReturnType<typeof setInterval> | null = null
let statusServer: Server | null = null
let keepRunning = true

const pingDatabase = async () => {
  const result = await dbClient.sql<{ now: string }[]>`
    select now()::text as now
  `

  return result[0]?.now ?? null
}

const resolveWorkerVersion = () =>
  resolveRuntimeVersion({
    service: 'worker',
    nodeEnv: env.NODE_ENV,
    gitSha: process.env.GIT_SHA,
    gitTag: process.env.GIT_TAG,
    buildTime: process.env.BUILD_TIME,
    appCommitSha: process.env.APP_COMMIT_SHA ?? null,
    appVersion: process.env.APP_VERSION ?? null,
    safeModeActive: env.EXTERNAL_INTEGRATIONS_SAFE_MODE,
  })

const sendJson = (
  response: import('node:http').ServerResponse,
  statusCode: number,
  body: unknown
) => {
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(body))
}

const startStatusServer = () => {
  statusServer = createServer((request, response) => {
    const pathname = request.url
      ? new URL(request.url, `http://${WORKER_STATUS_HOST}:${WORKER_STATUS_PORT}`).pathname
      : '/'

    if (pathname === '/health') {
      sendJson(
        response,
        200,
        buildRuntimeHealthWithFlags('worker', {
          safeModeActive: env.EXTERNAL_INTEGRATIONS_SAFE_MODE,
        })
      )
      return
    }

    if (pathname === '/version') {
      sendJson(response, 200, resolveWorkerVersion())
      return
    }

    response.writeHead(404)
    response.end('Not Found')
  })

  statusServer.listen(WORKER_STATUS_PORT, WORKER_STATUS_HOST)
  logWorkerEvent({
    level: 'info',
    msg: 'worker status server listening',
    host: WORKER_STATUS_HOST,
    port: WORKER_STATUS_PORT,
  })
}

const formatDate = (value: Date) => value.toISOString().slice(0, 10)

const toStringValue = (value: unknown) => {
  if (typeof value === 'string') {
    return value
  }

  if (typeof value === 'number' || typeof value === 'bigint') {
    return String(value)
  }

  return null
}

const safeString = (value: unknown, fallback: string) => {
  const parsed = toStringValue(value)
  if (!parsed || parsed.length === 0) {
    return fallback
  }

  return parsed
}

const parseCurrency = (value: unknown, fallback: string) => {
  if (typeof value === 'string' && value.length > 0) {
    return value
  }

  if (
    value &&
    typeof value === 'object' &&
    'id' in value &&
    typeof value.id === 'string' &&
    value.id.length > 0
  ) {
    return value.id
  }

  return fallback
}

const parseAccountType = (value: unknown) => {
  if (typeof value === 'string' && value.length > 0) {
    return value
  }

  if (
    value &&
    typeof value === 'object' &&
    'name' in value &&
    typeof value.name === 'string' &&
    value.name.length > 0
  ) {
    return value.name
  }

  if (
    value &&
    typeof value === 'object' &&
    'id' in value &&
    typeof value.id === 'string' &&
    value.id.length > 0
  ) {
    return value.id
  }

  return null
}

const parseEnabledFlag = (disabled: PowensAccount['disabled']) => {
  if (typeof disabled === 'boolean') {
    return !disabled
  }

  if (typeof disabled === 'number') {
    return disabled === 0
  }

  return true
}

const toConnectionStatus = (error: unknown): 'error' | 'reconnect_required' => {
  if (error instanceof PowensApiError && error.statusCode !== null) {
    if (RECONNECT_REQUIRED_STATUS_CODES.has(error.statusCode)) {
      return 'reconnect_required'
    }
  }

  return 'error'
}

const toErrorFingerprint = (message: string) => {
  const normalized = message
    .toLowerCase()
    .replace(/\b\d+\b/g, '#')
    .replace(/[a-f0-9]{8,}/g, '#')
    .replace(/\s+/g, ' ')
    .trim()

  if (!normalized) {
    return 'unknown_error'
  }

  return normalized.slice(0, 120)
}

const updateHeartbeatFile = async () => {
  try {
    await writeHeartbeatFile(WORKER_HEALTHCHECK_FILE, Date.now())
  } catch (error) {
    logWorkerEvent({
      level: 'error',
      msg: 'worker heartbeat file update failed',
      healthcheckFile: WORKER_HEALTHCHECK_FILE,
      errMessage: toSafeErrorMessage(error),
    })
  }
}

const metricDaySuffix = () => formatDate(new Date())

const incrementDailyMetric = async (prefix: string) => {
  const key = `${prefix}${metricDaySuffix()}`
  await redisClient.client.incr(key)
  await redisClient.client.expire(key, METRIC_RETENTION_SECONDS)
}

const recordLastSyncStarted = async (connectionId: string) => {
  const timestamp = new Date().toISOString()
  await Promise.all([
    redisClient.client.set(LAST_SYNC_STARTED_AT_KEY, timestamp),
    redisClient.client.set(LAST_SYNC_STARTED_CONNECTION_KEY, connectionId),
  ])
}

const recordLastSyncEnded = async (params: {
  connectionId: string
  result: 'success' | 'error' | 'reconnect_required'
}) => {
  const timestamp = new Date().toISOString()
  await Promise.all([
    redisClient.client.set(LAST_SYNC_ENDED_AT_KEY, timestamp),
    redisClient.client.set(LAST_SYNC_ENDED_CONNECTION_KEY, params.connectionId),
    redisClient.client.set(LAST_SYNC_RESULT_KEY, params.result),
  ])
}

type SyncRunResult = 'success' | 'error' | 'reconnect_required'

type StoredSyncRun = {
  id: string
  requestId: string | null
  connectionId: string
  startedAt: string
  endedAt: string | null
  result: SyncRunResult | 'running'
  errorMessage?: string
  errorFingerprint?: string
}

const syncRunKey = (runId: string) => `${SYNC_RUN_KEY_PREFIX}${runId}`

const recordSyncRunStarted = async (params: { connectionId: string; requestId?: string }) => {
  const run: StoredSyncRun = {
    id: randomUUID(),
    requestId: params.requestId ?? null,
    connectionId: params.connectionId,
    startedAt: new Date().toISOString(),
    endedAt: null,
    result: 'running',
  }

  const runKey = syncRunKey(run.id)
  await Promise.all([
    redisClient.client.set(runKey, JSON.stringify(run), {
      EX: SYNC_RUN_RETENTION_SECONDS,
    }),
    redisClient.client.lPush(SYNC_RUNS_LIST_KEY, run.id),
    redisClient.client.lTrim(SYNC_RUNS_LIST_KEY, 0, SYNC_RUN_MAX_ITEMS - 1),
    redisClient.client.expire(SYNC_RUNS_LIST_KEY, SYNC_RUN_RETENTION_SECONDS),
  ])

  return run.id
}

const recordSyncRunEnded = async (params: {
  runId: string
  result: SyncRunResult
  errorMessage?: string
  errorFingerprint?: string
}) => {
  const runKey = syncRunKey(params.runId)
  const raw = await redisClient.client.get(runKey)
  if (!raw) {
    return
  }

  try {
    const parsed = JSON.parse(raw) as StoredSyncRun
    const updatedRun: StoredSyncRun = {
      ...parsed,
      endedAt: new Date().toISOString(),
      result: params.result,
      ...(params.errorMessage ? { errorMessage: params.errorMessage } : {}),
      ...(params.errorFingerprint ? { errorFingerprint: params.errorFingerprint } : {}),
    }
    // Reliability runtime (fire and forget: the reporter never rejects).
    void reliability.reporter.recordRun(
      powensRunReport({
        result: params.result,
        durationMs: Math.max(
          0,
          Date.parse(updatedRun.endedAt ?? '') - Date.parse(parsed.startedAt)
        ),
        requestId: parsed.requestId ?? 'n/a',
      })
    )

    await redisClient.client.set(runKey, JSON.stringify(updatedRun), {
      EX: SYNC_RUN_RETENTION_SECONDS,
    })
  } catch {
    // Ignore malformed metric payloads.
  }
}

const recordPowensCall = async () => {
  await incrementDailyMetric(POWENS_CALLS_METRIC_PREFIX)
}

const incrementPersistedSyncMetric = async (params: {
  status: PersistedSyncStatus
  reasonCode: PersistedSyncReasonCode
}) => {
  await incrementDailyMetric(
    `${SYNC_STATUS_COUNT_METRIC_PREFIX}${params.status}:${params.reasonCode}:`
  )
}

const logPersistedSyncTransition = (params: {
  source: string
  provider: string
  connectionId: string
  requestId?: string
  previousStatus: PersistedSyncStatus | null
  previousReasonCode: PersistedSyncReasonCode | null
  nextStatus: PersistedSyncStatus
  nextReasonCode: PersistedSyncReasonCode
}) => {
  logWorkerEvent({
    level: 'info',
    msg: 'worker persisted sync snapshot transition',
    source: params.source,
    provider: params.provider,
    connectionId: params.connectionId,
    requestId: params.requestId ?? 'n/a',
    previousStatus: params.previousStatus ?? 'UNKNOWN',
    previousReasonCode: params.previousReasonCode ?? 'UNKNOWN',
    nextStatus: params.nextStatus,
    nextReasonCode: params.nextReasonCode,
    changed:
      params.previousStatus !== params.nextStatus ||
      params.previousReasonCode !== params.nextReasonCode,
  })
}

const dedupeRowsByKey = <T>(rows: T[], getKey: (row: T) => string): T[] => {
  if (rows.length <= 1) {
    return rows
  }

  const indexByKey = new Map<string, number>()
  const dedupedRows: T[] = []

  for (const row of rows) {
    const key = getKey(row)
    const existingIndex = indexByKey.get(key)

    if (existingIndex === undefined) {
      indexByKey.set(key, dedupedRows.length)
      dedupedRows.push(row)
      continue
    }

    dedupedRows[existingIndex] = row
  }

  return dedupedRows
}

const disableSupersededPowensAccounts = async ({
  connectionId,
  accounts,
  now,
}: {
  connectionId: string
  accounts: Array<{
    iban: string | null
    enabled: boolean
  }>
  now: Date
}) => {
  const activeIbans = collectNormalizedIbans(accounts.filter(account => account.enabled))
  if (activeIbans.size === 0) {
    return
  }

  const existingAccounts = await dbClient.db
    .select({
      powensConnectionId: schema.financialAccount.powensConnectionId,
      powensAccountId: schema.financialAccount.powensAccountId,
      iban: schema.financialAccount.iban,
    })
    .from(schema.financialAccount)
    .where(
      and(
        eq(schema.financialAccount.provider, 'powens'),
        eq(schema.financialAccount.enabled, true),
        ne(schema.financialAccount.powensConnectionId, connectionId)
      )
    )

  const supersededAccounts = existingAccounts.filter(account => {
    const normalizedIban = normalizePowensIban(account.iban)
    return normalizedIban ? activeIbans.has(normalizedIban) : false
  })

  if (supersededAccounts.length === 0) {
    return
  }

  const supersededAccountIds = [
    ...new Set(supersededAccounts.map(account => account.powensAccountId)),
  ]
  const supersededConnectionIds = [
    ...new Set(supersededAccounts.map(account => account.powensConnectionId)),
  ]

  await dbClient.db
    .update(schema.financialAccount)
    .set({
      enabled: false,
      updatedAt: now,
    })
    .where(
      and(
        inArray(schema.financialAccount.powensAccountId, supersededAccountIds),
        inArray(schema.financialAccount.powensConnectionId, supersededConnectionIds)
      )
    )

  await dbClient.db
    .update(schema.asset)
    .set({
      enabled: false,
      updatedAt: now,
    })
    .where(
      and(
        inArray(schema.asset.powensAccountId, supersededAccountIds),
        inArray(schema.asset.powensConnectionId, supersededConnectionIds)
      )
    )

  const remainingActiveRows = await dbClient.db
    .select({
      powensConnectionId: schema.financialAccount.powensConnectionId,
      activeAccountCount: sql<number>`count(*)::int`,
    })
    .from(schema.financialAccount)
    .where(
      and(
        inArray(schema.financialAccount.powensConnectionId, supersededConnectionIds),
        eq(schema.financialAccount.enabled, true)
      )
    )
    .groupBy(schema.financialAccount.powensConnectionId)

  const activeConnectionIds = new Set(
    remainingActiveRows.filter(row => row.activeAccountCount > 0).map(row => row.powensConnectionId)
  )
  const fullySupersededConnectionIds = supersededConnectionIds.filter(
    supersededConnectionId => !activeConnectionIds.has(supersededConnectionId)
  )

  if (fullySupersededConnectionIds.length > 0) {
    await dbClient.db
      .update(schema.powensConnection)
      .set({
        archivedAt: now,
        archivedReason: 'duplicate_account_replaced',
        updatedAt: now,
      })
      .where(
        and(
          inArray(schema.powensConnection.powensConnectionId, fullySupersededConnectionIds),
          isNull(schema.powensConnection.archivedAt)
        )
      )
  }

  logWorkerEvent({
    level: 'info',
    msg: 'worker disabled superseded Powens accounts',
    connectionId,
    supersededAccountCount: supersededAccountIds.length,
    supersededConnectionCount: fullySupersededConnectionIds.length,
  })
}

const upsertAccounts = async (connectionId: string, accounts: PowensAccount[]) => {
  if (accounts.length === 0) {
    return []
  }

  const now = new Date()

  const normalizedAccounts = accounts
    .map(account => {
      const accountId = toStringValue(account.id)
      if (!accountId) {
        return null
      }

      const parsedAccountType = parseAccountType(account.type)

      return {
        assetType: resolveAssetTypeFromPowensAccountType(account.type),
        source: 'banking',
        provider: 'powens',
        providerConnectionId: connectionId,
        providerAccountId: accountId,
        powensAccountId: accountId,
        powensConnectionId: connectionId,
        name: safeString(account.name, `Compte ${accountId}`),
        iban: typeof account.iban === 'string' && account.iban.length > 0 ? account.iban : null,
        currency: parseCurrency(account.currency, 'EUR'),
        type: parsedAccountType,
        enabled: parseEnabledFlag(account.disabled),
        balance: deriveAccountBalance(account),
        metadata: deriveAccountMetadata(account),
        raw: account,
        updatedAt: now,
      }
    })
    .filter(value => value !== null)

  if (normalizedAccounts.length === 0) {
    return []
  }

  const dedupedAccounts = dedupePowensAccountRows(normalizedAccounts)

  await disableSupersededPowensAccounts({
    connectionId,
    accounts: dedupedAccounts,
    now,
  })

  const accountValues = dedupedAccounts.map(account => ({
    source: account.source,
    provider: account.provider,
    providerConnectionId: account.providerConnectionId,
    providerAccountId: account.providerAccountId,
    powensAccountId: account.powensAccountId,
    powensConnectionId: account.powensConnectionId,
    name: account.name,
    iban: account.iban,
    currency: account.currency,
    type: account.type,
    enabled: account.enabled,
    balance: account.balance,
    metadata: account.metadata,
    raw: account.raw,
    updatedAt: account.updatedAt,
  }))

  await dbClient.db
    .insert(schema.financialAccount)
    .values(accountValues)
    .onConflictDoUpdate({
      target: schema.financialAccount.powensAccountId,
      set: {
        source: sql`excluded.source`,
        provider: sql`excluded.provider`,
        providerConnectionId: sql`excluded.provider_connection_id`,
        providerAccountId: sql`excluded.provider_account_id`,
        powensConnectionId: sql`excluded.powens_connection_id`,
        name: sql`excluded.name`,
        iban: sql`excluded.iban`,
        currency: sql`excluded.currency`,
        type: sql`excluded.type`,
        enabled: sql`excluded.enabled`,
        balance: sql`excluded.balance`,
        metadata: sql`excluded.metadata`,
        raw: sql`excluded.raw`,
        updatedAt: now,
      },
    })

  await upsertPowensAccountAssets(dbClient.db, {
    connectionId,
    accounts: dedupedAccounts,
    now,
  })

  return accountValues
}

type TransactionInsert = typeof schema.transaction.$inferInsert

const upsertProviderRawImports = async (rows: ProviderRawImportInsert[]) => {
  if (rows.length === 0) {
    return
  }

  const dedupedRows = dedupeRowsByKey(
    rows,
    row => `${row.provider}|${row.providerConnectionId}|${row.objectType}|${row.externalObjectId}`
  )

  await dbClient.db
    .insert(schema.providerRawImport)
    .values(dedupedRows)
    .onConflictDoUpdate({
      target: [
        schema.providerRawImport.provider,
        schema.providerRawImport.providerConnectionId,
        schema.providerRawImport.objectType,
        schema.providerRawImport.externalObjectId,
      ],
      set: {
        source: sql`excluded.source`,
        parentExternalObjectId: sql`excluded.parent_external_object_id`,
        importStatus: sql`excluded.import_status`,
        providerObjectAt: sql`excluded.provider_object_at`,
        lastSeenAt: sql`excluded.last_seen_at`,
        requestId: sql`excluded.request_id`,
        payload: sql`excluded.payload`,
        payloadChecksum: sql`excluded.payload_checksum`,
      },
    })
}

const upsertTransactionsBatch = async (rows: TransactionInsert[]) => {
  if (rows.length === 0) {
    return
  }

  const withPowensId = rows.filter(row => row.powensTransactionId !== null)
  const withoutPowensId = rows.filter(row => row.powensTransactionId === null)
  const dedupedWithPowensId = dedupeRowsByKey(
    withPowensId,
    row => `${row.powensConnectionId}|${row.powensTransactionId}`
  )
  const dedupedWithoutPowensId = dedupeRowsByKey(
    withoutPowensId,
    row =>
      `${row.powensConnectionId}|${row.powensAccountId}|${row.bookingDate}|${row.amount}|${row.labelHash}`
  )

  if (dedupedWithPowensId.length > 0) {
    await dbClient.db
      .insert(schema.transaction)
      .values(dedupedWithPowensId)
      .onConflictDoUpdate({
        target: [schema.transaction.powensConnectionId, schema.transaction.powensTransactionId],
        targetWhere: sql`${schema.transaction.powensTransactionId} is not null`,
        set: {
          powensAccountId: sql`excluded.powens_account_id`,
          bookingDate: sql`excluded.booking_date`,
          amount: sql`excluded.amount`,
          currency: sql`excluded.currency`,
          label: sql`excluded.label`,
          labelHash: sql`excluded.label_hash`,
          category: sql`excluded.category`,
          merchant: sql`excluded.merchant`,
        },
      })
  }

  if (dedupedWithoutPowensId.length > 0) {
    await dbClient.db
      .insert(schema.transaction)
      .values(dedupedWithoutPowensId)
      .onConflictDoUpdate({
        target: [
          schema.transaction.powensConnectionId,
          schema.transaction.powensAccountId,
          schema.transaction.bookingDate,
          schema.transaction.amount,
          schema.transaction.labelHash,
        ],
        targetWhere: sql`${schema.transaction.powensTransactionId} is null`,
        set: {
          currency: sql`excluded.currency`,
          label: sql`excluded.label`,
          category: sql`excluded.category`,
          merchant: sql`excluded.merchant`,
        },
      })
  }
}

const buildTransactionInsert = (params: {
  connectionId: string
  accountId: string
  accountCurrency: string
  transaction: PowensTransaction
}): TransactionInsert | null => {
  const derived = derivePowensTransactionFields(params.transaction)
  if (!derived) {
    return null
  }

  const transactionId = toStringValue(params.transaction.id)

  return {
    powensTransactionId: transactionId,
    powensConnectionId: params.connectionId,
    powensAccountId: params.accountId,
    bookingDate: derived.bookingDate,
    amount: derived.amount,
    currency: parseCurrency(params.transaction.currency, params.accountCurrency),
    label: derived.label,
    labelHash: derived.labelHash,
    category: derived.category,
    merchant: derived.merchant,
  }
}

/**
 * A Powens webview session can add several banks to one Powens user, but its callback names
 * only the last connection. Every connection of that user shares the token, so a sync lists
 * them and records the ones Finance-OS never saw, then queues their sync. A connection the
 * owner disconnected (archived) is never brought back. Fail-soft: the current sync goes on.
 */
const discoverSiblingPowensConnections = async (params: {
  connectionId: string
  accessToken: string
  accessTokenEncrypted: string
  requestId?: string
}) => {
  try {
    await recordPowensCall()
    const userConnectionIds = await powensClient.listUserConnectionIds(params.accessToken)
    const candidates = userConnectionIds.filter(id => id !== params.connectionId)
    if (candidates.length === 0) {
      return
    }
    const known = await dbClient.db
      .select({ powensConnectionId: schema.powensConnection.powensConnectionId })
      .from(schema.powensConnection)
      .where(inArray(schema.powensConnection.powensConnectionId, candidates))
    const knownIds = new Set(known.map(row => row.powensConnectionId))
    const discovered = candidates.filter(id => !knownIds.has(id))
    if (discovered.length === 0) {
      return
    }
    const now = new Date()
    await dbClient.db
      .insert(schema.powensConnection)
      .values(
        discovered.map(id => ({
          source: 'banking',
          provider: 'powens',
          powensConnectionId: id,
          providerConnectionId: id,
          accessTokenEncrypted: params.accessTokenEncrypted,
          status: 'connected' as const,
          updatedAt: now,
        }))
      )
      .onConflictDoNothing({ target: schema.powensConnection.powensConnectionId })
    for (const id of discovered) {
      await redisClient.client.rPush(
        POWENS_JOB_QUEUE_KEY,
        serializePowensJob({
          type: 'powens.syncConnection',
          connectionId: id,
          ...(params.requestId !== undefined ? { requestId: params.requestId } : {}),
        })
      )
    }
    logWorkerEvent({
      level: 'info',
      msg: 'worker discovered sibling powens connections',
      connectionId: params.connectionId,
      discoveredCount: discovered.length,
      requestId: params.requestId ?? 'n/a',
    })
  } catch (error) {
    logWorkerEvent({
      level: 'warn',
      msg: 'worker sibling powens connection discovery failed',
      connectionId: params.connectionId,
      requestId: params.requestId ?? 'n/a',
      errMessage: toSafeErrorMessage(error),
    })
  }
}

const syncLockedConnection = async (
  params: ConnectionSyncParams,
  onRunRecorded: (syncId: string) => void
) => {
  const { connectionId, requestId, fullResync } = params
  const syncStart = new Date()
  const runId = await recordSyncRunStarted({
    connectionId,
    ...(requestId !== undefined ? { requestId } : {}),
  })
  onRunRecorded(String(runId))
  let connectionProvider = 'powens'
  let connectionSource = 'banking'
  let providerConnectionId = connectionId
  let previousLastSuccessAt: Date | null = null
  let previousPersistedSyncStatus: PersistedSyncStatus | null = null
  let previousPersistedSyncReasonCode: PersistedSyncReasonCode | null = null

  try {
    const [connection] = await dbClient.db
      .select({
        source: schema.powensConnection.source,
        provider: schema.powensConnection.provider,
        powensConnectionId: schema.powensConnection.powensConnectionId,
        providerConnectionId: schema.powensConnection.providerConnectionId,
        providerInstitutionName: schema.powensConnection.providerInstitutionName,
        accessTokenEncrypted: schema.powensConnection.accessTokenEncrypted,
        lastSyncStatus: schema.powensConnection.lastSyncStatus,
        lastSyncReasonCode: schema.powensConnection.lastSyncReasonCode,
        lastSyncAt: schema.powensConnection.lastSyncAt,
        lastSuccessAt: schema.powensConnection.lastSuccessAt,
      })
      .from(schema.powensConnection)
      .where(
        and(
          eq(schema.powensConnection.powensConnectionId, connectionId),
          isNull(schema.powensConnection.archivedAt)
        )
      )
      .limit(1)

    if (!connection) {
      await recordSyncRunEnded({
        runId,
        result: 'success',
      })
      logWorkerEvent({
        level: 'info',
        msg: 'worker connection sync skipped for archived or missing connection',
        connectionId,
        requestId: requestId ?? 'n/a',
        syncId: runId,
      })
      return
    }

    connectionProvider = connection.provider
    connectionSource = connection.source
    providerConnectionId = connection.providerConnectionId
    previousLastSuccessAt = connection.lastSuccessAt
    previousPersistedSyncStatus = connection.lastSyncStatus
    previousPersistedSyncReasonCode = connection.lastSyncReasonCode

    if (DISABLED_SYNC_PROVIDERS.has(connection.provider.toLowerCase())) {
      await recordSyncRunEnded({
        runId,
        result: 'success',
      })
      logWorkerEvent({
        level: 'warn',
        msg: 'worker connection sync skipped for disabled provider',
        source: connection.source,
        provider: connection.provider,
        connectionId,
        requestId: requestId ?? 'n/a',
      })
      return
    }

    await Promise.all([
      incrementDailyMetric(SYNC_COUNT_METRIC_PREFIX),
      recordLastSyncStarted(connectionId),
    ])

    await dbClient.db
      .update(schema.powensConnection)
      .set({
        status: 'syncing',
        lastSyncAttemptAt: syncStart,
        lastError: null,
        updatedAt: syncStart,
      })
      .where(eq(schema.powensConnection.powensConnectionId, connectionId))

    const accessToken = decryptString(connection.accessTokenEncrypted, env.APP_ENCRYPTION_KEY)
    await discoverSiblingPowensConnections({
      connectionId,
      accessToken,
      accessTokenEncrypted: connection.accessTokenEncrypted,
      ...(requestId !== undefined ? { requestId } : {}),
    })
    await recordPowensCall()
    const accounts = await powensClient.listConnectionAccounts(connectionId, accessToken)
    const upsertedAccounts = await upsertAccounts(connectionId, accounts)
    const normalizedAccountIds = new Set(upsertedAccounts.map(account => account.powensAccountId))
    const rawAccountImports = accounts.map(account =>
      buildProviderRawImportRow({
        source: connectionSource,
        provider: connectionProvider,
        providerConnectionId,
        objectType: 'account',
        externalObjectId: toStringValue(account.id),
        importStatus: normalizedAccountIds.has(toStringValue(account.id) ?? '')
          ? 'normalized'
          : 'failed',
        payload: account,
        importedAt: syncStart,
        lastSeenAt: syncStart,
        ...(requestId ? { requestId } : {}),
      })
    )
    await upsertProviderRawImports(rawAccountImports)

    const syncWindow = resolveSyncWindow({
      syncStart,
      lastSuccessAt: connection.lastSuccessAt,
      fullResyncRequested: fullResync === true,
      forceFullSync: FORCE_FULL_SYNC_MODE,
      incrementalLookbackDays: INCREMENTAL_LOOKBACK_DAYS,
      defaultSyncWindowDays: DEFAULT_SYNC_WINDOW_DAYS,
      fullResyncWindowDays: FULL_RESYNC_WINDOW_DAYS,
    })
    const { fromDate, maxDate } = syncWindow

    logWorkerEvent({
      level: 'info',
      msg: 'worker connection sync started',
      source: connectionSource,
      provider: connectionProvider,
      connectionId,
      requestId: requestId ?? 'n/a',
      syncId: runId,
      syncMode: syncWindow.syncMode,
      fallbackReason: syncWindow.reason,
      transactionWindowFromDate: fromDate,
      transactionWindowMaxDate: maxDate,
    })

    const accountCurrencyById = new Map<string, string>()
    for (const account of upsertedAccounts) {
      accountCurrencyById.set(account.powensAccountId, account.currency)
    }

    const batchBuffer: TransactionInsert[] = []
    // Every normalized transaction of this sync, for the ledger write after success.
    const ledgerTransactions: PowensLedgerTransactionRow[] = []
    const rawImportBatchBuffer: ProviderRawImportInsert[] = []
    const bookingDatesByAccountId = new Map<string, string[]>()
    const transactionIntegrityObservations: Array<{
      expectedAccountId: string
      observedAccountId: string | null
      transactionId: string | null
    }> = []
    let importedTransactionCount = 0
    let failedRawImportCount = rawAccountImports.filter(row => row.importStatus === 'failed').length
    let normalizedRawImportCount = rawAccountImports.length - failedRawImportCount

    for (const account of upsertedAccounts) {
      await recordPowensCall()
      const transactions = await powensClient.listAccountTransactions({
        accessToken,
        accountId: account.powensAccountId,
        minDate: fromDate,
        maxDate,
        limit: POWENS_TRANSACTION_PAGE_LIMIT,
      })
      const transactionsFetchedAt = new Date()

      const fallbackCurrency = accountCurrencyById.get(account.powensAccountId) ?? 'EUR'

      for (const transaction of transactions) {
        const observedAccountId = toStringValue(transaction.id_account)
        const transactionId = toStringValue(transaction.id)

        transactionIntegrityObservations.push({
          expectedAccountId: account.powensAccountId,
          observedAccountId,
          transactionId,
        })

        const row = buildTransactionInsert({
          connectionId,
          accountId: account.powensAccountId,
          accountCurrency: fallbackCurrency,
          transaction,
        })

        rawImportBatchBuffer.push(
          buildProviderRawImportRow({
            source: connectionSource,
            provider: connectionProvider,
            providerConnectionId,
            objectType: 'transaction',
            externalObjectId: row?.powensTransactionId ?? toStringValue(transaction.id),
            parentExternalObjectId: account.powensAccountId,
            importStatus: row ? 'normalized' : 'failed',
            payload: transaction,
            providerObjectAt: deriveTransactionProviderObjectAt(transaction),
            importedAt: syncStart,
            lastSeenAt: syncStart,
            ...(requestId ? { requestId } : {}),
          })
        )

        if (!row) {
          failedRawImportCount += 1

          if (rawImportBatchBuffer.length >= TRANSACTION_BATCH_SIZE) {
            await upsertProviderRawImports(rawImportBatchBuffer.splice(0, TRANSACTION_BATCH_SIZE))
          }

          continue
        }

        batchBuffer.push(row)
        ledgerTransactions.push({ ...row, availableAt: transactionsFetchedAt })
        const existingBookingDates = bookingDatesByAccountId.get(account.powensAccountId)
        if (existingBookingDates) {
          existingBookingDates.push(row.bookingDate)
        } else {
          bookingDatesByAccountId.set(account.powensAccountId, [row.bookingDate])
        }
        importedTransactionCount += 1
        normalizedRawImportCount += 1

        if (batchBuffer.length >= TRANSACTION_BATCH_SIZE) {
          await upsertTransactionsBatch(batchBuffer.splice(0, TRANSACTION_BATCH_SIZE))
        }

        if (rawImportBatchBuffer.length >= TRANSACTION_BATCH_SIZE) {
          await upsertProviderRawImports(rawImportBatchBuffer.splice(0, TRANSACTION_BATCH_SIZE))
        }
      }
    }

    if (batchBuffer.length > 0) {
      await upsertTransactionsBatch(batchBuffer)
    }

    if (rawImportBatchBuffer.length > 0) {
      await upsertProviderRawImports(rawImportBatchBuffer)
    }

    // Investment lines of PEA/CTO/life insurance/PER accounts: their balance
    // is invested, not cash. A failed read degrades that account only.
    const investmentsByAccountId = await fetchPowensAccountInvestments({
      accounts: upsertedAccounts,
      listAccountInvestments: accountId =>
        powensClient.listAccountInvestments(accountId, accessToken),
      beforeCall: recordPowensCall,
      onFailure: failure =>
        logWorkerEvent({
          level: 'warn',
          msg: 'worker powens investments unavailable',
          connectionId,
          requestId: requestId ?? 'n/a',
          syncId: runId,
          reason: failure.reason,
          statusCode: failure.statusCode ?? 'n/a',
        }),
    })
    try {
      await mirrorPowensInvestmentPositions(dbClient.db, {
        connectionId,
        accounts: upsertedAccounts,
        investments: investmentsByAccountId,
        now: new Date(),
      })
    } catch (error) {
      logWorkerEvent({
        level: 'warn',
        msg: 'worker powens investment positions mirror failed',
        connectionId,
        requestId: requestId ?? 'n/a',
        syncId: runId,
        errMessage: toSafeErrorMessage(error),
      })
    }

    const transactionGaps = [...bookingDatesByAccountId.entries()].flatMap(
      ([accountId, bookingDates]) =>
        detectTransactionGaps({
          accountId,
          bookingDates,
          thresholdDays: TRANSACTION_GAP_THRESHOLD_DAYS,
        })
    )
    const integrityIssues = detectSyncIntegrityIssues({
      accounts: upsertedAccounts.map(account => ({
        powensAccountId: account.powensAccountId,
        balance: account.balance,
      })),
      transactions: transactionIntegrityObservations,
    })

    const successAt = new Date()
    const syncSnapshot = resolvePersistedSyncSnapshot({
      result: 'success',
      rawImportFailedCount: failedRawImportCount,
      transactionGapCount: transactionGaps.length,
      integrityIssueCount: integrityIssues.length,
    })
    await dbClient.db
      .update(schema.powensConnection)
      .set({
        status: 'connected',
        lastSyncAt: successAt,
        lastSuccessAt: successAt,
        lastError: null,
        ...(env.SYNC_STATUS_PERSISTENCE_ENABLED
          ? {
              lastSyncStatus: syncSnapshot.status,
              lastSyncReasonCode: syncSnapshot.reasonCode,
            }
          : {}),
        syncMetadata: {
          accountCount: upsertedAccounts.length,
          importedTransactionCount,
          rawImportCount: normalizedRawImportCount + failedRawImportCount,
          rawImportFailedCount: failedRawImportCount,
          rawImportNormalizedCount: normalizedRawImportCount,
          transactionGapDetected: transactionGaps.length > 0,
          transactionGapCount: transactionGaps.length,
          transactionGapThresholdDays: TRANSACTION_GAP_THRESHOLD_DAYS,
          transactionGapSample: transactionGaps.slice(0, MAX_TRANSACTION_GAP_DETAILS),
          integrityIssueDetected: integrityIssues.length > 0,
          integrityIssueCount: integrityIssues.length,
          integrityIssueSample: integrityIssues.slice(0, MAX_INTEGRITY_ISSUE_DETAILS),
          transactionWindow: {
            fromDate,
            maxDate,
          },
          syncMode: syncWindow.syncMode,
          fallbackReason: syncWindow.reason,
          lastRunResult: 'success',
          lastRunFinishedAt: successAt.toISOString(),
        },
        updatedAt: successAt,
      })
      .where(eq(schema.powensConnection.powensConnectionId, connectionId))

    await recordLastSyncEnded({
      connectionId,
      result: 'success',
    })
    await recordSyncRunEnded({
      runId,
      result: 'success',
    })
    if (env.SYNC_STATUS_PERSISTENCE_ENABLED) {
      await incrementPersistedSyncMetric(syncSnapshot)
      logPersistedSyncTransition({
        source: connectionSource,
        provider: connectionProvider,
        connectionId,
        ...(requestId ? { requestId } : {}),
        previousStatus: previousPersistedSyncStatus,
        previousReasonCode: previousPersistedSyncReasonCode,
        nextStatus: syncSnapshot.status,
        nextReasonCode: syncSnapshot.reasonCode,
      })
    }
    logWorkerEvent({
      level: 'info',
      msg: 'worker connection sync succeeded',
      source: connectionSource,
      provider: connectionProvider,
      connectionId,
      requestId: requestId ?? 'n/a',
      syncId: runId,
      syncMode: syncWindow.syncMode,
      fallbackReason: syncWindow.reason,
      importedAccountCount: upsertedAccounts.length,
      importedTransactionCount,
      rawImportCount: normalizedRawImportCount + failedRawImportCount,
      rawImportFailedCount: failedRawImportCount,
      transactionGapCount: transactionGaps.length,
      integrityIssueCount: integrityIssues.length,
    })

    // Double write into the point-in-time ledger once the legacy writes have
    // succeeded. Fail-soft: the writer catches and logs its own failures.
    await ledgerWriter.ingest(
      {
        source: 'powens',
        kind: 'powens.connection_sync',
        ...(requestId ? { requestId } : {}),
        logContext: { connectionId, syncId: runId },
      },
      () => [
        mapPowensSync({
          institution: connection.providerInstitutionName,
          accounts: upsertedAccounts,
          transactions: ledgerTransactions,
          investments: investmentsByAccountId,
        }),
      ]
    )
  } catch (error) {
    const failedAt = new Date()
    const failureStatus = toConnectionStatus(error)
    const errorMessage = toSafeErrorMessage(error)
    const failedSyncWindow = resolveSyncWindow({
      syncStart,
      lastSuccessAt: previousLastSuccessAt,
      fullResyncRequested: fullResync === true,
      forceFullSync: FORCE_FULL_SYNC_MODE,
      incrementalLookbackDays: INCREMENTAL_LOOKBACK_DAYS,
      defaultSyncWindowDays: DEFAULT_SYNC_WINDOW_DAYS,
      fullResyncWindowDays: FULL_RESYNC_WINDOW_DAYS,
    })
    const syncSnapshot = resolvePersistedSyncSnapshot({
      result: failureStatus,
    })

    await dbClient.db
      .update(schema.powensConnection)
      .set({
        status: failureStatus,
        lastSyncAt: failedAt,
        lastFailedAt: failedAt,
        lastError: errorMessage,
        ...(env.SYNC_STATUS_PERSISTENCE_ENABLED
          ? {
              lastSyncStatus: syncSnapshot.status,
              lastSyncReasonCode: syncSnapshot.reasonCode,
            }
          : {}),
        syncMetadata: {
          transactionWindow: {
            fromDate: failedSyncWindow.fromDate,
            maxDate: failedSyncWindow.maxDate,
          },
          syncMode: failedSyncWindow.syncMode,
          fallbackReason: failedSyncWindow.reason,
          lastRunResult: failureStatus,
          lastRunFinishedAt: failedAt.toISOString(),
        },
        updatedAt: failedAt,
      })
      .where(eq(schema.powensConnection.powensConnectionId, connectionId))

    await recordLastSyncEnded({
      connectionId,
      result: failureStatus,
    })
    await recordSyncRunEnded({
      runId,
      result: failureStatus,
      errorMessage,
      errorFingerprint: toErrorFingerprint(errorMessage),
    })
    if (env.SYNC_STATUS_PERSISTENCE_ENABLED) {
      await incrementPersistedSyncMetric(syncSnapshot)
      logPersistedSyncTransition({
        source: connectionSource,
        provider: connectionProvider,
        connectionId,
        ...(requestId ? { requestId } : {}),
        previousStatus: previousPersistedSyncStatus,
        previousReasonCode: previousPersistedSyncReasonCode,
        nextStatus: syncSnapshot.status,
        nextReasonCode: syncSnapshot.reasonCode,
      })
    }

    logWorkerEvent({
      level: 'error',
      msg: 'worker connection sync failed',
      source: connectionSource,
      provider: connectionProvider,
      connectionId,
      requestId: requestId ?? 'n/a',
      syncId: runId,
      syncMode: failedSyncWindow.syncMode,
      fallbackReason: failedSyncWindow.reason,
      errMessage: errorMessage,
      failureStatus,
    })
  }
}

// Lock lifecycle (contention log, release on every exit) lives in connection-sync.ts.
const syncConnection = createConnectionSync({
  redis: redisClient.client,
  keyPrefix: CONNECTION_LOCK_PREFIX,
  ttlSeconds: LOCK_TTL_SECONDS,
  log: logWorkerEvent,
  syncLocked: syncLockedConnection,
})

const syncAllConnections = async (requestId?: string) => {
  const connections = await dbClient.db
    .select({
      provider: schema.powensConnection.provider,
      powensConnectionId: schema.powensConnection.powensConnectionId,
      status: schema.powensConnection.status,
      lastFailedAt: schema.powensConnection.lastFailedAt,
      lastSyncAttemptAt: schema.powensConnection.lastSyncAttemptAt,
    })
    .from(schema.powensConnection)
    .where(isNull(schema.powensConnection.archivedAt))

  for (const connection of connections) {
    if (
      !shouldRunReconnectRecoverySync({
        status: connection.status,
        lastFailedAt: connection.lastFailedAt,
        lastSyncAttemptAt: connection.lastSyncAttemptAt,
        now: new Date(),
      })
    ) {
      continue
    }

    try {
      await syncConnection({
        connectionId: connection.powensConnectionId,
        ...(requestId !== undefined ? { requestId } : {}),
      })
    } catch (error) {
      logWorkerEvent({
        level: 'error',
        msg: 'worker syncAll isolated failure',
        provider: connection.provider,
        requestId: requestId ?? 'n/a',
        errMessage: toSafeErrorMessage(error),
      })
    }
  }
}

const handleJob = async (job: PowensJob) => {
  if (env.EXTERNAL_INTEGRATIONS_SAFE_MODE) {
    logWorkerEvent({
      level: 'warn',
      msg: 'worker job skipped because external integrations safe mode is enabled',
      jobType: job.type,
      requestId: job.requestId ?? 'n/a',
    })
    return
  }

  if (job.type === 'powens.syncAll') {
    await syncAllConnections(job.requestId)
    return
  }

  await syncConnection({
    connectionId: job.connectionId,
    ...(job.requestId !== undefined ? { requestId: job.requestId } : {}),
    ...(job.fullResync === true ? { fullResync: true } : {}),
  })
}

const startScheduler = () => {
  const schedulerIntervalMs =
    env.NODE_ENV === 'production'
      ? Math.max(env.POWENS_SYNC_INTERVAL_MS, env.POWENS_SYNC_MIN_INTERVAL_PROD_MS)
      : env.POWENS_SYNC_INTERVAL_MS

  schedulerTimer = startPowensAutoSyncScheduler({
    externalIntegrationsSafeMode: env.EXTERNAL_INTEGRATIONS_SAFE_MODE,
    autoSyncEnabled: env.WORKER_AUTO_SYNC_ENABLED,
    intervalMs: schedulerIntervalMs,
    trigger: async () => {
      try {
        await redisClient.client.rPush(
          POWENS_JOB_QUEUE_KEY,
          serializePowensJob({
            type: 'powens.syncAll',
            requestId: `wrk-${randomUUID()}`,
          })
        )
      } catch (error) {
        logWorkerEvent({
          level: 'error',
          msg: 'worker failed to enqueue scheduled sync',
          errMessage: toSafeErrorMessage(error),
        })
      }
    },
    log: logWorkerEvent,
  })
}

const startNewsScheduler = () => {
  newsSchedulerTimer = startDashboardNewsScheduler({
    externalIntegrationsSafeMode: env.EXTERNAL_INTEGRATIONS_SAFE_MODE,
    autoIngestEnabled: env.NEWS_AUTO_INGEST_ENABLED,
    intervalMs: env.NEWS_FETCH_INTERVAL_MS,
    trigger: () =>
      triggerDashboardNewsIngest({
        redisClient: redisClient.client,
        apiInternalUrl: env.API_INTERNAL_URL,
        log: logWorkerEvent,
        ...(env.PRIVATE_ACCESS_TOKEN ? { privateAccessToken: env.PRIVATE_ACCESS_TOKEN } : {}),
      }),
    log: event =>
      logWorkerEvent({
        ...event,
        ...(event.msg === 'worker news scheduler started'
          ? { apiInternalUrl: env.API_INTERNAL_URL }
          : {}),
      }),
  })
}

const startMarketScheduler = () => {
  marketSchedulerTimer = startDashboardMarketsScheduler({
    externalIntegrationsSafeMode: env.EXTERNAL_INTEGRATIONS_SAFE_MODE,
    autoRefreshEnabled: env.MARKET_DATA_AUTO_REFRESH_ENABLED,
    intervalMs: env.MARKET_DATA_REFRESH_INTERVAL_MS,
    trigger: () =>
      triggerDashboardMarketsRefresh({
        redisClient: redisClient.client,
        apiInternalUrl: env.API_INTERNAL_URL,
        log: logWorkerEvent,
        ...(env.PRIVATE_ACCESS_TOKEN ? { privateAccessToken: env.PRIVATE_ACCESS_TOKEN } : {}),
      }),
    log: event =>
      logWorkerEvent({
        ...event,
        ...(event.msg === 'worker market scheduler started'
          ? { apiInternalUrl: env.API_INTERNAL_URL }
          : {}),
      }),
  })
}

const startAdvisorScheduler = () => {
  advisorSchedulerTimer = startDashboardAdvisorScheduler({
    externalIntegrationsSafeMode: env.EXTERNAL_INTEGRATIONS_SAFE_MODE,
    advisorEnabled: env.AI_ADVISOR_ENABLED,
    legacyRecommendationsEnabled: env.LEGACY_ADVISOR_RECOMMENDATIONS_ENABLED,
    autoRunEnabled: env.AI_DAILY_AUTO_RUN_ENABLED,
    intervalMs: env.AI_DAILY_INTERVAL_MS,
    marketOpenWindowEnabled: env.AI_DAILY_MARKET_OPEN_WINDOW_ENABLED,
    marketOpenTimezone: env.AI_DAILY_MARKET_OPEN_TIMEZONE,
    marketOpenHour: env.AI_DAILY_MARKET_OPEN_HOUR,
    marketOpenMinute: env.AI_DAILY_MARKET_OPEN_MINUTE,
    marketOpenLeadMinutes: env.AI_DAILY_MARKET_OPEN_LEAD_MINUTES,
    marketOpenLagMinutes: env.AI_DAILY_MARKET_OPEN_LAG_MINUTES,
    trigger: () =>
      triggerDashboardAdvisorDailyRun({
        redisClient: redisClient.client,
        apiInternalUrl: env.API_INTERNAL_URL,
        log: logWorkerEvent,
        ...(env.PRIVATE_ACCESS_TOKEN ? { privateAccessToken: env.PRIVATE_ACCESS_TOKEN } : {}),
      }),
    log: event =>
      logWorkerEvent({
        ...event,
        ...(event.msg === 'worker advisor scheduler started'
          ? { apiInternalUrl: env.API_INTERNAL_URL }
          : {}),
      }),
  })
}

const startDailyIntelligenceRunScheduler = () => {
  dailyIntelligenceSchedulerTimer = startDailyIntelligenceScheduler({
    externalIntegrationsSafeMode: env.EXTERNAL_INTEGRATIONS_SAFE_MODE,
    enabled: env.DAILY_INTELLIGENCE_ENABLED,
    cron: env.DAILY_INTELLIGENCE_CRON,
    nightCron: env.DAILY_INTELLIGENCE_NIGHT_CRON,
    morningCron: env.DAILY_INTELLIGENCE_MORNING_CRON,
    timezone: env.DAILY_INTELLIGENCE_TIMEZONE,
    marketOpenHour: env.DAILY_INTELLIGENCE_MARKET_OPEN_HOUR,
    dryRunDefault: env.DAILY_INTELLIGENCE_DRY_RUN_DEFAULT,
    trigger: ({ runKind, dryRun }) =>
      triggerDailyIntelligenceRun({
        redisClient: redisClient.client,
        apiInternalUrl: env.API_INTERNAL_URL,
        log: logWorkerEvent,
        runKind,
        dryRun,
        lockTtlSeconds: env.DAILY_INTELLIGENCE_LOCK_TTL_SECONDS,
        ...(env.PRIVATE_ACCESS_TOKEN ? { privateAccessToken: env.PRIVATE_ACCESS_TOKEN } : {}),
      }),
    log: event =>
      logWorkerEvent({
        ...event,
        ...(event.msg === 'worker daily intelligence scheduler started'
          ? { apiInternalUrl: env.API_INTERNAL_URL }
          : {}),
      }),
  })
}

// PR7 — Advisor Post-Mortem worker scheduler. Off by default. The scheduler only fires an
// internal HTTP POST against the API; all post-mortem logic, gates, validation, and DB writes
// remain on the API side. See `apps/worker/src/post-mortem-scheduler.ts`.
const startAdvisorPostMortemRunScheduler = () => {
  postMortemSchedulerTimer = startPostMortemScheduler({
    externalIntegrationsSafeMode: env.EXTERNAL_INTEGRATIONS_SAFE_MODE,
    enabled: env.AI_POST_MORTEM_AUTO_RUN_ENABLED,
    cron: env.AI_POST_MORTEM_CRON,
    timezone: env.AI_POST_MORTEM_TIMEZONE,
    trigger: () =>
      triggerAdvisorPostMortemRun({
        redisClient: redisClient.client,
        apiInternalUrl: env.API_INTERNAL_URL,
        log: logWorkerEvent,
        lockTtlSeconds: env.AI_POST_MORTEM_LOCK_TTL_SECONDS,
        triggerTimeoutMs: env.AI_POST_MORTEM_TRIGGER_TIMEOUT_MS,
        ...(env.PRIVATE_ACCESS_TOKEN ? { privateAccessToken: env.PRIVATE_ACCESS_TOKEN } : {}),
      }),
    log: event =>
      logWorkerEvent({
        ...event,
        ...(event.msg === 'worker post-mortem scheduler started'
          ? { apiInternalUrl: env.API_INTERNAL_URL }
          : {}),
      }),
  })
}

const startAttentionScheduler = () => {
  attentionSchedulerTimer = startAttentionRebuildScheduler({
    externalIntegrationsSafeMode: env.EXTERNAL_INTEGRATIONS_SAFE_MODE,
    attentionSystemEnabled: env.ATTENTION_SYSTEM_ENABLED,
    autoRebuildEnabled: env.ATTENTION_REBUILD_AUTO_ENABLED,
    intervalMs: env.ATTENTION_REBUILD_INTERVAL_MS,
    trigger: () =>
      triggerAttentionRebuild({
        redisClient: redisClient.client,
        apiInternalUrl: env.API_INTERNAL_URL,
        log: logWorkerEvent,
        ...(env.PRIVATE_ACCESS_TOKEN ? { privateAccessToken: env.PRIVATE_ACCESS_TOKEN } : {}),
      }),
    log: event =>
      logWorkerEvent({
        ...event,
        ...(event.msg === 'worker attention scheduler started'
          ? { apiInternalUrl: env.API_INTERNAL_URL }
          : {}),
      }),
  })

  decisionCycleTimer = startDecisionCycleScheduler({
    enabled: env.DECISION_CYCLE_ENABLED,
    intervalMs: env.DECISION_CYCLE_INTERVAL_MS,
    trigger: () =>
      triggerDecisionCycle({
        redisClient: redisClient.client,
        apiInternalUrl: env.API_INTERNAL_URL,
        monthlyDay: env.DECISION_MONTHLY_DAY,
        monthlyHour: env.DECISION_MONTHLY_HOUR,
        log: logWorkerEvent,
        ...(env.PRIVATE_ACCESS_TOKEN ? { privateAccessToken: env.PRIVATE_ACCESS_TOKEN } : {}),
      }),
    log: logWorkerEvent,
  })

  graphProjectionTimer = startGraphProjectionScheduler({
    enabled: env.GRAPH_PROJECTION_ENABLED,
    configured: Boolean(env.NEO4J_USERNAME && env.NEO4J_PASSWORD),
    intervalMs: env.GRAPH_PROJECTION_INTERVAL_MS,
    run: () =>
      runGraphProjection({
        redisClient: redisClient.client,
        projector: createGraphProjector({
          neo4j: createNeo4jHttpClient({
            url: env.GRAPH_PROJECTION_HTTP_URL,
            username: env.NEO4J_USERNAME ?? '',
            password: env.NEO4J_PASSWORD ?? '',
          }),
          journal: createGraphJournalRepository(dbClient.db),
          now: () => new Date(),
          newId: () => randomUUID(),
        }),
        log: logWorkerEvent,
      }),
    log: logWorkerEvent,
  })

  const graphProjectionConfigured =
    env.GRAPH_PROJECTION_ENABLED && Boolean(env.NEO4J_USERNAME && env.NEO4J_PASSWORD)
  productionHealthTimer = startProductionHealthAlerts({
    enabled: env.PRODUCTION_HEALTH_ALERTS_ENABLED,
    intervalMs: env.PRODUCTION_HEALTH_ALERTS_INTERVAL_MS,
    run: () =>
      runProductionHealthAlerts({
        health: createProductionHealthRepository(dbClient.db),
        decision: decisionRepository,
        projectorStatus: graphProjectionConfigured
          ? () =>
              createGraphProjector({
                neo4j: createNeo4jHttpClient({
                  url: env.GRAPH_PROJECTION_HTTP_URL,
                  username: env.NEO4J_USERNAME ?? '',
                  password: env.NEO4J_PASSWORD ?? '',
                }),
                journal: createGraphJournalRepository(dbClient.db),
                now: () => new Date(),
                newId: () => randomUUID(),
              }).status()
          : null,
        now: new Date(),
        log: logWorkerEvent,
      }),
    log: logWorkerEvent,
  })
  reliabilityTimer = startReliabilityLoop({
    enabled: reliabilityConfig.enabled,
    intervalMs: reliabilityConfig.intervalMs,
    log: logWorkerEvent,
    run: async () => {
      await collectorRuns.poll()
      return runReliabilityPass({
        layer: reliability.layer,
        repairEnabled: reliabilityConfig.repair.enabled,
        log: logWorkerEvent,
        retryHandlers: {
          powens: async ({ requestId }) => {
            await redisClient.client.rPush(
              POWENS_JOB_QUEUE_KEY,
              serializePowensJob({ type: 'powens.syncAll', requestId })
            )
          },
        },
      })
    },
  })

  notificationRelayTimer = startNotificationRelay({
    enabled: env.NOTIFICATION_RELAY_ENABLED,
    intervalMs: env.NOTIFICATION_RELAY_INTERVAL_MS,
    relay: () =>
      relayDueNotifications({
        decision: decisionRepository,
        webhooks: {
          ...(env.DISCORD_WEBHOOK_FLASH_URL
            ? { discord_flash: env.DISCORD_WEBHOOK_FLASH_URL }
            : {}),
          ...(env.DISCORD_WEBHOOK_MONTHLY_URL
            ? { discord_monthly: env.DISCORD_WEBHOOK_MONTHLY_URL }
            : {}),
          ...(env.DISCORD_WEBHOOK_SYSTEM_URL
            ? { discord_system: env.DISCORD_WEBHOOK_SYSTEM_URL }
            : {}),
        },
        log: logWorkerEvent,
        countDelivery: ({ channel, outcome, errorCode }) =>
          incrementDailyMetric(
            `${NOTIFICATION_DELIVERY_METRIC_PREFIX}${channel}:${outcome}:${errorCode ?? 'OK'}:`
          ),
      }),
    log: logWorkerEvent,
  })
}

const startSocialScheduler = () => {
  socialSchedulerTimer = startSocialSignalScheduler({
    externalIntegrationsSafeMode: env.EXTERNAL_INTEGRATIONS_SAFE_MODE,
    socialPollingEnabled: env.SIGNALS_SOCIAL_POLLING_ENABLED,
    intervalMs: env.SIGNALS_SOCIAL_POLLING_INTERVAL_MS,
    trigger: () =>
      triggerSocialSignalIngest({
        redisClient: redisClient.client,
        apiInternalUrl: env.API_INTERNAL_URL,
        log: logWorkerEvent,
        ...(env.PRIVATE_ACCESS_TOKEN ? { privateAccessToken: env.PRIVATE_ACCESS_TOKEN } : {}),
      }),
    log: event =>
      logWorkerEvent({
        ...event,
        ...(event.msg === 'worker social signal scheduler started'
          ? { apiInternalUrl: env.API_INTERNAL_URL }
          : {}),
      }),
  })
}

let xDailySyncSchedulerTimer: { stop: () => void } | null = null
const startXDailySyncSchedulerInstance = () => {
  xDailySyncSchedulerTimer = startXDailySyncScheduler({
    enabled: env.X_DAILY_PREVIOUS_DAY_SYNC_ENABLED,
    cron: env.X_DAILY_PREVIOUS_DAY_CRON,
    timezone: env.X_DAILY_PREVIOUS_DAY_TIMEZONE,
    trigger: () =>
      triggerXDailySync({
        redisClient: redisClient.client,
        apiInternalUrl: env.API_INTERNAL_URL,
        log: logWorkerEvent,
        ...(env.PRIVATE_ACCESS_TOKEN ? { privateAccessToken: env.PRIVATE_ACCESS_TOKEN } : {}),
        lockTtlSeconds: env.X_DAILY_PREVIOUS_DAY_LOCK_TTL_SECONDS,
      }),
    log: logWorkerEvent,
  })
}

// BigZoo-OS Maison: electricity sync (Conso API). Inactive without HOME_CONSO_API_TOKEN and PRM.
let homeEnergyScheduler: { stop: () => void } | null = null
let chessScheduler: ReturnType<typeof startChessScheduler> = null
let riftNormalizer: ReturnType<typeof startRiftNormalizer> = null
const startHomeEnergySchedulerInstance = () => {
  const job = createHomeEnergyJob({
    env,
    repository: createHomeEnergyRepository(dbClient.db),
    withLock: fn =>
      withRedisLock(
        {
          client: redisClient.client,
          key: HOME_ENERGY_LOCK_KEY,
          ttlSeconds: HOME_ENERGY_LOCK_TTL_SECONDS,
          log: logWorkerEvent,
        },
        fn
      ),
    log: logWorkerEvent,
    // Reliability runtime (fire and forget: the reporter never rejects).
    onRun: summary => void reliability.reporter.recordRun(homeRunReport(summary)),
  })
  homeEnergyScheduler = startHomeEnergyScheduler({
    job,
    intervalMs: env.HOME_SYNC_TICK_MS,
    log: logWorkerEvent,
  })
}

let forecastsJob: { stop: () => void } | null = null
const startForecastsJob = async () => {
  if (!env.FORECASTS_ENABLED) {
    logWorkerEvent({ level: 'info', msg: 'worker forecasts job disabled', reason: 'env_off' })
    return
  }
  // The language-model challenger: opt-in, never in safe mode, only with a model key.
  let llm: Awaited<ReturnType<typeof marketLlmRouter>> = null
  try {
    llm = await marketLlmRouter()
  } catch (error) {
    logWorkerEvent({
      level: 'error',
      msg: 'worker market LLM challenger setup failed',
      errorCode: error instanceof Error ? error.name : 'UNKNOWN',
    })
  }
  forecastsJob = startForecastJobs({
    db: dbClient.db,
    log: logWorkerEvent,
    ...(llm ? { llm } : {}),
  })
}

const marketLlmRouter = async () => {
  if (!env.MARKET_LLM_CHALLENGER_ENABLED || env.EXTERNAL_INTEGRATIONS_SAFE_MODE) return null
  // Loaded on demand: a worker without the challenger never loads the model clients.
  const pipeline = await import('./knowledge/pipeline')
  const tiers = pipeline.llmTierBindings({
    anthropicApiKey: env.AI_ANTHROPIC_API_KEY,
    openAiApiKey: env.AI_OPENAI_API_KEY,
    usdToEurRate: env.AI_USD_TO_EUR_RATE,
  })
  logWorkerEvent({
    level: Object.keys(tiers).length > 0 ? 'info' : 'warn',
    msg: 'worker market LLM challenger configured',
    modelTiers: Object.keys(tiers).length > 0 ? Object.keys(tiers) : 'not_configured',
  })
  if (Object.keys(tiers).length === 0) return null
  return pipeline.createPipelineRouter({
    db: dbClient.db,
    tiers,
    budget: {
      dailyUsd: env.KNOWLEDGE_EXTRACTION_DAILY_BUDGET_USD,
      monthlyUsd: env.KNOWLEDGE_EXTRACTION_MONTHLY_BUDGET_USD,
    },
    now: () => new Date(),
  })
}

let regulatoryRegistersJob: { stop: () => void } | null = null
const startRegulatoryRegistersJob = async () => {
  if (!env.REGULATORY_REGISTERS_ENABLED || env.EXTERNAL_INTEGRATIONS_SAFE_MODE) {
    logWorkerEvent({
      level: 'info',
      msg: 'worker regulatory registers job disabled',
      reason: env.REGULATORY_REGISTERS_ENABLED ? 'safe_mode' : 'env_off',
    })
    return
  }
  try {
    // Loaded on demand so a worker with the job off never loads the register
    // parsers; a failure to load is logged instead of stopping the worker.
    const { startRegisterRefreshJobs } = await import('./registers/job')
    regulatoryRegistersJob = startRegisterRefreshJobs({
      db: dbClient.db,
      rawDirectory: env.REGULATORY_REGISTERS_RAW_DIR ?? null,
      log: logWorkerEvent,
    })
  } catch (error) {
    logWorkerEvent({
      level: 'error',
      msg: 'worker regulatory registers job unavailable',
      errMessage: toSafeErrorMessage(error),
    })
  }
}

let knowledgePipelineJob: { stop: () => void } | null = null
const startKnowledgePipelineJob = async () => {
  if (!env.KNOWLEDGE_PIPELINE_ENABLED || env.EXTERNAL_INTEGRATIONS_SAFE_MODE) {
    logWorkerEvent({
      level: 'info',
      msg: 'worker knowledge pipeline disabled',
      reason: env.KNOWLEDGE_PIPELINE_ENABLED ? 'safe_mode' : 'env_off',
    })
    return
  }
  try {
    // Loaded on demand: a worker with the pipeline off never loads extraction or providers.
    const [pipeline, marketData, rawStore] = await Promise.all([
      import('./knowledge/pipeline'),
      import('@finance-os/market-data'),
      import('./registers/raw-store'),
    ])
    const tiers = pipeline.llmTierBindings({
      anthropicApiKey: env.AI_ANTHROPIC_API_KEY,
      openAiApiKey: env.AI_OPENAI_API_KEY,
      usdToEurRate: env.AI_USD_TO_EUR_RATE,
    })
    const http = marketData.createHttpClient()
    const raw = env.KNOWLEDGE_RAW_DIR
      ? rawStore.createFileRawArtifactStore({ root: env.KNOWLEDGE_RAW_DIR })
      : null
    logWorkerEvent({
      level: env.SEC_EDGAR_USER_AGENT ? 'info' : 'warn',
      msg: 'worker knowledge pipeline configured',
      secCapture: env.SEC_EDGAR_USER_AGENT ? 'on' : 'off: SEC_EDGAR_USER_AGENT missing',
      modelTiers: Object.keys(tiers).length > 0 ? Object.keys(tiers) : 'not_configured',
      rawArtifacts: raw ? 'kept' : 'not kept',
    })
    knowledgePipelineJob = pipeline.startKnowledgePipeline({
      enabled: true,
      safeMode: false,
      db: dbClient.db,
      intervalMs: env.KNOWLEDGE_PIPELINE_INTERVAL_MS,
      log: logWorkerEvent,
      run: () =>
        pipeline.runKnowledgePipelineOnce({
          db: dbClient.db,
          router: pipeline.createPipelineRouter({
            db: dbClient.db,
            tiers,
            budget: {
              dailyUsd: env.KNOWLEDGE_EXTRACTION_DAILY_BUDGET_USD,
              monthlyUsd: env.KNOWLEDGE_EXTRACTION_MONTHLY_BUDGET_USD,
            },
            now: () => new Date(),
          }),
          config: {
            http,
            secUserAgent: env.SEC_EDGAR_USER_AGENT ?? null,
            rawStore: raw,
            secLookbackDays: 30,
            newsLookbackHours: 48,
            newsLimit: 500,
          },
          now: () => new Date(),
          log: logWorkerEvent,
        }),
    })
  } catch (error) {
    logWorkerEvent({
      level: 'error',
      msg: 'worker knowledge pipeline unavailable',
      errMessage: toSafeErrorMessage(error),
    })
  }
}

const consumeJobs = async () => {
  // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- the SIGTERM and SIGINT handlers flip keepRunning.
  while (keepRunning) {
    try {
      const message = await redisClient.client.blPop(
        [POWENS_JOB_QUEUE_KEY, EXTERNAL_INVESTMENTS_JOB_QUEUE_KEY],
        5
      )

      if (!message) {
        continue
      }

      if (message.key === EXTERNAL_INVESTMENTS_JOB_QUEUE_KEY) {
        const job = parseExternalInvestmentsJob(message.element)
        if (!job) {
          continue
        }

        logWorkerEvent({
          level: 'info',
          msg: 'worker processing external investments job',
          jobType: job.type,
          requestId: job.requestId ?? 'n/a',
          ...(job.type === 'externalInvestments.syncProvider' ? { provider: job.provider } : {}),
          ...(job.type === 'externalInvestments.syncConnection'
            ? { provider: job.provider, connectionId: job.connectionId }
            : {}),
        })
        await externalInvestmentsSyncWorker.handleJob(job)
        continue
      }

      const job = parsePowensJob(message.element)
      if (!job) {
        continue
      }

      logWorkerEvent({
        level: 'info',
        msg: 'worker processing job',
        jobType: job.type,
        requestId: job.requestId ?? 'n/a',
        ...(job.type === 'powens.syncConnection' ? { connectionId: job.connectionId } : {}),
      })
      await handleJob(job)
    } catch (error) {
      if (!keepRunning) {
        return
      }

      logWorkerEvent({
        level: 'error',
        msg: 'worker job loop error',
        errMessage: toSafeErrorMessage(error),
      })
    }
  }
}

const start = async () => {
  startStatusServer()

  await redisClient.connect()

  const [databaseTime, redisPong] = await Promise.all([pingDatabase(), redisClient.ping()])

  logWorkerEvent({
    level: 'info',
    msg: 'worker started',
    databaseStatus: 'ok',
    redisStatus: redisPong,
    databaseTime,
    heartbeatIntervalMs: env.WORKER_HEARTBEAT_MS,
    healthcheckFile: WORKER_HEALTHCHECK_FILE,
    externalIntegrationsSafeMode: env.EXTERNAL_INTEGRATIONS_SAFE_MODE,
    autoSchedulerEnabled: env.WORKER_AUTO_SYNC_ENABLED,
  })
  logWorkerEvent({
    level: 'info',
    msg: 'worker feature flags audit',
    featureFlags: buildWorkerFeatureFlagsAudit(env),
  })
  await updateHeartbeatFile()

  heartbeatTimer = setInterval(async () => {
    try {
      const [dbNow, pong] = await Promise.all([pingDatabase(), redisClient.ping()])
      logWorkerEvent({
        level: 'info',
        msg: 'worker heartbeat ok',
        databaseTime: dbNow,
        redisStatus: pong,
      })
      await updateHeartbeatFile()
    } catch (error) {
      logWorkerEvent({
        level: 'error',
        msg: 'worker heartbeat failed',
        errMessage: toSafeErrorMessage(error),
      })
    }
  }, env.WORKER_HEARTBEAT_MS)

  startScheduler()
  startNewsScheduler()
  startMarketScheduler()
  startAdvisorScheduler()
  startDailyIntelligenceRunScheduler()
  startAdvisorPostMortemRunScheduler()
  startSocialScheduler()
  startAttentionScheduler()
  startXDailySyncSchedulerInstance()
  startHomeEnergySchedulerInstance()
  riftNormalizer = startRiftNormalizer({
    db: dbClient.db,
    enabled: env.RIFT_NORMALIZER_ENABLED,
    log: logWorkerEvent,
    onPass: pass => {
      const run = riftNormalizerRunReport(pass, `wrk-rift-${randomUUID()}`)
      if (run) void reliability.reporter.recordRun(run)
    },
  })
  chessScheduler = startChessScheduler({
    db: dbClient.db,
    enabled: env.CHESS_ANALYSIS_ENABLED,
    chessCoreBin: env.CHESS_CORE_BIN,
    enginePath: env.CHESS_ENGINE_PATH,
    log: logWorkerEvent,
    onTick: outcome => {
      const requestId = `wrk-chess-${randomUUID()}`
      for (const run of chessTickRunReports(outcome, requestId)) {
        void reliability.reporter.recordRun(run)
      }
    },
  })
  await startRegulatoryRegistersJob()
  await startForecastsJob()
  await startKnowledgePipelineJob()
  await consumeJobs()
}

const shutdown = async (signal: string) => {
  logWorkerEvent({
    level: 'info',
    msg: 'worker shutdown signal received',
    signal,
  })
  keepRunning = false

  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }

  if (schedulerTimer) {
    clearInterval(schedulerTimer)
    schedulerTimer = null
  }

  if (newsSchedulerTimer) {
    clearInterval(newsSchedulerTimer)
    newsSchedulerTimer = null
  }

  if (marketSchedulerTimer) {
    clearInterval(marketSchedulerTimer)
    marketSchedulerTimer = null
  }

  if (advisorSchedulerTimer) {
    clearInterval(advisorSchedulerTimer)
    advisorSchedulerTimer = null
  }

  if (dailyIntelligenceSchedulerTimer) {
    clearInterval(dailyIntelligenceSchedulerTimer)
    dailyIntelligenceSchedulerTimer = null
  }

  if (postMortemSchedulerTimer) {
    clearInterval(postMortemSchedulerTimer)
    postMortemSchedulerTimer = null
  }

  if (socialSchedulerTimer) {
    clearInterval(socialSchedulerTimer)
    socialSchedulerTimer = null
  }

  if (attentionSchedulerTimer) {
    clearInterval(attentionSchedulerTimer)
    attentionSchedulerTimer = null
  }

  if (decisionCycleTimer) {
    clearInterval(decisionCycleTimer)
    decisionCycleTimer = null
  }

  if (graphProjectionTimer) {
    clearInterval(graphProjectionTimer)
    graphProjectionTimer = null
  }

  if (productionHealthTimer) {
    clearInterval(productionHealthTimer)
    productionHealthTimer = null
  }

  if (reliabilityTimer) {
    clearInterval(reliabilityTimer)
    reliabilityTimer = null
  }
  await reliability.reporter.dispose()

  if (notificationRelayTimer) {
    clearInterval(notificationRelayTimer)
    notificationRelayTimer = null
  }

  if (xDailySyncSchedulerTimer) {
    xDailySyncSchedulerTimer.stop()
    xDailySyncSchedulerTimer = null
  }

  if (riftNormalizer) clearInterval(riftNormalizer)
  riftNormalizer = null
  chessScheduler?.stop()
  chessScheduler = null
  homeEnergyScheduler?.stop()
  homeEnergyScheduler = null
  regulatoryRegistersJob?.stop()
  forecastsJob?.stop()
  forecastsJob = null
  knowledgePipelineJob?.stop()
  knowledgePipelineJob = null
  regulatoryRegistersJob = null

  statusServer?.close()
  statusServer = null

  await Promise.allSettled([dbClient.close(), redisClient.close()])
  process.exit(0)
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))

void start().catch(async error => {
  logWorkerEvent({
    level: 'error',
    msg: 'worker fatal error',
    errMessage: toSafeErrorMessage(error),
  })
  await Promise.allSettled([dbClient.close(), redisClient.close()])
  process.exit(1)
})
