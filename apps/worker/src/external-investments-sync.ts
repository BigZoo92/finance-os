import { randomUUID } from 'node:crypto'
import { type createDbClient, schema } from '@finance-os/db'
import { createLedgerRepository } from '@finance-os/db/ledger'
import type { getWorkerEnv } from '@finance-os/env'
import {
  createBinanceUsdEurFxFetcher,
  createSnapshotFxFetcher,
  type ExternalInvestmentCredentialPayload,
  type ExternalInvestmentNormalizedSnapshot,
  type ExternalInvestmentProvider,
  ExternalInvestmentProviderError,
  type ExternalInvestmentsJob,
  enrichBinanceValuations,
  enrichMarketQuotedValuations,
  isSoftExternalInvestmentError,
  type MarketQuoteLookup,
  toExternalInvestmentErrorCode,
  toSafeExternalInvestmentErrorMessage,
} from '@finance-os/external-investments'
import {
  type BinanceCashFlow,
  type BinanceCoinInfo,
  type BinanceTrade,
  createBinanceReadonlyClient,
} from '@finance-os/external-investments/binance'
import { createIbkrFlexClient } from '@finance-os/external-investments/ibkr'
import {
  normalizeBinanceSnapshot,
  normalizeIbkrFlexStatement,
} from '@finance-os/external-investments/normalizer'
import {
  createExternalInvestmentsRepository,
  type ExternalInvestmentConnectionRecord,
} from '@finance-os/external-investments/repository'
import { resolveExternalInvestmentServerConfig } from '@finance-os/external-investments/server-config'
import { acquireRedisLock, type RedisLockClient } from '@finance-os/redis'
import { eq, or } from 'drizzle-orm'
import { mapBinanceSnapshot } from './ledger/binance'
import { mapIbkrStatement, readIbkrStatementFacts } from './ledger/ibkr'
import { createLedgerWriter } from './ledger/writer'

type WorkerDb = ReturnType<typeof createDbClient>['db']
type WorkerEnv = ReturnType<typeof getWorkerEnv>
type ExternalInvestmentWorkerEnvConfig = Pick<
  WorkerEnv,
  | 'IBKR_FLEX_TOKEN'
  | 'IBKR_FLEX_QUERY_IDS'
  | 'IBKR_FLEX_BASE_URL'
  | 'IBKR_FLEX_USER_AGENT'
  | 'BINANCE_SPOT_API_KEY'
  | 'BINANCE_SPOT_API_SECRET'
  | 'BINANCE_SPOT_BASE_URL'
>
type ExternalInvestmentEnvironmentRecord = {
  connection: ExternalInvestmentConnectionRecord
  payload: ExternalInvestmentCredentialPayload
}
type WorkerLog = (
  event: Record<string, unknown> & { level: 'debug' | 'info' | 'warn' | 'error'; msg: string }
) => void
/** What a successful sync persisted, kept for the ledger double write. */
type LedgerSyncInput =
  | {
      provider: 'ibkr'
      statements: Array<{
        snapshot: ExternalInvestmentNormalizedSnapshot
        statement: Record<string, unknown>
        fetchedAt: Date
      }>
    }
  | { provider: 'binance'; snapshot: ExternalInvestmentNormalizedSnapshot; fetchedAt: Date }

const EXTERNAL_INVESTMENT_LOCK_TTL_SECONDS = 15 * 60
/** Headroom on top of the IBKR wait estimate: normalization, DB writes, ledger write. */
const EXTERNAL_INVESTMENT_LOCK_MARGIN_SECONDS = 5 * 60
/**
 * Per-query request allowance on top of the statement wait: SendRequest plus a
 * few slow GetStatement polls, each bounded by IBKR_FLEX_TIMEOUT_MS.
 */
const IBKR_FLEX_REQUESTS_PER_QUERY_ALLOWANCE = 4

/**
 * The connection lease is also the cancellation signal for in-flight provider
 * calls, so it must outlast the IBKR statement wait of every configured query.
 * Binance keeps the fixed 15 min lease.
 */
