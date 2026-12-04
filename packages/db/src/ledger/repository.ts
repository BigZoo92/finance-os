import { and, eq, inArray, sql } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type * as schemaModule from '../schema'
import {
  ingestRun,
  ledgerAccount,
  ledgerFxRate,
  ledgerHoldingLine,
  ledgerHoldingSnapshot,
  ledgerInstrument,
  ledgerInstrumentAlias,
  ledgerInstrumentClassification,
  ledgerPrice,
  ledgerTransaction,
  rawArtifact,
  type InstrumentAssetClass,
  type LedgerAliasScheme,
  type LedgerInstrumentKind,
  type LedgerSource,
  type LedgerTransactionKind,
  type LedgerWrapper,
} from '../schema/ledger'
import {
  contentHash,
  normalizeDecimal,
  normalizeOptionalDecimal,
  type DecimalInput,
} from './canonical'

export type LedgerDb = PostgresJsDatabase<typeof schemaModule>

/** Timestamp parameter for raw SQL: ISO text with an explicit cast. */
const ts = (date: Date) => sql`${date.toISOString()}::timestamptz`

// ---------------------------------------------------------------------------
// Ingestion runs and raw artifacts
// ---------------------------------------------------------------------------

export type IngestRunStatus = 'running' | 'succeeded' | 'failed' | 'partial'

export type RawArtifactInput = {
  sha256: string
  provider: string
  kind: string
  contentType: string
  sizeBytes: number
  storageUri: string
  retrievedAt: Date
  ingestRunId?: number | null
  metadata?: Record<string, unknown> | null
}

// ---------------------------------------------------------------------------
// Accounts and instruments (reference data)
// ---------------------------------------------------------------------------

export type LedgerAccountInput = {
  id: string
  wrapper: LedgerWrapper
  displayName: string
  currency: string
  source: LedgerSource
  sourceRef?: string | null
  institution?: string | null
  venueId?: string | null
  country?: string | null
  openedAt?: string | null
  metadata?: Record<string, unknown> | null
}

export type LedgerInstrumentAliasInput = {
  scheme: LedgerAliasScheme
  value: string
  validFrom?: string | null
}

export type EnsureInstrumentInput = {
  kind: LedgerInstrumentKind
  name: string
  source: LedgerSource
  currency?: string | null
  isin?: string | null
  country?: string | null
  aliases?: LedgerInstrumentAliasInput[]
  /** Identifier to use when no strong identifier (ISIN, crypto asset, cash) exists. */
  fallbackKey?: string
}

const ISIN_PATTERN = /^[A-Z]{2}[A-Z0-9]{9}\d$/

/** Identifier strength, strongest first, used when aliases disagree. */
const ALIAS_PRIORITY: readonly LedgerAliasScheme[] = [
  'ISIN',
  'SHARE_CLASS_FIGI',
  'FIGI',
  'COMPOSITE_FIGI',
  'IBKR_CONID',
  'TICKER_MIC',
  'BINANCE_SYMBOL',
  'BINANCE_ASSET',
  'CAIP19',
  'PROVIDER_KEY',
  'LEI',
]
const aliasRank = (scheme: string) => {
  const rank = ALIAS_PRIORITY.indexOf(scheme as LedgerAliasScheme)
  return rank === -1 ? ALIAS_PRIORITY.length : rank
}

/**
 * Deterministic instrument identifier: the strongest available identifier
 * wins, so the same security reaches the same row from every source.
 */
export const deriveInstrumentId = (input: EnsureInstrumentInput): string => {
  const isin = input.isin?.trim().toUpperCase()
  if (isin && ISIN_PATTERN.test(isin)) {
    return `isin:${isin}`
  }
  if (input.kind === 'cash' && input.currency) {
    return `cash:${input.currency.toUpperCase()}`
  }
  const cryptoAsset = input.aliases?.find(alias => alias.scheme === 'BINANCE_ASSET')?.value
  if ((input.kind === 'crypto' || input.kind === 'stablecoin') && cryptoAsset) {
    return `crypto:${cryptoAsset.toUpperCase()}`
  }
  if (input.fallbackKey) {
    return `prov:${input.source}:${input.fallbackKey}`
  }
  throw new Error(
    `cannot derive an instrument id (source ${input.source}, no ISIN or fallback key)`
  )
}

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

