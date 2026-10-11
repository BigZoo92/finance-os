import { type createDbClient, schema } from '@finance-os/db'
import { createLedgerRepository } from '@finance-os/db/ledger'
import type {
  ExternalInvestmentAssetClass,
  ExternalInvestmentCanonicalAccount,
  ExternalInvestmentCanonicalCashFlow,
  ExternalInvestmentCanonicalInstrument,
  ExternalInvestmentCanonicalPosition,
  ExternalInvestmentCanonicalTrade,
  ExternalInvestmentCashFlowType,
  ExternalInvestmentNormalizedSnapshot,
  ExternalInvestmentProvider,
  ExternalInvestmentSourceConfidence,
  ExternalInvestmentValueSource,
} from '@finance-os/external-investments'
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lte, max } from 'drizzle-orm'
import { countSkip, emptyLedgerBatch, type LedgerBatch } from './batch'
import { mapBinanceSnapshot } from './binance'
import { mapIbkrStatement } from './ibkr'
import { mapPowensSync, type PowensLedgerAccountRow } from './powens'
import {
  createLedgerWriter,
  type LedgerIngestOutcome,
  type LedgerIngestSession,
  type LedgerWriterLog,
} from './writer'

/**
 * One-shot backfill of the legacy provider tables into the point-in-time
 * ledger, through the same mappers as the live double write. It only fills
 * gaps, so a second run inserts nothing:
 *
 * - accounts are upserted and instruments ensured (reference data, idempotent);
 * - a transaction is written only when its source key is not in the ledger
 *   yet (`available_at` = the legacy row's creation, or first sighting);
 * - a holding snapshot is written only for a complete legacy picture and only
 *   when the ledger has no complete snapshot of the account recorded since
 *   that picture was written.
 *
 * Complete legacy picture:
 * - Powens: the stored balance of an enabled account, observed when the row
 *   was last written (`financial_account.updated_at`).
 * - IBKR / Binance: legacy positions are updated in place and never removed,
 *   so the account's picture is the set of positions written by the sync run
 *   that last wrote the account (`last_seen_at` of the account inside the
 *   run's [started_at, finished_at] window). The run must have succeeded
 *   (`success` or `degraded`; a failed run may have rewritten only some
 *   positions) and have written at least one position; for IBKR at least one
 *   real OpenPositions row (cash synthesized from the CashReport alone does
 *   not prove the OpenPositions section was present) and a report date.
 *
 * Manual assets (`asset`/`investment_position` with origin `manual`) are not
 * backfilled: they are edited through the API, which has no ledger write, so a
 * one-shot copy would silently diverge from the owner's data.
 */

type BackfillDb = ReturnType<typeof createDbClient>['db']

type BackfillSink = Pick<LedgerIngestSession, 'write' | 'fail' | 'finish'>

const BACKFILL_KIND = 'legacy_backfill'
const KEY_LOOKUP_CHUNK = 1000