export const resolveExternalInvestmentLockTtlSeconds = ({
  payload,
  env,
}: {
  payload: ExternalInvestmentCredentialPayload
  env: Pick<WorkerEnv, 'IBKR_FLEX_STATEMENT_WAIT_MS' | 'IBKR_FLEX_TIMEOUT_MS'>
}) => {
  if (payload.provider !== 'ibkr') return EXTERNAL_INVESTMENT_LOCK_TTL_SECONDS
  const perQueryMs =
    env.IBKR_FLEX_STATEMENT_WAIT_MS +
    IBKR_FLEX_REQUESTS_PER_QUERY_ALLOWANCE * env.IBKR_FLEX_TIMEOUT_MS
  const estimateSeconds =
    Math.ceil((Math.max(1, payload.queryIds.length) * perQueryMs) / 1000) +
    EXTERNAL_INVESTMENT_LOCK_MARGIN_SECONDS
  return Math.max(EXTERNAL_INVESTMENT_LOCK_TTL_SECONDS, estimateSeconds)
}
const EXTERNAL_INVESTMENT_LOCK_PREFIX = 'external-investments:lock:connection:'
const EXTERNAL_INVESTMENT_REQUEST_LOCK_TTL_SECONDS = 6 * 60 * 60
const EXTERNAL_INVESTMENT_REQUEST_LOCK_PREFIX = 'external-sync:'
const BINANCE_TRADE_QUOTE_ASSETS = [
  'EUR',
  'USDT',
  'USDC',
  'FDUSD',
  'BUSD',
  'USD',
  'BTC',
  'ETH',
  'BNB',
]
const BINANCE_CASH_OR_STABLE_ASSETS = new Set([
  'EUR',
  'USD',
  'GBP',
  'CHF',
  'JPY',
  'CAD',
  'AUD',
  'USDT',
  'USDC',
  'DAI',
  'BUSD',
  'TUSD',
  'FDUSD',
  'USDP',
])

const aggregateCounts = (
  left: Record<string, number>,
  right: Record<string, number>
): Record<string, number> => {
  const next = { ...left }
  for (const [key, value] of Object.entries(right)) {
    next[key] = (next[key] ?? 0) + value
  }
  return next
}

const isProviderEnabled = ({
  env,
  provider,
}: {
  env: WorkerEnv
  provider: ExternalInvestmentProvider
}) => (provider === 'ibkr' ? env.IBKR_FLEX_ENABLED : env.BINANCE_SPOT_ENABLED)

const isExternalInvestmentsSafeModeActive = (env: WorkerEnv) =>
  env.EXTERNAL_INTEGRATIONS_SAFE_MODE || env.EXTERNAL_INVESTMENTS_SAFE_MODE

export const resolveExternalInvestmentWorkerServerConfig = (
  env: ExternalInvestmentWorkerEnvConfig
) =>
  resolveExternalInvestmentServerConfig({
    ibkr: {
      ...(env.IBKR_FLEX_TOKEN ? { flexToken: env.IBKR_FLEX_TOKEN } : {}),
      queryIds: env.IBKR_FLEX_QUERY_IDS,
      baseUrl: env.IBKR_FLEX_BASE_URL,
      userAgent: env.IBKR_FLEX_USER_AGENT,
    },
    binance: {
      ...(env.BINANCE_SPOT_API_KEY ? { apiKey: env.BINANCE_SPOT_API_KEY } : {}),
      ...(env.BINANCE_SPOT_API_SECRET ? { apiSecret: env.BINANCE_SPOT_API_SECRET } : {}),
      baseUrl: env.BINANCE_SPOT_BASE_URL,
    },
  })

const sanitizeError = (error: unknown) => toSafeExternalInvestmentErrorMessage(error).slice(0, 1000)

/** The code and safe message persisted on the sync run, connection and provider health. */
export const providerFailureStatus = (error: unknown) => ({
  errorCode: toExternalInvestmentErrorCode(error),
  errorMessage: sanitizeError(error),
})

/**
 * The error an IBKR connection sync fails with when no query produced data.
 * The first query's provider error is kept as is so its code and safe message
 * (e.g. PROVIDER_STATEMENT_NOT_READY) reach the sync-run row instead of an
 * opaque NORMALIZATION_FAILED.
 */
export const toIbkrAllQueriesFailedError = (firstQueryError: unknown) =>
  firstQueryError ??
  new ExternalInvestmentProviderError({
    provider: 'ibkr',
    code: 'PROVIDER_SCHEMA_CHANGED',
    message: 'No IBKR Flex query is configured for this connection.',
  })

export const buildExternalInvestmentRequestSyncKey = ({
  requestId,
  providerConnectionId,
}: {
  requestId: string
  providerConnectionId: string
}) => `${EXTERNAL_INVESTMENT_REQUEST_LOCK_PREFIX}${requestId}:${providerConnectionId}`