export type LedgerTransactionInput = {
  sourceKey: string
  accountId: string
  kind: LedgerTransactionKind
  currency: string
  occurredAt: Date
  source: LedgerSource
  availableAt: Date
  instrumentId?: string | null
  quantity?: DecimalInput | null
  unitPrice?: DecimalInput | null
  grossAmount?: DecimalInput | null
  fees?: DecimalInput | null
  taxes?: DecimalInput | null
  counterInstrumentId?: string | null
  counterQuantity?: DecimalInput | null
  settledAt?: Date | null
  label?: string | null
  category?: string | null
  externalId?: string | null
  rawArtifactSha256?: string | null
  ingestRunId?: number | null
  isVoid?: boolean
}

export type RecordResult = { inserted: number; superseded: number; unchanged: number }

export type LedgerHoldingLineInput = {
  instrumentId: string
  quantity: DecimalInput
  costBasis?: DecimalInput | null
  costBasisCurrency?: string | null
  marketValue?: DecimalInput | null
  marketValueCurrency?: string | null
  unitPrice?: DecimalInput | null
  unitPriceCurrency?: string | null
}

export type LedgerHoldingSnapshotInput = {
  accountId: string
  observedAt: Date
  availableAt: Date
  source: LedgerSource
  isComplete: boolean
  includesCash?: boolean
  lines: LedgerHoldingLineInput[]
  rawArtifactSha256?: string | null
  ingestRunId?: number | null
}

export type LedgerPriceInput = {
  instrumentId: string
  priceType: 'CLOSE_RAW' | 'NAV' | 'QUOTE' | 'STATEMENT'
  priceAt: Date
  value: DecimalInput
  currency: string
  source: LedgerSource
  availableAt: Date
  rawArtifactSha256?: string | null
}

export type LedgerFxRateInput = {
  baseCurrency: string
  quoteCurrency: string
  rate: DecimalInput
  rateDate: string
  source: LedgerSource
  availableAt: Date
}

/** Point-in-time coordinates: world time `asOf`, knowledge watermark `knownAt`. */
export type AsOf = { asOf: Date; knownAt: Date }

export type ClassificationRow = {
  assetClass: InstrumentAssetClass
  isBroadIndex: boolean | null
  peaEligible: boolean | null
  source: 'owner' | 'provider' | 'seed'
}

const transactionMaterial = (input: LedgerTransactionInput) => ({
  accountId: input.accountId,
  instrumentId: input.instrumentId ?? null,
  kind: input.kind,
  quantity: normalizeOptionalDecimal(input.quantity),
  unitPrice: normalizeOptionalDecimal(input.unitPrice),
  grossAmount: normalizeOptionalDecimal(input.grossAmount),
  fees: normalizeOptionalDecimal(input.fees),
  taxes: normalizeOptionalDecimal(input.taxes),
  currency: input.currency.toUpperCase(),
  counterInstrumentId: input.counterInstrumentId ?? null,
  counterQuantity: normalizeOptionalDecimal(input.counterQuantity),
  occurredAt: input.occurredAt.toISOString(),
  settledAt: input.settledAt ? input.settledAt.toISOString() : null,
  label: input.label ?? null,
  category: input.category ?? null,
  isVoid: input.isVoid ?? false,
})

export const transactionContentHash = (input: LedgerTransactionInput) =>
  contentHash(transactionMaterial(input))

const holdingMaterial = (input: LedgerHoldingSnapshotInput) => {
  const seen = new Set<string>()
  const lines = [...input.lines]
    .map(line => {
      if (seen.has(line.instrumentId)) {
        throw new Error('duplicate holding line in one snapshot')
      }
      seen.add(line.instrumentId)
      return {
        instrumentId: line.instrumentId,
        quantity: normalizeDecimal(line.quantity),
        costBasis: normalizeOptionalDecimal(line.costBasis),
        costBasisCurrency: line.costBasisCurrency ?? null,
        marketValue: normalizeOptionalDecimal(line.marketValue),
        marketValueCurrency: line.marketValueCurrency ?? null,
        unitPrice: normalizeOptionalDecimal(line.unitPrice),
        unitPriceCurrency: line.unitPriceCurrency ?? null,
      }
    })
    .sort((left, right) => left.instrumentId.localeCompare(right.instrumentId))
  return { isComplete: input.isComplete, includesCash: input.includesCash ?? false, lines }
}