const chunk = <T>(items: readonly T[], size: number) => {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

const latestMax = (dates: readonly Date[]) =>
  dates.reduce<Date | null>(
    (latest, date) => (!latest || date.getTime() > latest.getTime() ? date : latest),
    null
  )

const earliestMin = (dates: readonly Date[]) =>
  dates.reduce<Date | null>(
    (first, date) => (!first || date.getTime() < first.getTime() ? date : first),
    null
  )

/** Counts what a run would write, without writing (`--dry-run`). */
const createDryRunSink = (): BackfillSink => {
  const stats: Record<string, number> = {}
  const add = (key: string, count: number) => {
    if (count !== 0) stats[key] = (stats[key] ?? 0) + count
  }
  let failures = 0
  return {
    write: async batch => {
      add('accountsToUpsert', batch.accounts.length)
      add('snapshotsToWrite', batch.snapshots.length)
      add('transactionsToWrite', batch.transactions.length)
      for (const [reason, count] of Object.entries(batch.skipped)) add(`skipped.${reason}`, count)
    },
    fail: () => {
      failures += 1
    },
    finish: async () => ({
      status: failures === 0 ? 'succeeded' : 'failed',
      ingestRunId: null,
      stats,
    }),
  }
}

// ---------------------------------------------------------------------------
// Ledger lookups that make the backfill gap-filling.
// ---------------------------------------------------------------------------

const recordedSourceKeys = async (db: BackfillDb, keys: readonly string[]) => {
  const found = new Set<string>()
  for (const part of chunk([...new Set(keys)], KEY_LOOKUP_CHUNK)) {
    const rows = await db
      .selectDistinct({ sourceKey: schema.ledgerTransaction.sourceKey })
      .from(schema.ledgerTransaction)
      .where(inArray(schema.ledgerTransaction.sourceKey, part))
    for (const row of rows) found.add(row.sourceKey)
  }
  return found
}

/** When each account's latest complete snapshot was recorded. */
const lastCompleteSnapshotRecordedAt = async (db: BackfillDb, accountIds: readonly string[]) => {
  if (accountIds.length === 0) return new Map<string, Date>()
  const rows = await db
    .select({
      accountId: schema.ledgerHoldingSnapshot.accountId,
      recordedAt: max(schema.ledgerHoldingSnapshot.recordedAt),
    })
    .from(schema.ledgerHoldingSnapshot)
    .where(
      and(
        inArray(schema.ledgerHoldingSnapshot.accountId, [...accountIds]),
        eq(schema.ledgerHoldingSnapshot.isComplete, true)
      )
    )
    .groupBy(schema.ledgerHoldingSnapshot.accountId)
  return new Map(
    rows.flatMap(row =>
      row.recordedAt ? [[row.accountId, new Date(row.recordedAt)] as const] : []
    )
  )
}

/**
 * Drops the facts the ledger already holds: snapshots of accounts with a
 * complete snapshot recorded since `pictureWrittenAt`, transactions whose
 * source key is known.
 */
const keepMissingFacts = async (
  db: BackfillDb,
  batch: LedgerBatch,
  pictureWrittenAt: ReadonlyMap<string, Date> = new Map()
): Promise<LedgerBatch> => {
  const recordedAt = await lastCompleteSnapshotRecordedAt(
    db,
    batch.snapshots.map(snapshot => snapshot.accountId)
  )
  const snapshots = batch.snapshots.filter(snapshot => {
    const writtenAt = pictureWrittenAt.get(snapshot.accountId) ?? snapshot.availableAt
    const covered = recordedAt.get(snapshot.accountId)
    return !covered || covered.getTime() < writtenAt.getTime()
  })
  const known = await recordedSourceKeys(
    db,
    batch.transactions.map(transaction => transaction.sourceKey)
  )
  const transactions = batch.transactions.filter(transaction => !known.has(transaction.sourceKey))
  const kept: LedgerBatch = { ...batch, snapshots, transactions, skipped: { ...batch.skipped } }
  countSkip(kept, 'backfillSnapshotAlreadyCovered', batch.snapshots.length - snapshots.length)
  countSkip(
    kept,
    'backfillTransactionAlreadyRecorded',
    batch.transactions.length - transactions.length
  )
  return kept
}

// ---------------------------------------------------------------------------
// Powens: financial_account and transaction.
// ---------------------------------------------------------------------------

const backfillPowens = async (db: BackfillDb, sink: BackfillSink, pageSize: number) => {
  const [connections, accountRows] = await Promise.all([
    db
      .select({
        powensConnectionId: schema.powensConnection.powensConnectionId,
        institution: schema.powensConnection.providerInstitutionName,
      })
      .from(schema.powensConnection),
    db
      .select({
        powensAccountId: schema.financialAccount.powensAccountId,
        powensConnectionId: schema.financialAccount.powensConnectionId,
        name: schema.financialAccount.name,
        currency: schema.financialAccount.currency,
        type: schema.financialAccount.type,
        enabled: schema.financialAccount.enabled,
        balance: schema.financialAccount.balance,
        metadata: schema.financialAccount.metadata,
        updatedAt: schema.financialAccount.updatedAt,
      })
      .from(schema.financialAccount)
      .where(eq(schema.financialAccount.provider, 'powens')),
  ])
  const institutions = new Map(
    connections.map(connection => [connection.powensConnectionId, connection.institution])
  )
  const accountsByConnection = new Map<string, PowensLedgerAccountRow[]>()
  for (const account of accountRows) {
    const group = accountsByConnection.get(account.powensConnectionId)
    if (group) group.push(account)
    else accountsByConnection.set(account.powensConnectionId, [account])
  }
  for (const [connectionId, accounts] of accountsByConnection) {
    const batch = mapPowensSync({
      institution: institutions.get(connectionId) ?? null,
      accounts,
      transactions: [],
    })
    // The balance picture was written at `updated_at` (the snapshot's availableAt).
    await sink.write(await keepMissingFacts(db, batch))
  }

  const knownAccounts = new Set(accountRows.map(account => account.powensAccountId))
  for (let lastId = 0; ;) {
    const rows = await db
      .select({
        id: schema.transaction.id,
        powensTransactionId: schema.transaction.powensTransactionId,
        powensConnectionId: schema.transaction.powensConnectionId,
        powensAccountId: schema.transaction.powensAccountId,
        bookingDate: schema.transaction.bookingDate,
        amount: schema.transaction.amount,
        currency: schema.transaction.currency,
        label: schema.transaction.label,
        labelHash: schema.transaction.labelHash,
        category: schema.transaction.category,
        createdAt: schema.transaction.createdAt,
      })
      .from(schema.transaction)
      .where(gt(schema.transaction.id, lastId))
      .orderBy(asc(schema.transaction.id))
      .limit(pageSize)
    const last = rows.at(-1)
    if (!last) break
    lastId = last.id
    const owned = rows.filter(row => knownAccounts.has(row.powensAccountId))
    const batch = mapPowensSync({
      institution: null,
      accounts: [],
      transactions: owned.map(({ createdAt, ...row }) => ({ ...row, availableAt: createdAt })),
    })
    countSkip(batch, 'backfillTransactionWithoutAccount', rows.length - owned.length)
    await sink.write(await keepMissingFacts(db, batch))
  }
}

// ---------------------------------------------------------------------------
// External investments: legacy rows back into canonical records.
// ---------------------------------------------------------------------------

const ASSET_CLASSES = new Set<string>([
  'cash',
  'equity',
  'etf',
  'crypto',
  'stablecoin',
  'fund',
  'bond',
  'commodity',
  'unknown',
])
const VALUE_SOURCES = new Set<string>([
  'provider_reported',
  'market_cache',
  'market_resolved',
  'market_resolved_estimated',
  'manual',
  'unknown',
])
const CASH_FLOW_TYPES = new Set<string>([
  'deposit',
  'withdrawal',
  'dividend',
  'interest',
  'fee',
  'tax',
  'transfer',
  'unknown',
])
const CONFIDENCES = new Set<string>(['high', 'medium', 'low', 'unknown'])

const assetClassOf = (value: string) =>
  (ASSET_CLASSES.has(value) ? value : 'unknown') as ExternalInvestmentAssetClass
const confidenceOf = (value: string) =>
  (CONFIDENCES.has(value) ? value : 'unknown') as ExternalInvestmentSourceConfidence

type AccountRow = typeof schema.externalInvestmentAccount.$inferSelect
type InstrumentRow = typeof schema.externalInvestmentInstrument.$inferSelect
type PositionRow = typeof schema.externalInvestmentPosition.$inferSelect
type TradeRow = typeof schema.externalInvestmentTrade.$inferSelect
type CashFlowRow = typeof schema.externalInvestmentCashFlow.$inferSelect

const toAccount = (
  provider: ExternalInvestmentProvider,
  row: AccountRow
): ExternalInvestmentCanonicalAccount => ({
  provider,
  connectionId: String(row.connectionId),
  accountExternalId: row.accountExternalId,
  accountType: row.accountType,
  accountAlias: row.accountAlias,
  baseCurrency: row.baseCurrency,
  metadata: row.metadata,
  degradedReasons: row.degradedReasons,
  sourceConfidence: confidenceOf(row.sourceConfidence),
  rawImportKey: null,
})

const toInstrument = (
  provider: ExternalInvestmentProvider,
  row: InstrumentRow
): ExternalInvestmentCanonicalInstrument => ({
  provider,
  connectionId: String(row.connectionId),
  instrumentKey: row.instrumentKey,
  symbol: row.symbol,
  name: row.name,
  currency: row.currency,
  assetClass: assetClassOf(row.assetClass),
  isin: row.isin,
  cusip: row.cusip,
  conid: row.conid,
  binanceAsset: row.binanceAsset,
  binanceSymbol: row.binanceSymbol,
  metadata: row.metadata,
  sourceConfidence: confidenceOf(row.sourceConfidence),
  rawImportKey: null,
})

const toPosition = (
  provider: ExternalInvestmentProvider,
  row: PositionRow
): ExternalInvestmentCanonicalPosition => ({
  provider,
  connectionId: String(row.connectionId),
  accountExternalId: row.accountExternalId,
  instrumentKey: row.instrumentKey,
  positionKey: row.positionKey,
  providerPositionId: row.providerPositionId,
  name: row.name,
  symbol: row.symbol,
  assetClass: assetClassOf(row.assetClass),
  quantity: row.quantity,
  freeQuantity: row.freeQuantity,
  lockedQuantity: row.lockedQuantity,
  currency: row.currency,
  providerValue: row.providerValue,
  normalizedValue: row.normalizedValue,
  valueCurrency: row.valueCurrency,
  valueSource: (VALUE_SOURCES.has(row.valueSource)
    ? row.valueSource
    : 'unknown') as ExternalInvestmentValueSource,
  valueAsOf: row.valueAsOf?.toISOString() ?? null,
  costBasis: row.costBasis,
  costBasisCurrency: row.costBasisCurrency,
  realizedPnl: row.realizedPnl,
  unrealizedPnl: row.unrealizedPnl,
  metadata: row.metadata,
  assumptions: row.assumptions,
  degradedReasons: row.degradedReasons,
  sourceConfidence: confidenceOf(row.sourceConfidence),
  rawImportKey: null,
})

const toTrade = (
  provider: ExternalInvestmentProvider,
  row: TradeRow
): ExternalInvestmentCanonicalTrade => ({
  provider,
  connectionId: String(row.connectionId),
  accountExternalId: row.accountExternalId,
  instrumentKey: row.instrumentKey,
  tradeKey: row.tradeKey,
  providerTradeId: row.providerTradeId,
  symbol: row.symbol,
  side: row.side === 'buy' || row.side === 'sell' ? row.side : 'unknown',
  quantity: row.quantity,
  price: row.price,
  grossAmount: row.grossAmount,
  netAmount: row.netAmount,
  currency: row.currency,
  feeAmount: row.feeAmount,
  feeAsset: row.feeAsset,
  tradedAt: row.tradedAt.toISOString(),
  metadata: row.metadata,
  sourceConfidence: confidenceOf(row.sourceConfidence),
  rawImportKey: null,
})

const toCashFlow = (
  provider: ExternalInvestmentProvider,
  row: CashFlowRow
): ExternalInvestmentCanonicalCashFlow => ({
  provider,
  connectionId: String(row.connectionId),
  accountExternalId: row.accountExternalId,
  cashFlowKey: row.cashFlowKey,
  providerCashFlowId: row.providerCashFlowId,
  type: (CASH_FLOW_TYPES.has(row.type) ? row.type : 'unknown') as ExternalInvestmentCashFlowType,
  asset: row.asset,
  amount: row.amount,
  currency: row.currency,
  feeAmount: row.feeAmount,
  feeAsset: row.feeAsset,
  occurredAt: row.occurredAt.toISOString(),
  metadata: row.metadata,
  sourceConfidence: confidenceOf(row.sourceConfidence),
  rawImportKey: null,
})

const syntheticSnapshot = (
  provider: ExternalInvestmentProvider,
  connectionId: number,
  parts: Partial<
    Pick<
      ExternalInvestmentNormalizedSnapshot,
      'generatedAt' | 'accounts' | 'instruments' | 'positions' | 'trades' | 'cashFlows'
    >
  >
): ExternalInvestmentNormalizedSnapshot => ({
  provider,
  connectionId: String(connectionId),
  // No generation time: '' matches no legacy timestamp (it marks undated records).
  generatedAt: parts.generatedAt ?? '',
  accounts: parts.accounts ?? [],
  instruments: parts.instruments ?? [],
  positions: parts.positions ?? [],
  trades: parts.trades ?? [],
  cashFlows: parts.cashFlows ?? [],
  rawImports: [],
  degradedReasons: [],
  warnings: [],
})

/** The sync run that last wrote the account, when it finished successfully. */
const pictureRun = async (db: BackfillDb, connectionId: number, accountSeenAt: Date) => {
  const [run] = await db
    .select({
      status: schema.externalInvestmentSyncRun.status,
      startedAt: schema.externalInvestmentSyncRun.startedAt,
      finishedAt: schema.externalInvestmentSyncRun.finishedAt,
    })
    .from(schema.externalInvestmentSyncRun)
    .where(
      and(
        eq(schema.externalInvestmentSyncRun.connectionId, connectionId),
        lte(schema.externalInvestmentSyncRun.startedAt, accountSeenAt),
        isNotNull(schema.externalInvestmentSyncRun.finishedAt),
        gte(schema.externalInvestmentSyncRun.finishedAt, accountSeenAt)
      )
    )
    .orderBy(desc(schema.externalInvestmentSyncRun.startedAt))
    .limit(1)
  return run ?? null
}

const backfillExternalConnection = async (
  db: BackfillDb,
  sink: BackfillSink,
  connection: { id: number; provider: ExternalInvestmentProvider },
  startedAt: Date
) => {
  const [accountRows, instrumentRows, positionRows, tradeRows, cashFlowRows] = await Promise.all([
    db
      .select()
      .from(schema.externalInvestmentAccount)
      .where(eq(schema.externalInvestmentAccount.connectionId, connection.id)),
    db
      .select()
      .from(schema.externalInvestmentInstrument)
      .where(eq(schema.externalInvestmentInstrument.connectionId, connection.id)),
    db
      .select()
      .from(schema.externalInvestmentPosition)
      .where(eq(schema.externalInvestmentPosition.connectionId, connection.id)),
    db
      .select()
      .from(schema.externalInvestmentTrade)
      .where(eq(schema.externalInvestmentTrade.connectionId, connection.id)),
    db
      .select()
      .from(schema.externalInvestmentCashFlow)
      .where(eq(schema.externalInvestmentCashFlow.connectionId, connection.id)),
  ])
  const { provider } = connection
  const accounts = accountRows.map(row => toAccount(provider, row))
  const instruments = instrumentRows.map(row => toInstrument(provider, row))

  // Holdings: one complete picture per account, when the legacy rows prove it.
  for (const accountRow of accountRows) {
    const account = toAccount(provider, accountRow)
    const run = await pictureRun(db, connection.id, accountRow.lastSeenAt)
    const skip = (reason: string) => {
      const batch = emptyLedgerBatch()
      countSkip(batch, reason)
      return sink.write(batch)
    }
    if (!run?.finishedAt) {
      await skip('backfillPictureWithoutSyncRun')
      continue
    }
    if (run.status !== 'success' && run.status !== 'degraded') {
      await skip('backfillPictureFromFailedRun')
      continue
    }
    const seenRows = positionRows.filter(
      row =>
        row.accountExternalId === accountRow.accountExternalId &&
        row.lastSeenAt.getTime() >= run.startedAt.getTime() &&
        row.lastSeenAt.getTime() <= (run.finishedAt?.getTime() ?? 0)
    )
    const positions = seenRows.map(row => toPosition(provider, row))
    const realPositions =
      provider === 'ibkr'
        ? positions.filter(position => position.metadata?.synthetic !== true)
        : positions
    if (realPositions.length === 0) {
      await skip('backfillPictureWithoutPositions')
      continue
    }
    const writtenAt = latestMax(seenRows.map(row => row.lastSeenAt)) ?? run.finishedAt
    const batch =
      provider === 'ibkr'
        ? mapIbkrStatement({
            snapshot: syntheticSnapshot(provider, connection.id, {
              accounts: [account],
              instruments,
              positions,
            }),
            facts: { reportDate: null, openPositionsReported: true, accounts: new Map() },
            fetchedAt: writtenAt,
          })
        : mapBinanceSnapshot({
            snapshot: syntheticSnapshot(provider, connection.id, {
              // Balances were read at the sync's generation time, which every
              // non-enriched position kept as `value_as_of`.
              generatedAt: (
                earliestMin(
                  positions.flatMap(position =>
                    position.valueAsOf ? [new Date(position.valueAsOf)] : []
                  )
                ) ?? run.startedAt
              ).toISOString(),
              accounts: [account],
              positions,
            }),
            fetchedAt: writtenAt,
          })
    await sink.write(
      await keepMissingFacts(
        db,
        batch,
        new Map(batch.snapshots.map(snapshot => [snapshot.accountId, run.startedAt]))
      )
    )
  }

  // Facts: every trade and cash movement, available from their first sighting.
  const firstSeen = new Map<string, Date>([
    ...tradeRows.map(row => [row.tradeKey, row.firstSeenAt] as const),
    ...cashFlowRows.map(row => [row.cashFlowKey, row.firstSeenAt] as const),
  ])
  const facts = syntheticSnapshot(provider, connection.id, {
    accounts,
    instruments,
    trades: tradeRows.map(row => toTrade(provider, row)),
    cashFlows: cashFlowRows.map(row => toCashFlow(provider, row)),
  })
  const availableAtOf = (legacyKey: string) => firstSeen.get(legacyKey)
  const batch =
    provider === 'ibkr'
      ? mapIbkrStatement({
          snapshot: facts,
          facts: { reportDate: null, openPositionsReported: false, accounts: new Map() },
          fetchedAt: startedAt,
          holdings: false,
          availableAtOf,
        })
      : mapBinanceSnapshot({
          snapshot: facts,
          fetchedAt: startedAt,
          holdings: false,
          availableAtOf,
        })
  await sink.write(await keepMissingFacts(db, batch))
}

const backfillExternalInvestments = async (db: BackfillDb, sink: BackfillSink, startedAt: Date) => {
  const connections = await db
    .select({
      id: schema.externalInvestmentConnection.id,
      provider: schema.externalInvestmentConnection.provider,
    })
    .from(schema.externalInvestmentConnection)
    .orderBy(asc(schema.externalInvestmentConnection.id))
  for (const connection of connections) {
    if (connection.provider !== 'ibkr' && connection.provider !== 'binance') continue
    await backfillExternalConnection(
      db,
      sink,
      { id: connection.id, provider: connection.provider },
      startedAt
    )
  }
}

export type LedgerBackfillOptions = {
  db: BackfillDb
  log: LedgerWriterLog
  /** Maps and counts without writing anything. */
  dryRun?: boolean
  pageSize?: number
  requestId?: string
}

export const runLedgerBackfill = async ({
  db,
  log,
  dryRun = false,
  pageSize = 2000,
  requestId,
}: LedgerBackfillOptions): Promise<LedgerIngestOutcome> => {
  const startedAt = new Date()
  const sink: BackfillSink | null = dryRun
    ? createDryRunSink()
    : await createLedgerWriter({ ledger: createLedgerRepository(db), log }).open({
        source: 'backfill_legacy',
        kind: BACKFILL_KIND,
        ...(requestId ? { requestId } : {}),
      })
  if (!sink) return { status: 'failed', ingestRunId: null, stats: {} }

  for (const [stage, step] of [
    ['powens', () => backfillPowens(db, sink, pageSize)],
    ['external_investments', () => backfillExternalInvestments(db, sink, startedAt)],
  ] as const) {
    try {
      await step()
    } catch (error) {
      // Reading the legacy tables failed: record it and keep the other provider.
      sink.fail(`backfill.${stage}`, error)
    }
  }
  return sink.finish()
}