export const claimExternalInvestmentRequestSync = async ({
  redisClient,
  requestId,
  providerConnectionId,
}: {
  redisClient: Pick<RedisLockClient, 'set'>
  requestId: string
  providerConnectionId: string
}) => {
  const acquired = await redisClient.set(
    buildExternalInvestmentRequestSyncKey({ requestId, providerConnectionId }),
    'claimed',
    {
      NX: true,
      EX: EXTERNAL_INVESTMENT_REQUEST_LOCK_TTL_SECONDS,
    }
  )

  return acquired === 'OK'
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

const asString = (value: unknown) => (typeof value === 'string' && value.length > 0 ? value : null)

const deriveBinanceTradeSymbols = ({
  positionSymbols,
  exchangeInfo,
}: {
  positionSymbols: string[]
  exchangeInfo: Record<string, unknown>
}) => {
  const baseAssets = new Set(
    positionSymbols
      .map(symbol => symbol.toUpperCase())
      .filter(symbol => !BINANCE_CASH_OR_STABLE_ASSETS.has(symbol))
  )
  const symbols = Array.isArray(exchangeInfo.symbols) ? exchangeInfo.symbols : []
  const quoteRank = new Map(BINANCE_TRADE_QUOTE_ASSETS.map((asset, index) => [asset, index]))

  return [
    ...new Set(
      symbols.flatMap(symbolValue => {
        const symbol = asRecord(symbolValue)
        const id = asString(symbol.symbol)
        const baseAsset = asString(symbol.baseAsset)?.toUpperCase()
        const quoteAsset = asString(symbol.quoteAsset)?.toUpperCase()
        const status = asString(symbol.status)
        if (!id || !baseAsset || !quoteAsset) return []
        if (!baseAssets.has(baseAsset) || !quoteRank.has(quoteAsset)) return []
        if (status && status !== 'TRADING') return []
        if (symbol.isSpotTradingAllowed === false) return []
        return [id]
      })
    ),
  ].sort((left, right) => {
    const leftQuote = BINANCE_TRADE_QUOTE_ASSETS.find(quote => left.endsWith(quote)) ?? ''
    const rightQuote = BINANCE_TRADE_QUOTE_ASSETS.find(quote => right.endsWith(quote)) ?? ''
    return (
      (quoteRank.get(leftQuote) ?? 999) - (quoteRank.get(rightQuote) ?? 999) ||
      left.localeCompare(right)
    )
  })
}

export const createExternalInvestmentsSyncWorker = ({
  db,
  redisClient,
  env,
  log,
}: {
  db: WorkerDb
  redisClient: RedisLockClient
  env: WorkerEnv
  log: WorkerLog
}) => {
  const serverConfig = resolveExternalInvestmentWorkerServerConfig(env)
  const repository = createExternalInvestmentsRepository({
    db,
    staleAfterMinutes: env.EXTERNAL_INVESTMENTS_STALE_AFTER_MINUTES,
    providerConfigured: serverConfig.configured,
  })
  const ledgerWriter = createLedgerWriter({ ledger: createLedgerRepository(db), log })

  /** Double write into the point-in-time ledger; fail-soft, never throws. */
  const writeLedger = (
    input: LedgerSyncInput,
    { connectionId, requestId }: { connectionId: number; requestId?: string }
  ) =>
    ledgerWriter.ingest(
      {
        source: input.provider,
        kind: input.provider === 'ibkr' ? 'ibkr.flex_sync' : 'binance.spot_sync',
        ...(requestId ? { requestId } : {}),
        logContext: { connectionId },
      },
      () =>
        input.provider === 'ibkr'
          ? input.statements.map(({ snapshot, statement, fetchedAt }) =>
              mapIbkrStatement({ snapshot, facts: readIbkrStatementFacts(statement), fetchedAt })
            )
          : [mapBinanceSnapshot({ snapshot: input.snapshot, fetchedAt: input.fetchedAt })]
    )

  const acquireConnectionLock = (record: ExternalInvestmentEnvironmentRecord) =>
    acquireRedisLock({
      client: redisClient,
      key: `${EXTERNAL_INVESTMENT_LOCK_PREFIX}${record.connection.id}`,
      ttlSeconds: resolveExternalInvestmentLockTtlSeconds({ payload: record.payload, env }),
    })

  const marketQuoteLookup: MarketQuoteLookup = async ({ symbol, isin, conid }) => {
    const conditions = [] as ReturnType<typeof eq>[]
    if (symbol) {
      conditions.push(eq(schema.marketQuoteSnapshot.symbol, symbol))
      conditions.push(eq(schema.marketQuoteSnapshot.providerSymbol, symbol))
    }
    if (conid) {
      conditions.push(eq(schema.marketQuoteSnapshot.instrumentId, `ibkr:${conid}`))
    }
    if (conditions.length === 0) return null
    const rows = await db
      .select({
        symbol: schema.marketQuoteSnapshot.symbol,
        providerSymbol: schema.marketQuoteSnapshot.providerSymbol,
        price: schema.marketQuoteSnapshot.price,
        currency: schema.marketQuoteSnapshot.currency,
        quoteAsOf: schema.marketQuoteSnapshot.quoteAsOf,
        sourceProvider: schema.marketQuoteSnapshot.sourceProvider,
        isDelayed: schema.marketQuoteSnapshot.isDelayed,
        marketState: schema.marketQuoteSnapshot.marketState,
        freshnessMinutes: schema.marketQuoteSnapshot.freshnessMinutes,
      })
      .from(schema.marketQuoteSnapshot)
      .where(or(...conditions))
      .limit(1)
    const row = rows[0]
    if (!row) return null
    return {
      symbol: row.symbol,
      providerSymbol: row.providerSymbol,
      isin: isin ?? null,
      price: row.price,
      currency: row.currency,
      quoteAsOf: row.quoteAsOf instanceof Date ? row.quoteAsOf.toISOString() : row.quoteAsOf,
      sourceProvider: row.sourceProvider,
      isDelayed: row.isDelayed,
      marketState: row.marketState,
      freshnessMinutes: row.freshnessMinutes,
    }
  }

  const syncIbkrConnection = async ({
    connection,
    payload,
    requestId,
    signal,
  }: {
    connection: ExternalInvestmentConnectionRecord
    /** The connection lease: expiring it cancels in-flight provider requests. */
    signal?: AbortSignal
    payload: Extract<ExternalInvestmentCredentialPayload, { provider: 'ibkr' }>
    requestId?: string
  }) => {
    const generatedAt = new Date().toISOString()
    const client = createIbkrFlexClient({
      token: payload.flexToken,
      baseUrl: payload.baseUrl ?? env.IBKR_FLEX_BASE_URL,
      userAgent: payload.userAgent ?? env.IBKR_FLEX_USER_AGENT,
      timeoutMs: env.IBKR_FLEX_TIMEOUT_MS,
      statementWaitMs: env.IBKR_FLEX_STATEMENT_WAIT_MS,
      statementRetryDelayMs: env.IBKR_FLEX_STATEMENT_POLL_INTERVAL_MS,
      ...(signal ? { signal } : {}),
    })
    let rowCounts: Record<string, number> = {}
    /** The first failing query's error, rethrown as is when every query failed. */
    let firstQueryError: unknown = null
    const degradedReasons: string[] = []
    let successCount = 0
    /**
     * Soft-success counter: a query that produced no usable data but also
     * did NOT error (typically PROVIDER_NO_ACTIVITY on a Last-Business-Day
     * query on a weekend/holiday). These should not trigger the "all queries
     * failed" path below — the connection is healthy, there is just nothing
     * to ingest.
     */
    let softSuccessCount = 0
    const ledgerStatements: Extract<LedgerSyncInput, { provider: 'ibkr' }>['statements'] = []

    for (const queryId of payload.queryIds) {
      try {
        const statement = await client.runQuery(queryId)
        const fetchedAt = new Date()
        let snapshot = normalizeIbkrFlexStatement({
          connectionId: String(connection.id),
          generatedAt,
          accountAlias: payload.accountAlias ?? null,
          queryId,
          statement,
        })

        try {
          const enriched = await enrichMarketQuotedValuations({
            snapshot,
            lookup: marketQuoteLookup,
            staleAfterMinutes: env.EXTERNAL_INVESTMENTS_STALE_AFTER_MINUTES,
          })
          snapshot = enriched.snapshot
          if (enriched.enrichedCount > 0 || enriched.missingCount > 0) {
            log({
              level: 'info',
              msg: 'ibkr market-quote enrichment completed',
              connectionId: connection.id,
              enrichedCount: enriched.enrichedCount,
              staleCount: enriched.staleCount,
              missingCount: enriched.missingCount,
            })
          }
        } catch (error) {
          log({
            level: 'warn',
            msg: 'ibkr market-quote enrichment failed',
            connectionId: connection.id,
            errMessage: sanitizeError(error),
          })
        }

        const counts = await repository.upsertCanonicalSnapshot({
          connection,
          snapshot,
          ...(requestId ? { requestId } : {}),
        })
        rowCounts = aggregateCounts(rowCounts, counts)
        successCount += 1
        ledgerStatements.push({ snapshot, statement, fetchedAt })
      } catch (error) {
        const code = toExternalInvestmentErrorCode(error)
        const soft = isSoftExternalInvestmentError(code)
        // PROVIDER_NO_ACTIVITY is the "happy empty" case: the connection is
        // fine, there's just no data to ingest. We do NOT count it as a
        // failure for the "all queries failed" gate below, and we surface
        // it as a known degradedReason so the orchestrator can render
        // success_empty in the UI.
        if (code === 'PROVIDER_NO_ACTIVITY') {
          softSuccessCount += 1
          degradedReasons.push('PROVIDER_NO_ACTIVITY')
          log({
            level: 'info',
            msg: 'ibkr flex query returned no activity (likely Last Business Day weekend/holiday)',
            provider: 'ibkr',
            connectionId: connection.id,
            requestId: requestId ?? 'n/a',
            queryIdMasked: `***${queryId.slice(-3)}`,
          })
          continue
        }
        // Other soft errors (PROVIDER_PARTIAL_DATA, PROVIDER_STALE_DATA,
        // PROVIDER_RATE_LIMITED) get recorded as degraded reasons but still
        // count as failures of this specific query — the connection might
        // be intermittently broken.
        degradedReasons.push(code)
        firstQueryError ??= error
        log({
          level: soft ? 'warn' : 'warn',
          msg: 'external investments ibkr flex query failed',
          provider: 'ibkr',
          connectionId: connection.id,
          requestId: requestId ?? 'n/a',
          queryIdMasked: `***${queryId.slice(-3)}`,
          errorCode: code,
          soft,
          errMessage: sanitizeError(error),
        })
      }
    }

    // "All failed" gate: only fail the whole connection sync when no query
    // produced data AND no query reported a clean no-activity outcome. A
    // Last-Business-Day-only setup with no weekend trades hits the
    // softSuccessCount path and should NOT be marked failed.
    if (successCount === 0 && softSuccessCount === 0) {
      throw toIbkrAllQueriesFailedError(firstQueryError)
    }

    return {
      rowCounts,
      degradedReasons,
      ledger: { provider: 'ibkr', statements: ledgerStatements } satisfies LedgerSyncInput,
    }
  }

  const listBinanceTrades = async ({
    connectionId,
    client,
    requestId,
  }: {
    connectionId: number
    client: ReturnType<typeof createBinanceReadonlyClient>
    requestId?: string
  }) => {
    const positionSymbols = await repository.getAvailableTradeSymbols('binance', connectionId)
    const trades: BinanceTrade[] = []
    const degradedReasons: string[] = []
    let symbols: string[] = []

    try {
      symbols = deriveBinanceTradeSymbols({
        positionSymbols,
        exchangeInfo: await client.getExchangeInfo(),
      })
    } catch (error) {
      degradedReasons.push(toExternalInvestmentErrorCode(error))
      log({
        level: 'warn',
        msg: 'external investments binance exchange info fetch failed',
        provider: 'binance',
        connectionId,
        requestId: requestId ?? 'n/a',
        errMessage: sanitizeError(error),
      })
      return { trades, degradedReasons }
    }

    for (const symbol of symbols.slice(0, 50)) {
      try {
        trades.push(...(await client.getTrades({ symbol, limit: 500 })))
      } catch (error) {
        degradedReasons.push(toExternalInvestmentErrorCode(error))
        log({
          level: 'warn',
          msg: 'external investments binance trades fetch failed',
          provider: 'binance',
          connectionId,
          requestId: requestId ?? 'n/a',
          symbol,
          errMessage: sanitizeError(error),
        })
      }
    }

    return { trades, degradedReasons }
  }

  const safeBinanceArray = async <T>(
    providerCall: () => Promise<T[]>,
    fallback: T[],
    onError: (error: unknown) => void
  ) => {
    try {
      return await providerCall()
    } catch (error) {
      onError(error)
      return fallback
    }
  }

  const syncBinanceConnection = async ({
    connection,
    payload,
    requestId,
    signal,
  }: {
    connection: ExternalInvestmentConnectionRecord
    /** The connection lease: expiring it cancels in-flight provider requests. */
    signal?: AbortSignal
    payload: Extract<ExternalInvestmentCredentialPayload, { provider: 'binance' }>
    requestId?: string
  }) => {
    const generatedAt = new Date().toISOString()
    const client = createBinanceReadonlyClient({
      apiKey: payload.apiKey,
      apiSecret: payload.apiSecret,
      baseUrl: payload.baseUrl ?? env.BINANCE_SPOT_BASE_URL,
      recvWindowMs: env.BINANCE_SPOT_RECV_WINDOW_MS,
      timeoutMs: env.BINANCE_SPOT_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    })
    const degradedReasons: string[] = []
    const accountInfo = await client.getAccountInfo()
    const deposits = await safeBinanceArray(
      () => client.getDeposits({ limit: 1000 }),
      [] as BinanceCashFlow[],
      error => degradedReasons.push(toExternalInvestmentErrorCode(error))
    )
    const withdrawals = await safeBinanceArray(
      () => client.getWithdrawals({ limit: 1000 }),
      [] as BinanceCashFlow[],
      error => degradedReasons.push(toExternalInvestmentErrorCode(error))
    )
    const coins = await safeBinanceArray(
      () => client.getAllCoinsInfo(),
      [] as BinanceCoinInfo[],
      error => degradedReasons.push(toExternalInvestmentErrorCode(error))
    )
    const tradesResult = await listBinanceTrades({
      connectionId: connection.id,
      client,
      ...(requestId ? { requestId } : {}),
    })
    degradedReasons.push(...tradesResult.degradedReasons)

    const baseSnapshot = normalizeBinanceSnapshot({
      connectionId: String(connection.id),
      generatedAt,
      accountAlias: payload.accountAlias ?? null,
      accountInfo,
      trades: tradesResult.trades,
      deposits,
      withdrawals,
      coins,
    })
    const fetchedAt = new Date()

    let snapshot = baseSnapshot
    if (env.EXTERNAL_INVESTMENTS_BINANCE_VALUATION_ENABLED) {
      const targetCurrency = env.EXTERNAL_INVESTMENTS_VALUATION_TARGET_CURRENCY
      // No static FX rate: live EURUSDT first, then the canonical
      // fx_rate_snapshot (ECB) fallback; no reliable rate → position stays
      // unvalued (FX_RATE_UNAVAILABLE) instead of a fake precise value.
      const fxFetcher = createBinanceUsdEurFxFetcher({
        tickerFetcher: params => client.getTickerPrice(params),
        now: () => new Date().toISOString(),
        snapshotFxFetcher: createSnapshotFxFetcher({
          readLatestRate: params => repository.getLatestFxRate(params),
          now: () => new Date().toISOString(),
        }),
      })
      try {
        const enriched = await enrichBinanceValuations({
          snapshot: baseSnapshot,
          targetCurrency,
          now: () => new Date().toISOString(),
          tickerFetcher: params => client.getTickerPrice(params),
          fxFetcher,
        })
        snapshot = enriched.snapshot
        log({
          level: 'info',
          msg: 'binance valuation enrichment completed',
          connectionId: connection.id,
          enrichedCount: enriched.enrichedCount,
          failedCount: enriched.failedCount,
          valuationSnapshotCount: enriched.valuationSnapshots.length,
        })
      } catch (error) {
        degradedReasons.push('VALUATION_PARTIAL')
        log({
          level: 'warn',
          msg: 'binance valuation enrichment failed',
          connectionId: connection.id,
          error: toSafeExternalInvestmentErrorMessage(error),
        })
      }
    }

    const persistedSnapshot: ExternalInvestmentNormalizedSnapshot = {
      ...snapshot,
      degradedReasons: Array.from(new Set([...snapshot.degradedReasons, ...degradedReasons])),
      warnings:
        tradesResult.trades.length === 0
          ? [
              ...snapshot.warnings,
              'Binance trade import found no valid pair history; cost basis remains unknown without supported trade history.',
            ]
          : snapshot.warnings,
    }
    const rowCounts = await repository.upsertCanonicalSnapshot({
      connection,
      snapshot: persistedSnapshot,
      ...(requestId ? { requestId } : {}),
    })

    return {
      rowCounts,
      degradedReasons: Array.from(new Set([...snapshot.degradedReasons, ...degradedReasons])),
      ledger: {
        provider: 'binance',
        snapshot: persistedSnapshot,
        fetchedAt,
      } satisfies LedgerSyncInput,
    }
  }

  const syncCredentialRecord = async ({
    record,
    requestId,
    triggerSource,
  }: {
    record: ExternalInvestmentEnvironmentRecord
    requestId?: string
    triggerSource: string
  }) => {
    const runId = `external-investments-${randomUUID()}`
    const startedAt = new Date()
    const connection = record.connection

    if (requestId) {
      const claimed = await claimExternalInvestmentRequestSync({
        redisClient,
        requestId,
        providerConnectionId: connection.providerConnectionId,
      })
      const existing = await repository.findSyncRunForRequestConnection({
        requestId,
        providerConnectionId: connection.providerConnectionId,
      })

      if (!claimed || existing) {
        await repository.updateProviderHealth({
          provider: connection.provider,
          enabled: true,
          status: 'idle',
          requestId,
          skipped: true,
          metadata: {
            reason: 'duplicate_in_request',
            providerConnectionId: connection.providerConnectionId,
            existingRunId: existing?.id ?? null,
            existingStatus: existing?.status ?? null,
            triggerSource,
          },
        })
        log({
          level: 'info',
          msg: 'EXTERNAL_SYNC_SKIPPED_DUPLICATE_IN_REQUEST',
          provider: connection.provider,
          connectionId: connection.id,
          providerConnectionId: connection.providerConnectionId,
          requestId,
          existingRunId: existing?.id ?? null,
          existingStatus: existing?.status ?? null,
          triggerSource,
        })
        return
      }
    }

    await repository.createSyncRun({
      runId,
      ...(requestId ? { requestId } : {}),
      provider: connection.provider,
      connectionId: connection.id,
      providerConnectionId: connection.providerConnectionId,
      triggerSource,
    })

    const lock = await acquireConnectionLock(record)
    if (!lock) {
      await repository.finishSyncRun({
        runId,
        status: 'skipped',
        startedAt,
        errorCode: 'PROVIDER_PARTIAL_DATA',
        errorMessage: 'Connection sync skipped because another run owns the lock.',
      })
      await repository.updateProviderHealth({
        provider: connection.provider,
        enabled: true,
        status: 'idle',
        ...(requestId ? { requestId } : {}),
        skipped: true,
        metadata: { reason: 'lock_not_acquired' },
      })
      return
    }

    try {
      await repository.updateConnectionSyncState({
        connectionId: connection.id,
        status: 'syncing',
        attempted: true,
      })

      const result =
        record.payload.provider === 'ibkr'
          ? await syncIbkrConnection({
              connection,
              payload: record.payload,
              signal: lock.signal,
              ...(requestId ? { requestId } : {}),
            })
          : await syncBinanceConnection({
              connection,
              payload: record.payload,
              signal: lock.signal,
              ...(requestId ? { requestId } : {}),
            })

      const durationMs = Date.now() - startedAt.getTime()
      const degradedReasons = Array.from(new Set(result.degradedReasons))
      const status = degradedReasons.length > 0 ? 'degraded' : 'success'

      if (degradedReasons.length > 0) {
        await repository.updateConnectionSyncState({
          connectionId: connection.id,
          status: 'degraded',
          lastSyncStatus: 'PARTIAL',
          lastSyncReasonCode: degradedReasons[0] ?? 'PROVIDER_PARTIAL_DATA',
          lastErrorCode: null,
          lastErrorMessage: null,
          syncMetadata: {
            rowCounts: result.rowCounts,
            degradedReasons,
          },
          success: true,
        })
      } else {
        // Without this branch a clean sync leaves the connection stuck on
        // status 'syncing' with no lastSuccessAt, which reads as stale data.
        await repository.updateConnectionSyncState({
          connectionId: connection.id,
          status: 'connected',
          lastSyncStatus: 'OK',
          lastSyncReasonCode: 'SUCCESS',
          lastErrorCode: null,
          lastErrorMessage: null,
          syncMetadata: {
            rowCounts: result.rowCounts,
            degradedReasons: [],
          },
          success: true,
        })
      }

      await repository.finishSyncRun({
        runId,
        status,
        startedAt,
        rowCounts: result.rowCounts,
        degradedReasons,
      })
      await repository.updateProviderHealth({
        provider: connection.provider,
        enabled: true,
        status: degradedReasons.length > 0 ? 'degraded' : 'healthy',
        ...(requestId ? { requestId } : {}),
        durationMs,
        rawImportCount: result.rowCounts.rawImports ?? 0,
        normalizedRowCount:
          (result.rowCounts.accounts ?? 0) +
          (result.rowCounts.instruments ?? 0) +
          (result.rowCounts.positions ?? 0) +
          (result.rowCounts.trades ?? 0) +
          (result.rowCounts.cashFlows ?? 0),
        success: true,
        metadata: { degradedReasons },
      })
      log({
        level: degradedReasons.length > 0 ? 'warn' : 'info',
        msg: 'external investments connection sync completed',
        provider: connection.provider,
        connectionId: connection.id,
        requestId: requestId ?? 'n/a',
        durationMs,
        rowCounts: result.rowCounts,
        degradedReasons,
      })

      // Once the legacy writes have succeeded; the lock still covers it.
      await writeLedger(result.ledger, {
        connectionId: connection.id,
        ...(requestId ? { requestId } : {}),
      })
    } catch (error) {
      const failure = providerFailureStatus(error)
      await repository.updateConnectionSyncState({
        connectionId: connection.id,
        status: 'error',
        lastSyncStatus: 'KO',
        lastSyncReasonCode: failure.errorCode,
        lastErrorCode: failure.errorCode,
        lastErrorMessage: failure.errorMessage,
        syncMetadata: { provider: connection.provider },
        failed: true,
      })
      await repository.finishSyncRun({
        runId,
        status: 'failed',
        startedAt,
        errorCode: failure.errorCode,
        errorMessage: failure.errorMessage,
        degradedReasons: [failure.errorCode],
      })
      await repository.updateProviderHealth({
        provider: connection.provider,
        enabled: true,
        status: 'failing',
        ...(requestId ? { requestId } : {}),
        durationMs: Date.now() - startedAt.getTime(),
        errorCode: failure.errorCode,
        errorMessage: failure.errorMessage,
        failed: true,
      })
      log({
        level: 'error',
        msg: 'external investments connection sync failed',
        provider: connection.provider,
        connectionId: connection.id,
        requestId: requestId ?? 'n/a',
        errCode: failure.errorCode,
        errMessage: failure.errorMessage,
      })
    } finally {
      const released = await lock.release()
      if (released !== 'released') {
        log({
          level: 'warn',
          msg: 'external investments connection lock release skipped',
          provider: connection.provider,
          connectionId: connection.id,
          requestId: requestId ?? 'n/a',
          releaseStatus: released,
        })
      }
    }
  }

  const syncProvider = async ({
    provider,
    requestId,
    triggerSource,
  }: {
    provider: ExternalInvestmentProvider
    requestId?: string
    triggerSource: string
  }) => {
    if (!env.EXTERNAL_INVESTMENTS_ENABLED || !isProviderEnabled({ env, provider })) {
      await repository.updateProviderHealth({
        provider,
        enabled: false,
        status: 'idle',
        ...(requestId ? { requestId } : {}),
        skipped: true,
        metadata: { reason: 'provider_disabled' },
      })
      log({
        level: 'info',
        msg: 'external investments provider sync skipped because disabled',
        provider,
        requestId: requestId ?? 'n/a',
      })
      return
    }

    const payload = serverConfig.credentials[provider]
    if (!payload) {
      await repository.updateProviderHealth({
        provider,
        enabled: true,
        status: 'idle',
        ...(requestId ? { requestId } : {}),
        skipped: true,
        errorCode: 'PROVIDER_CREDENTIALS_MISSING',
        errorMessage: 'Provider credentials are not configured.',
        metadata: { reason: 'credentials_missing' },
      })
      log({
        level: 'info',
        msg: 'external investments provider sync skipped because credentials are missing',
        provider,
        requestId: requestId ?? 'n/a',
      })
      return
    }

    const connection = await repository.ensureEnvironmentConnection(provider)
    await syncCredentialRecord({
      record: { connection, payload },
      ...(requestId ? { requestId } : {}),
      triggerSource,
    })
  }

  const generateBundle = async (requestId?: string) => {
    try {
      const bundle = await repository.generateContextBundle(requestId ? { requestId } : {})
      log({
        level: 'info',
        msg: 'external investments advisor bundle generated',
        requestId: requestId ?? 'n/a',
        totalKnownValue: bundle.totalKnownValue,
        unknownValuePositionCount: bundle.unknownValuePositionCount,
        confidence: bundle.confidence,
      })
    } catch (error) {
      log({
        level: 'warn',
        msg: 'external investments advisor bundle generation failed',
        requestId: requestId ?? 'n/a',
        errMessage: sanitizeError(error),
      })
    }
  }

  return {
    async handleJob(job: ExternalInvestmentsJob) {
      if (isExternalInvestmentsSafeModeActive(env)) {
        log({
          level: 'warn',
          msg: 'external investments job skipped because safe mode is enabled',
          jobType: job.type,
          requestId: job.requestId ?? 'n/a',
        })
        return
      }

      if (job.type === 'externalInvestments.syncAll') {
        await syncProvider({
          provider: 'ibkr',
          ...(job.requestId ? { requestId: job.requestId } : {}),
          triggerSource: 'worker.syncAll',
        })
        await syncProvider({
          provider: 'binance',
          ...(job.requestId ? { requestId: job.requestId } : {}),
          triggerSource: 'worker.syncAll',
        })
        await generateBundle(job.requestId)
        return
      }

      if (job.type === 'externalInvestments.syncProvider') {
        await syncProvider({
          provider: job.provider,
          ...(job.requestId ? { requestId: job.requestId } : {}),
          triggerSource: 'worker.syncProvider',
        })
        await generateBundle(job.requestId)
        return
      }

      const connectionId = Number(job.connectionId)
      const connection = await repository.getConnectionById(connectionId)
      const payload = serverConfig.credentials[job.provider]
      if (!connection || connection.provider !== job.provider || !payload) {
        await repository.updateProviderHealth({
          provider: job.provider,
          enabled: true,
          status: 'idle',
          ...(job.requestId ? { requestId: job.requestId } : {}),
          skipped: true,
          errorCode: 'PROVIDER_CREDENTIALS_MISSING',
          errorMessage: 'Requested connection credential was not found.',
          metadata: { connectionId },
        })
        return
      }

      await syncCredentialRecord({
        record: { connection, payload },
        ...(job.requestId ? { requestId: job.requestId } : {}),
        triggerSource: 'worker.syncConnection',
      })
      await generateBundle(job.requestId)
    },
  }
}