export const createLedgerRepository = (db: LedgerDb) => {
  const startIngestRun = async (input: {
    source: LedgerSource
    kind: string
    requestId?: string | null
  }) => {
    const [row] = await db
      .insert(ingestRun)
      .values({
        source: input.source,
        kind: input.kind,
        requestId: input.requestId ?? null,
        status: 'running',
      })
      .returning({ id: ingestRun.id })
    if (!row) throw new Error('ingest run insert returned no row')
    return row.id
  }

  const finishIngestRun = async (
    id: number,
    input: {
      status: Exclude<IngestRunStatus, 'running'>
      stats?: Record<string, number> | null
      errorCode?: string | null
    }
  ) => {
    await db
      .update(ingestRun)
      .set({
        status: input.status,
        finishedAt: new Date(),
        stats: input.stats ?? null,
        errorCode: input.errorCode ?? null,
      })
      .where(eq(ingestRun.id, id))
  }

  const recordRawArtifact = async (input: RawArtifactInput) => {
    const inserted = await db
      .insert(rawArtifact)
      .values({
        sha256: input.sha256,
        provider: input.provider,
        kind: input.kind,
        contentType: input.contentType,
        sizeBytes: input.sizeBytes,
        storageUri: input.storageUri,
        retrievedAt: input.retrievedAt,
        ingestRunId: input.ingestRunId ?? null,
        metadata: input.metadata ?? null,
      })
      .onConflictDoNothing({ target: rawArtifact.sha256 })
      .returning({ sha256: rawArtifact.sha256 })
    return { created: inserted.length > 0 }
  }

  /**
   * Creates the account or refreshes its descriptive fields. A wrapper or an
   * opening date the owner declared is never overwritten by ingestion.
   */
  const upsertAccount = async (input: LedgerAccountInput) => {
    await db
      .insert(ledgerAccount)
      .values({
        id: input.id,
        wrapper: input.wrapper,
        displayName: input.displayName,
        currency: input.currency.toUpperCase(),
        source: input.source,
        sourceRef: input.sourceRef ?? null,
        institution: input.institution ?? null,
        venueId: input.venueId ?? null,
        country: input.country ?? null,
        openedAt: input.openedAt ?? null,
        metadata: input.metadata ?? null,
      })
      .onConflictDoUpdate({
        target: ledgerAccount.id,
        set: {
          displayName: input.displayName,
          institution: input.institution ?? null,
          currency: input.currency.toUpperCase(),
          metadata: input.metadata ?? null,
          wrapper: sql`case when ${ledgerAccount.ownerDeclared} then ${ledgerAccount.wrapper} else ${input.wrapper} end`,
          openedAt: sql`case when ${ledgerAccount.ownerDeclared} then ${ledgerAccount.openedAt} else coalesce(${input.openedAt ?? null}::date, ${ledgerAccount.openedAt}) end`,
          updatedAt: new Date(),
        },
      })
  }

  /**
   * Owner correction of an account's wrapper, opening or closing date;
   * ingestion keeps it. `closedAt: null` reopens a closed account.
   */
  const declareAccount = async (input: {
    id: string
    wrapper?: LedgerWrapper
    openedAt?: string | null
    closedAt?: string | null
    venueId?: string | null
    country?: string | null
  }) => {
    await db
      .update(ledgerAccount)
      .set({
        ownerDeclared: true,
        updatedAt: new Date(),
        ...(input.wrapper ? { wrapper: input.wrapper } : {}),
        ...(input.openedAt !== undefined ? { openedAt: input.openedAt } : {}),
        ...(input.closedAt !== undefined ? { closedAt: input.closedAt } : {}),
        ...(input.venueId !== undefined ? { venueId: input.venueId } : {}),
        ...(input.country !== undefined ? { country: input.country } : {}),
      })
      .where(eq(ledgerAccount.id, input.id))
  }

  const ensureInstrument = async (input: EnsureInstrumentInput): Promise<string> => {
    const isin = input.isin?.trim().toUpperCase() ?? null
    const aliases: LedgerInstrumentAliasInput[] = [...(input.aliases ?? [])]
    if (isin && ISIN_PATTERN.test(isin) && !aliases.some(alias => alias.scheme === 'ISIN')) {
      aliases.push({ scheme: 'ISIN', value: isin })
    }

    // Resolve through known aliases first, so a provider key seen before an
    // ISIN keeps pointing at the same instrument. When aliases disagree, the
    // strongest identifier wins (ALIAS_PRIORITY); `listIdentityConflicts`
    // surfaces the disagreement for review.
    let instrumentId: string | undefined
    if (aliases.length > 0) {
      const matches = await db
        .select({
          instrumentId: ledgerInstrumentAlias.instrumentId,
          scheme: ledgerInstrumentAlias.scheme,
        })
        .from(ledgerInstrumentAlias)
        .where(
          sql`(${ledgerInstrumentAlias.scheme}, ${ledgerInstrumentAlias.value}) in (${sql.join(
            aliases.map(alias => sql`(${alias.scheme}, ${alias.value})`),
            sql`, `
          )}) and ${ledgerInstrumentAlias.validTo} is null`
        )
      instrumentId = [...matches].sort(
        (left, right) => aliasRank(left.scheme) - aliasRank(right.scheme)
      )[0]?.instrumentId
    }

    if (!instrumentId) {
      instrumentId = deriveInstrumentId(input)
      await db
        .insert(ledgerInstrument)
        .values({
          id: instrumentId,
          kind: input.kind,
          name: input.name,
          currency: input.currency?.toUpperCase() ?? null,
          isin: isin && ISIN_PATTERN.test(isin) ? isin : null,
          country: input.country ?? null,
        })
        .onConflictDoNothing({ target: ledgerInstrument.id })
    }

    if (aliases.length > 0) {
      // The unique index treats a NULL `valid_from` as distinct, so ON CONFLICT
      // alone would append the same alias again on every call: insert only the
      // aliases this instrument does not carry yet. Concurrent writers can
      // still race to a duplicate row, which lookups and conflict checks
      // tolerate (they compare distinct instrument ids).
      const known = await db
        .select({
          scheme: ledgerInstrumentAlias.scheme,
          value: ledgerInstrumentAlias.value,
          validFrom: ledgerInstrumentAlias.validFrom,
        })
        .from(ledgerInstrumentAlias)
        .where(eq(ledgerInstrumentAlias.instrumentId, instrumentId))
      const aliasKey = (alias: { scheme: string; value: string; validFrom?: string | null }) =>
        `${alias.scheme}\u0000${alias.value}\u0000${alias.validFrom ?? ''}`
      const seen = new Set(known.map(aliasKey))
      const missing = aliases.filter(alias => {
        const key = aliasKey(alias)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      if (missing.length > 0) {
        await db
          .insert(ledgerInstrumentAlias)
          .values(
            missing.map(alias => ({
              instrumentId,
              scheme: alias.scheme,
              value: alias.value,
              validFrom: alias.validFrom ?? null,
              source: input.source,
            }))
          )
          .onConflictDoNothing()
      }
    }
    return instrumentId
  }

  const recordTransactions = async (inputs: LedgerTransactionInput[]): Promise<RecordResult> => {
    const result: RecordResult = { inserted: 0, superseded: 0, unchanged: 0 }
    if (inputs.length === 0) return result

    return db.transaction(async tx => {
      const keys = [...new Set(inputs.map(input => input.sourceKey))]
      const latestRows = await tx.execute<{
        id: number
        source_key: string
        version: number
        content_hash: string
      }>(sql`
        select distinct on (source_key) id, source_key, version, content_hash
        from ledger_transaction
        where source_key in (${sql.join(
          keys.map(key => sql`${key}`),
          sql`, `
        )})
        order by source_key, version desc
      `)
      const latest = new Map(
        [...latestRows].map(row => [
          row.source_key,
          { id: row.id, version: row.version, contentHash: row.content_hash },
        ])
      )

      for (const input of inputs) {
        const hash = transactionContentHash(input)
        const previous = latest.get(input.sourceKey)
        if (previous && previous.contentHash === hash) {
          result.unchanged += 1
          continue
        }
        const material = transactionMaterial(input)
        const [row] = await tx
          .insert(ledgerTransaction)
          .values({
            sourceKey: input.sourceKey,
            version: previous ? previous.version + 1 : 1,
            supersedesId: previous?.id ?? null,
            contentHash: hash,
            accountId: input.accountId,
            instrumentId: material.instrumentId,
            kind: input.kind,
            quantity: material.quantity,
            unitPrice: material.unitPrice,
            grossAmount: material.grossAmount,
            fees: material.fees,
            taxes: material.taxes,
            currency: material.currency,
            counterInstrumentId: material.counterInstrumentId,
            counterQuantity: material.counterQuantity,
            occurredAt: input.occurredAt,
            settledAt: input.settledAt ?? null,
            label: input.label ?? null,
            category: input.category ?? null,
            source: input.source,
            externalId: input.externalId ?? null,
            availableAt: input.availableAt,
            rawArtifactSha256: input.rawArtifactSha256 ?? null,
            ingestRunId: input.ingestRunId ?? null,
            isVoid: input.isVoid ?? false,
          })
          .returning({ id: ledgerTransaction.id, version: ledgerTransaction.version })
        if (!row) throw new Error('ledger transaction insert returned no row')
        latest.set(input.sourceKey, { id: row.id, version: row.version, contentHash: hash })
        if (previous) {
          result.superseded += 1
        } else {
          result.inserted += 1
        }
      }
      return result
    })
  }

  const recordHoldingSnapshot = async (input: LedgerHoldingSnapshotInput) => {
    const material = holdingMaterial(input)
    const hash = contentHash(material)
    return db.transaction(async tx => {
      const [created] = await tx
        .insert(ledgerHoldingSnapshot)
        .values({
          accountId: input.accountId,
          observedAt: input.observedAt,
          availableAt: input.availableAt,
          source: input.source,
          isComplete: input.isComplete,
          includesCash: input.includesCash ?? false,
          lineCount: material.lines.length,
          contentHash: hash,
          rawArtifactSha256: input.rawArtifactSha256 ?? null,
          ingestRunId: input.ingestRunId ?? null,
        })
        .onConflictDoNothing()
        .returning({ id: ledgerHoldingSnapshot.id })

      if (!created) {
        const [existing] = await tx
          .select({ id: ledgerHoldingSnapshot.id })
          .from(ledgerHoldingSnapshot)
          .where(
            and(
              eq(ledgerHoldingSnapshot.accountId, input.accountId),
              eq(ledgerHoldingSnapshot.source, input.source),
              eq(ledgerHoldingSnapshot.observedAt, input.observedAt),
              eq(ledgerHoldingSnapshot.contentHash, hash)
            )
          )
        if (!existing) throw new Error('holding snapshot conflict without an existing row')
        return { snapshotId: existing.id, created: false }
      }

      if (material.lines.length > 0) {
        await tx
          .insert(ledgerHoldingLine)
          .values(material.lines.map(line => ({ snapshotId: created.id, ...line })))
      }
      return { snapshotId: created.id, created: true }
    })
  }

  const recordPrices = async (inputs: LedgerPriceInput[]): Promise<RecordResult> => {
    const result: RecordResult = { inserted: 0, superseded: 0, unchanged: 0 }
    for (const input of inputs) {
      const value = normalizeDecimal(input.value)
      const [previous] = await db
        .select({ version: ledgerPrice.version, value: ledgerPrice.value })
        .from(ledgerPrice)
        .where(
          and(
            eq(ledgerPrice.instrumentId, input.instrumentId),
            eq(ledgerPrice.priceType, input.priceType),
            eq(ledgerPrice.priceAt, input.priceAt),
            eq(ledgerPrice.source, input.source)
          )
        )
        .orderBy(sql`${ledgerPrice.version} desc`)
        .limit(1)
      if (previous && normalizeDecimal(previous.value) === value) {
        result.unchanged += 1
        continue
      }
      await db
        .insert(ledgerPrice)
        .values({
          instrumentId: input.instrumentId,
          priceType: input.priceType,
          priceAt: input.priceAt,
          value,
          currency: input.currency.toUpperCase(),
          source: input.source,
          version: previous ? previous.version + 1 : 1,
          availableAt: input.availableAt,
          rawArtifactSha256: input.rawArtifactSha256 ?? null,
        })
        .onConflictDoNothing()
      if (previous) {
        result.superseded += 1
      } else {
        result.inserted += 1
      }
    }
    return result
  }

  const recordFxRates = async (inputs: LedgerFxRateInput[]): Promise<RecordResult> => {
    const result: RecordResult = { inserted: 0, superseded: 0, unchanged: 0 }
    for (const input of inputs) {
      const rate = normalizeDecimal(input.rate)
      const base = input.baseCurrency.toUpperCase()
      const quote = input.quoteCurrency.toUpperCase()
      const [previous] = await db
        .select({ version: ledgerFxRate.version, rate: ledgerFxRate.rate })
        .from(ledgerFxRate)
        .where(
          and(
            eq(ledgerFxRate.baseCurrency, base),
            eq(ledgerFxRate.quoteCurrency, quote),
            eq(ledgerFxRate.rateDate, input.rateDate),
            eq(ledgerFxRate.source, input.source)
          )
        )
        .orderBy(sql`${ledgerFxRate.version} desc`)
        .limit(1)
      if (previous && normalizeDecimal(previous.rate) === rate) {
        result.unchanged += 1
        continue
      }
      await db
        .insert(ledgerFxRate)
        .values({
          baseCurrency: base,
          quoteCurrency: quote,
          rate,
          rateDate: input.rateDate,
          source: input.source,
          version: previous ? previous.version + 1 : 1,
          availableAt: input.availableAt,
        })
        .onConflictDoNothing()
      if (previous) {
        result.superseded += 1
      } else {
        result.inserted += 1
      }
    }
    return result
  }

  // -------------------------------------------------------------------------
  // Point-in-time reads
  // -------------------------------------------------------------------------

  /**
   * Holdings at world time `asOf` as known at `knownAt`: for each account, the
   * latest COMPLETE snapshot observed at or before `asOf` and recorded and
   * available at or before `knownAt`. Instruments absent from that snapshot
   * are not held.
   */
  const holdingsAsOf = async (point: AsOf & { accountIds?: string[] }) => {
    const accountFilter =
      point.accountIds && point.accountIds.length > 0
        ? sql`and s.account_id in (${sql.join(
            point.accountIds.map(id => sql`${id}`),
            sql`, `
          )})`
        : sql``
    const snapshots = await db.execute<{
      id: number
      account_id: string
      observed_at: Date
      source: string
      includes_cash: boolean
    }>(sql`
      select distinct on (s.account_id) s.id, s.account_id, s.observed_at, s.source, s.includes_cash
      from ledger_holding_snapshot s
      where s.is_complete
        and s.observed_at <= ${ts(point.asOf)}
        and s.recorded_at <= ${ts(point.knownAt)}
        and s.available_at <= ${ts(point.knownAt)}
        ${accountFilter}
      order by s.account_id, s.observed_at desc, s.recorded_at desc, s.id desc
    `)
    const snapshotRows = [...snapshots]
    if (snapshotRows.length === 0) return []
    const lines = await db
      .select()
      .from(ledgerHoldingLine)
      .where(
        inArray(
          ledgerHoldingLine.snapshotId,
          snapshotRows.map(row => row.id)
        )
      )
    return snapshotRows.map(snapshot => ({
      snapshotId: snapshot.id,
      accountId: snapshot.account_id,
      observedAt: new Date(snapshot.observed_at),
      source: snapshot.source,
      includesCash: snapshot.includes_cash,
      lines: lines.filter(line => line.snapshotId === snapshot.id),
    }))
  }

  /** Latest version of every transaction known at `knownAt`, up to world time `asOf`. */
  const transactionsAsOf = async (point: AsOf & { from?: Date; accountIds?: string[] }) => {
    const accountFilter =
      point.accountIds && point.accountIds.length > 0
        ? sql`and latest.account_id in (${sql.join(
            point.accountIds.map(id => sql`${id}`),
            sql`, `
          )})`
        : sql``
    const fromFilter = point.from ? sql`and latest.occurred_at >= ${ts(point.from)}` : sql``
    const rows = await db.execute(sql`
      select latest.* from (
        select distinct on (t.source_key) t.*
        from ledger_transaction t
        where t.recorded_at <= ${ts(point.knownAt)} and t.available_at <= ${ts(point.knownAt)}
        order by t.source_key, t.version desc
      ) latest
      where latest.occurred_at <= ${ts(point.asOf)}
        and not latest.is_void
        ${fromFilter}
        ${accountFilter}
      order by latest.occurred_at, latest.id
    `)
    return [...rows].map(row => ({
      id: row.id as number,
      sourceKey: row.source_key as string,
      version: row.version as number,
      accountId: row.account_id as string,
      instrumentId: (row.instrument_id as string | null) ?? null,
      kind: row.kind as LedgerTransactionKind,
      quantity: (row.quantity as string | null) ?? null,
      unitPrice: (row.unit_price as string | null) ?? null,
      grossAmount: (row.gross_amount as string | null) ?? null,
      fees: (row.fees as string | null) ?? null,
      taxes: (row.taxes as string | null) ?? null,
      currency: row.currency as string,
      counterInstrumentId: (row.counter_instrument_id as string | null) ?? null,
      counterQuantity: (row.counter_quantity as string | null) ?? null,
      occurredAt: new Date(row.occurred_at as string),
      label: (row.label as string | null) ?? null,
      category: (row.category as string | null) ?? null,
      source: row.source as string,
      recordedAt: new Date(row.recorded_at as string),
    }))
  }

  /** Last price at or before `asOf` per instrument, as known at `knownAt`. */
  const pricesAsOf = async (point: AsOf & { instrumentIds: string[] }) => {
    if (point.instrumentIds.length === 0)
      return new Map<string, { value: string; currency: string; priceAt: Date; source: string }>()
    const rows = await db.execute<{
      instrument_id: string
      value: string
      currency: string
      price_at: Date
      source: string
    }>(sql`
      select distinct on (p.instrument_id) p.instrument_id, p.value, p.currency, p.price_at, p.source
      from ledger_price p
      where p.instrument_id in (${sql.join(
        point.instrumentIds.map(id => sql`${id}`),
        sql`, `
      )})
        and p.price_at <= ${ts(point.asOf)}
        and p.recorded_at <= ${ts(point.knownAt)}
        and p.available_at <= ${ts(point.knownAt)}
      order by p.instrument_id, p.price_at desc, p.version desc
    `)
    return new Map(
      [...rows].map(row => [
        row.instrument_id,
        {
          value: normalizeDecimal(String(row.value)),
          currency: row.currency,
          priceAt: new Date(row.price_at),
          source: row.source,
        },
      ])
    )
  }

  /** Rate for `date` (or the latest earlier one) as known at `knownAt`. */
  const fxRateAsOf = async (input: {
    baseCurrency: string
    quoteCurrency: string
    date: string
    knownAt: Date
  }) => {
    const base = input.baseCurrency.toUpperCase()
    const quote = input.quoteCurrency.toUpperCase()
    if (base === quote) return { rate: '1', rateDate: input.date, source: 'identity' }
    const rows = await db.execute<{ rate: string; rate_date: string; source: string }>(sql`
      select r.rate, r.rate_date::text as rate_date, r.source
      from ledger_fx_rate r
      where r.base_currency = ${base}
        and r.quote_currency = ${quote}
        and r.rate_date <= ${input.date}::date
        and r.recorded_at <= ${ts(input.knownAt)}
        and r.available_at <= ${ts(input.knownAt)}
      order by r.rate_date desc, r.version desc
      limit 1
    `)
    const [row] = [...rows]
    return row
      ? { rate: normalizeDecimal(String(row.rate)), rateDate: row.rate_date, source: row.source }
      : null
  }

  const listAccounts = () => db.select().from(ledgerAccount)

  const getInstruments = async (ids: string[]) =>
    ids.length === 0
      ? []
      : db
          .select()
          .from(ledgerInstrument)
          .where(inArray(ledgerInstrument.id, [...new Set(ids)]))

  /** Appends a classification declaration (a correction is a new row). */
  const recordClassification = async (input: {
    instrumentId: string
    assetClass: InstrumentAssetClass
    isBroadIndex?: boolean | null
    peaEligible?: boolean | null
    source: 'owner' | 'provider' | 'seed'
    note?: string | null
    validFrom: string
  }) => {
    const [row] = await db
      .insert(ledgerInstrumentClassification)
      .values({
        instrumentId: input.instrumentId,
        assetClass: input.assetClass,
        isBroadIndex: input.isBroadIndex ?? null,
        peaEligible: input.peaEligible ?? null,
        source: input.source,
        note: input.note ?? null,
        validFrom: input.validFrom,
      })
      .returning({ id: ledgerInstrumentClassification.id })
    return row?.id ?? null
  }

  /**
   * The declaration in force per instrument: valid at `asOf`, recorded by
   * `knownAt`; an owner declaration wins over provider and seed ones.
   */
  const classificationsAsOf = async (point: AsOf & { instrumentIds: string[] }) => {
    if (point.instrumentIds.length === 0) return new Map<string, ClassificationRow>()
    const rows = await db.execute<{
      instrument_id: string
      asset_class: InstrumentAssetClass
      is_broad_index: boolean | null
      pea_eligible: boolean | null
      source: 'owner' | 'provider' | 'seed'
    }>(sql`
      select distinct on (c.instrument_id)
        c.instrument_id, c.asset_class, c.is_broad_index, c.pea_eligible, c.source
      from ledger_instrument_classification c
      where c.instrument_id in (${sql.join(
        [...new Set(point.instrumentIds)].map(id => sql`${id}`),
        sql`, `
      )})
        and c.valid_from <= ${point.asOf.toISOString().slice(0, 10)}::date
        and c.recorded_at <= ${ts(point.knownAt)}
      order by c.instrument_id,
        case c.source when 'owner' then 0 when 'provider' then 1 else 2 end,
        c.valid_from desc, c.recorded_at desc, c.id desc
    `)
    return new Map(
      [...rows].map(row => [
        row.instrument_id,
        {
          assetClass: row.asset_class,
          isBroadIndex: row.is_broad_index,
          peaEligible: row.pea_eligible,
          source: row.source,
        } satisfies ClassificationRow,
      ])
    )
  }

  /** Identifiers that point at more than one instrument: duplicates to merge or review. */
  const listIdentityConflicts = async () => {
    const rows = await db.execute<{ scheme: string; value: string; instrument_ids: string[] }>(sql`
      select scheme, value, array_agg(distinct instrument_id order by instrument_id) as instrument_ids
      from ledger_instrument_alias
      where valid_to is null
      group by scheme, value
      having count(distinct instrument_id) > 1
      order by scheme, value
    `)
    return [...rows].map(row => ({
      scheme: row.scheme,
      value: row.value,
      instrumentIds: row.instrument_ids,
    }))
  }

  return {
    startIngestRun,
    finishIngestRun,
    recordRawArtifact,
    upsertAccount,
    declareAccount,
    ensureInstrument,
    recordTransactions,
    recordHoldingSnapshot,
    recordPrices,
    recordFxRates,
    holdingsAsOf,
    transactionsAsOf,
    pricesAsOf,
    fxRateAsOf,
    listAccounts,
    getInstruments,
    recordClassification,
    classificationsAsOf,
    listIdentityConflicts,
  }
}

export type LedgerRepository = ReturnType<typeof createLedgerRepository>
