import {
  canonicalJson,
  type EnsureInstrumentInput,
  type LedgerHoldingLineInput,
  type LedgerPriceInput,
  type LedgerRepository,
  type LedgerTransactionInput,
} from '@finance-os/db/ledger'
import { RESEARCH_UNIVERSE } from '@finance-os/market-data/universe'
import {
  addDecimals,
  type LedgerBatch,
  type LedgerHoldingLineDraft,
  type LedgerSourceName,
  type LedgerTransactionDraft,
} from './batch'

export type LedgerWriterLog = (
  event: Record<string, unknown> & { level: 'debug' | 'info' | 'warn' | 'error'; msg: string }
) => void

/** The ledger repository surface the writer needs (a fake in unit tests). */
export type LedgerWriterRepository = Pick<
  LedgerRepository,
  | 'startIngestRun'
  | 'finishIngestRun'
  | 'upsertAccount'
  | 'ensureInstrument'
  | 'recordHoldingSnapshot'
  | 'recordTransactions'
  | 'recordPrices'
> &
  Partial<Pick<LedgerRepository, 'classificationsAsOf' | 'recordClassification'>>

/** Verified research-universe facts by ISIN: the seed classification of a held fund. */
const UNIVERSE_BY_ISIN = new Map(
  RESEARCH_UNIVERSE.filter(entry => entry.isin !== null).map(entry => [entry.isin as string, entry])
)

export type LedgerIngestOptions = {
  /** Provenance stamped on every fact: the provider, or `backfill_legacy`. */
  source: LedgerSourceName
  kind: string
  requestId?: string
  /** Identifiers safe to log with the outcome (never account numbers or amounts). */
  logContext?: Record<string, string | number>
}

export type LedgerIngestStatus = 'succeeded' | 'partial' | 'failed'

export type LedgerIngestOutcome = {
  status: LedgerIngestStatus
  ingestRunId: number | null
  stats: Record<string, number>
}

export type LedgerIngestSession = {
  ingestRunId: number
  write: (batch: LedgerBatch) => Promise<void>
  /** Records a failure that happened outside `write` (reading the source, mapping). */
  fail: (stage: string, error: unknown) => void
  finish: () => Promise<LedgerIngestOutcome>
}

/** Keeps one `recordTransactions` call (one database transaction) bounded. */
const TRANSACTION_CHUNK_SIZE = 500

/**
 * Loggable fields of an error. Drizzle wraps database errors in a message that
 * embeds the SQL parameters (amounts, labels), and PostgreSQL messages can
 * quote values, so only names and SQLSTATE-level fields are kept for them.
 */
export const safeLedgerErrorFields = (error: unknown) => {
  let databaseError: Record<string, unknown> | null = null
  for (let cause: unknown = error, depth = 0; cause && depth < 4; depth += 1) {
    const record = cause as Record<string, unknown>
    if (typeof record.code === 'string' && /^[0-9A-Z]{5}$/.test(record.code)) {
      databaseError = record
      break
    }
    cause = record.cause
  }
  const fields: Record<string, string> = {
    errName: error instanceof Error ? error.name : typeof error,
  }
  if (databaseError) {
    fields.errCode = String(databaseError.code)
    for (const [key, field] of [
      ['table_name', 'errTable'],
      ['constraint_name', 'errConstraint'],
      ['routine', 'errRoutine'],
    ] as const) {
      const value = databaseError[key]
      if (typeof value === 'string' && value.length > 0) fields[field] = value
    }
  } else if (error instanceof Error && !('query' in error) && !('params' in error)) {
    fields.errMessage = error.message.replace(/"[^"]*"/g, '"…"').slice(0, 160)
  }
  return fields
}

const errorCodeOf = (stage: string, error: unknown) => {
  const fields = safeLedgerErrorFields(error)
  return `${stage}:${fields.errCode ?? fields.errName ?? 'error'}`
}

const chunk = <T>(items: readonly T[], size: number) => {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

/**
 * Lines resolving to one instrument (one ISIN listed on two exchanges) become
 * one line: quantities add up; amounts add up only in a single currency.
 */
const mergeLine = (left: LedgerHoldingLineInput, right: LedgerHoldingLineInput) => {
  const sumIn = (
    leftAmount: unknown,
    leftCurrency: string | null | undefined,
    rightAmount: unknown,
    rightCurrency: string | null | undefined
  ) =>
    typeof leftAmount === 'string' &&
    typeof rightAmount === 'string' &&
    (leftCurrency ?? null) === (rightCurrency ?? null)
      ? { amount: addDecimals(leftAmount, rightAmount), currency: leftCurrency ?? null }
      : null
  const costBasis = sumIn(
    left.costBasis,
    left.costBasisCurrency,
    right.costBasis,
    right.costBasisCurrency
  )
  const marketValue = sumIn(
    left.marketValue,
    left.marketValueCurrency,
    right.marketValue,
    right.marketValueCurrency
  )
  return {
    instrumentId: left.instrumentId,
    quantity: addDecimals(String(left.quantity), String(right.quantity)),
    ...(costBasis ? { costBasis: costBasis.amount, costBasisCurrency: costBasis.currency } : {}),
    ...(marketValue
      ? { marketValue: marketValue.amount, marketValueCurrency: marketValue.currency }
      : {}),
  } satisfies LedgerHoldingLineInput
}

/**
 * Writes mapped provider batches into the ledger inside one `ingest_run` per
 * sync. Every failure is caught, logged without payloads and counted: the
 * ledger is a second write and never breaks the sync that feeds it.
 */
export const createLedgerWriter = ({
  ledger,
  log,
}: {
  ledger: LedgerWriterRepository
  log: LedgerWriterLog
}) => {
  const open = async (options: LedgerIngestOptions): Promise<LedgerIngestSession | null> => {
    const context = {
      ledgerSource: options.source,
      ingestKind: options.kind,
      requestId: options.requestId ?? 'n/a',
      ...options.logContext,
    }
    let ingestRunId: number
    try {
      ingestRunId = await ledger.startIngestRun({
        source: options.source,
        kind: options.kind,
        requestId: options.requestId ?? null,
      })
    } catch (error) {
      log({
        level: 'error',
        msg: 'ledger ingest could not start',
        ...context,
        ...safeLedgerErrorFields(error),
      })
      return null
    }

    const stats: Record<string, number> = {}
    const add = (key: string, count = 1) => {
      if (count !== 0) stats[key] = (stats[key] ?? 0) + count
    }
    let successes = 0
    let failures = 0
    let firstErrorCode: string | null = null
    const instrumentIds = new Map<string, string>()

    const fail = (stage: string, error: unknown) => {
      failures += 1
      firstErrorCode ??= errorCodeOf(stage, error)
      log({
        level: 'warn',
        msg: 'ledger write failed',
        ...context,
        ingestRunId,
        stage,
        ...safeLedgerErrorFields(error),
      })
    }

    const resolveInstrument = async (input: EnsureInstrumentInput) => {
      const key = canonicalJson(input)
      const known = instrumentIds.get(key)
      if (known) return known
      const instrumentId = await ledger.ensureInstrument(input)
      instrumentIds.set(key, instrumentId)
      add('instrumentsResolved')
      await seedUniverseClassification(instrumentId, input)
      return instrumentId
    }

    /**
     * A held fund of the research universe gets its verified asset class, broad-index flag
     * and PEA eligibility as a `seed` declaration, once: the decision no longer abstains on
     * a line the repository already knows. The owner's declaration still wins. Fail-soft.
     */
    const seedUniverseClassification = async (
      instrumentId: string,
      input: EnsureInstrumentInput
    ) => {
      const entry = input.isin ? UNIVERSE_BY_ISIN.get(input.isin.trim().toUpperCase()) : undefined
      if (!entry || !ledger.classificationsAsOf || !ledger.recordClassification) return
      try {
        const now = new Date()
        const existing = await ledger.classificationsAsOf({
          asOf: now,
          knownAt: now,
          instrumentIds: [instrumentId],
        })
        if (existing.size > 0) return
        await ledger.recordClassification({
          instrumentId,
          assetClass: entry.assetClass === 'unclassified' ? 'other' : entry.assetClass,
          isBroadIndex: entry.isBroadIndex,
          peaEligible: entry.peaEligible,
          source: 'seed',
          note: 'univers de recherche vérifié',
          validFrom: '1970-01-01',
        })
        add('classificationsSeeded')
      } catch (error) {
        add('classificationsFailed')
        fail('classification', error)
      }
    }

    const resolveLines = async (drafts: readonly LedgerHoldingLineDraft[]) => {
      const lines = new Map<string, LedgerHoldingLineInput>()
      for (const { instrument, ...line } of drafts) {
        const resolved = { ...line, instrumentId: await resolveInstrument(instrument) }
        const existing = lines.get(resolved.instrumentId)
        lines.set(resolved.instrumentId, existing ? mergeLine(existing, resolved) : resolved)
      }
      return [...lines.values()].filter(line => String(line.quantity) !== '0')
    }

    const resolveTransaction = async ({
      instrument,
      counterInstrument,
      ...draft
    }: LedgerTransactionDraft): Promise<LedgerTransactionInput> => ({
      ...draft,
      source: options.source,
      ingestRunId,
      ...(instrument ? { instrumentId: await resolveInstrument(instrument) } : {}),
      ...(counterInstrument
        ? { counterInstrumentId: await resolveInstrument(counterInstrument) }
        : {}),
    })

    const write = async (batch: LedgerBatch) => {
      for (const [reason, count] of Object.entries(batch.skipped)) {
        add(`skipped.${reason}`, count)
      }

      const failedAccounts = new Set<string>()
      for (const account of batch.accounts) {
        try {
          await ledger.upsertAccount(account)
          add('accountsUpserted')
          successes += 1
        } catch (error) {
          failedAccounts.add(account.id)
          add('accountsFailed')
          fail('account', error)
        }
      }

      for (const { lines, ...snapshot } of batch.snapshots) {
        if (failedAccounts.has(snapshot.accountId)) {
          add('snapshotsFailed')
          continue
        }
        try {
          const result = await ledger.recordHoldingSnapshot({
            ...snapshot,
            source: options.source,
            ingestRunId,
            lines: await resolveLines(lines),
          })
          add(result.created ? 'snapshotsCreated' : 'snapshotsUnchanged')
          successes += 1
        } catch (error) {
          add('snapshotsFailed')
          fail('snapshot', error)
        }
      }

      if (batch.prices.length > 0) {
        try {
          const inputs: LedgerPriceInput[] = []
          for (const { instrument, ...price } of batch.prices) {
            inputs.push({
              ...price,
              source: options.source,
              instrumentId: await resolveInstrument(instrument),
            })
          }
          const result = await ledger.recordPrices(inputs)
          add('pricesInserted', result.inserted)
          add('pricesSuperseded', result.superseded)
          add('pricesUnchanged', result.unchanged)
          successes += 1
        } catch (error) {
          add('pricesFailed', batch.prices.length)
          fail('prices', error)
        }
      }

      const byAccount = new Map<string, LedgerTransactionDraft[]>()
      for (const draft of batch.transactions) {
        const drafts = byAccount.get(draft.accountId)
        if (drafts) drafts.push(draft)
        else byAccount.set(draft.accountId, [draft])
      }
      for (const [accountId, drafts] of byAccount) {
        if (failedAccounts.has(accountId)) {
          add('transactionsFailed', drafts.length)
          continue
        }
        for (const drafted of chunk(drafts, TRANSACTION_CHUNK_SIZE)) {
          try {
            const inputs: LedgerTransactionInput[] = []
            for (const draft of drafted) inputs.push(await resolveTransaction(draft))
            const result = await ledger.recordTransactions(inputs)
            add('transactionsInserted', result.inserted)
            add('transactionsSuperseded', result.superseded)
            add('transactionsUnchanged', result.unchanged)
            successes += 1
          } catch (error) {
            add('transactionsFailed', drafted.length)
            fail('transactions', error)
          }
        }
      }
    }

    const finish = async (): Promise<LedgerIngestOutcome> => {
      const status: LedgerIngestStatus =
        failures === 0 ? 'succeeded' : successes > 0 ? 'partial' : 'failed'
      try {
        await ledger.finishIngestRun(ingestRunId, {
          status,
          stats,
          errorCode: firstErrorCode,
        })
      } catch (error) {
        log({
          level: 'error',
          msg: 'ledger ingest could not finish',
          ...context,
          ingestRunId,
          ...safeLedgerErrorFields(error),
        })
      }
      log({
        level: status === 'succeeded' ? 'info' : status === 'partial' ? 'warn' : 'error',
        msg: 'ledger ingest finished',
        ...context,
        ingestRunId,
        status,
        stats,
      })
      return { status, ingestRunId, stats }
    }

    return { ingestRunId, write, fail, finish }
  }

  /**
   * One ingest run: maps (inside the fail-soft boundary, so a mapping bug is
   * contained too), writes every batch and finishes the run. Never throws.
   */
  const ingest = async (
    options: LedgerIngestOptions,
    buildBatches: () => readonly LedgerBatch[]
  ): Promise<LedgerIngestOutcome> => {
    const session = await open(options)
    if (!session) return { status: 'failed', ingestRunId: null, stats: {} }
    try {
      for (const batch of buildBatches()) {
        await session.write(batch)
      }
    } catch (error) {
      session.fail('mapping', error)
    }
    return session.finish()
  }

  return { open, ingest }
}

export type LedgerWriter = ReturnType<typeof createLedgerWriter>
