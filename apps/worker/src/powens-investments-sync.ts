import { type createDbClient, schema } from '@finance-os/db'
import {
  type PowensAccountWrapper,
  resolvePowensWrapper,
} from '@finance-os/finance-engine/accounts'
import type { PowensAccountInvestmentsResult } from '@finance-os/powens'
import { and, eq, isNull, notInArray, sql } from 'drizzle-orm'
import { metadataString, toDecimal } from './ledger/batch'
import type { PowensLedgerAccountRow } from './ledger/powens'
import {
  isPowensInvestmentWrapper,
  normalizePowensInvestments,
  type PowensInvestmentLine,
  type PowensInvestmentsFetch,
} from './ledger/powens-investments'

type WorkerDb = ReturnType<typeof createDbClient>['db']

type InvestmentAccount = Pick<
  PowensLedgerAccountRow,
  'powensAccountId' | 'name' | 'currency' | 'type' | 'enabled' | 'balance' | 'metadata'
>

export const powensAccountWrapper = (account: InvestmentAccount): PowensAccountWrapper =>
  resolvePowensWrapper({
    type: account.type,
    name: account.name,
    originalName: metadataString(account.metadata, 'originalName'),
  })

/**
 * Reads the investment lines of every enabled investment account (PEA,
 * PEA-PME, CTO, life insurance, PER), stamped with the read time. A failed
 * read is kept as a failure (the ledger then records the account as opaque),
 * never thrown: the connection sync goes on.
 */
export const fetchPowensAccountInvestments = async ({
  accounts,
  listAccountInvestments,
  beforeCall,
  onFailure,
}: {
  accounts: readonly InvestmentAccount[]
  listAccountInvestments: (accountId: string) => Promise<PowensAccountInvestmentsResult>
  beforeCall?: () => Promise<void>
  onFailure?: (failure: { reason: string; statusCode: number | null }) => void
}) => {
  const results = new Map<string, PowensInvestmentsFetch>()
  for (const account of accounts) {
    if (!account.enabled || !isPowensInvestmentWrapper(powensAccountWrapper(account))) continue
    await beforeCall?.()
    let result: PowensAccountInvestmentsResult
    try {
      result = await listAccountInvestments(account.powensAccountId)
    } catch {
      result = { ok: false, reason: 'network_error', statusCode: null }
    }
    const fetchedAt = new Date()
    if (result.ok) {
      results.set(account.powensAccountId, {
        ok: true,
        fetchedAt,
        investments: result.investments,
      })
    } else {
      results.set(account.powensAccountId, { ok: false, fetchedAt, reason: result.reason })
      onFailure?.({ reason: result.reason, statusCode: result.statusCode })
    }
  }
  return results
}

/** Asset class vocabulary of the investments view for a ledger instrument kind. */
const viewAssetClass = (kind: PowensInvestmentLine['kind']) =>
  kind === 'etf' ? 'etf' : kind === 'fund' || kind === 'euro_fund' ? 'fund' : 'unknown'

/**
 * `investment_position` rows mirroring the lines of one account, bridged to
 * the account's `asset` row: valuation keeps counting the asset once, and the
 * investments view lists the lines in its place. A failed or empty read
 * mirrors nothing (the account stays one opaque row).
 */
export const buildPowensInvestmentPositionRows = ({
  connectionId,
  account,
  assetId,
  fetched,
  now,
}: {
  connectionId: string
  account: InvestmentAccount
  assetId: number | null
  fetched: PowensInvestmentsFetch
  now: Date
}): Array<typeof schema.investmentPosition.$inferInsert> => {
  if (!fetched.ok) return []
  const currency = account.currency.toUpperCase()
  const normalized = normalizePowensInvestments({
    powensAccountId: account.powensAccountId,
    wrapper: powensAccountWrapper(account),
    currency,
    balance: toDecimal(account.balance),
    investments: fetched.investments,
  })
  if (!normalized.describesBalance) return []

  const base = {
    assetId,
    powensAccountId: account.powensAccountId,
    powensConnectionId: connectionId,
    source: 'banking',
    provider: 'powens',
    providerConnectionId: connectionId,
    currency,
    costBasis: null,
    costBasisSource: 'unknown' as const,
    closedAt: null,
    lastSyncedAt: fetched.fetchedAt,
    raw: null,
    updatedAt: now,
  }
  const rows: Array<typeof schema.investmentPosition.$inferInsert> = normalized.lines.map(line => ({
    ...base,
    positionKey: `powens:${connectionId}:${account.powensAccountId}:${line.key}`,
    providerPositionId: line.providerLineId,
    name: line.name,
    quantity: line.quantity,
    currentValue: line.marketValue,
    lastKnownValue: line.marketValue,
    valuedAt: line.valueDate ? new Date(`${line.valueDate}T00:00:00.000Z`) : fetched.fetchedAt,
    metadata: {
      isin: line.isin,
      instrumentKind: line.kind,
      assetClass: viewAssetClass(line.kind),
    },
  }))
  if (normalized.residualCash !== null) {
    rows.push({
      ...base,
      positionKey: `powens:${connectionId}:${account.powensAccountId}:cash`,
      providerPositionId: null,
      name: 'Liquidités',
      quantity: normalized.residualCash,
      currentValue: normalized.residualCash,
      lastKnownValue: normalized.residualCash,
      valuedAt: fetched.fetchedAt,
      metadata: { isin: null, instrumentKind: 'cash', assetClass: 'cash' },
    })
  }
  return rows
}

/**
 * Replaces the mirrored lines of each read account: current lines are
 * upserted, lines no longer reported (or every line, after a failed read) are
 * closed. Accounts without a read keep their rows untouched.
 */
export const mirrorPowensInvestmentPositions = async (
  db: WorkerDb,
  {
    connectionId,
    accounts,
    investments,
    now,
  }: {
    connectionId: string
    accounts: readonly InvestmentAccount[]
    investments: ReadonlyMap<string, PowensInvestmentsFetch>
    now: Date
  }
) => {
  let mirrored = 0
  for (const account of accounts) {
    const fetched = investments.get(account.powensAccountId)
    if (!fetched) continue
    const [asset] = await db
      .select({ id: schema.asset.id })
      .from(schema.asset)
      .where(
        and(
          eq(schema.asset.provider, 'powens'),
          eq(schema.asset.providerConnectionId, connectionId),
          eq(schema.asset.providerExternalAssetId, account.powensAccountId)
        )
      )
      .limit(1)
    const rows = buildPowensInvestmentPositionRows({
      connectionId,
      account,
      assetId: asset?.id ?? null,
      fetched,
      now,
    })
    if (rows.length > 0) {
      await db
        .insert(schema.investmentPosition)
        .values(rows)
        .onConflictDoUpdate({
          target: schema.investmentPosition.positionKey,
          set: {
            assetId: sql`excluded.asset_id`,
            providerPositionId: sql`excluded.provider_position_id`,
            name: sql`excluded.name`,
            currency: sql`excluded.currency`,
            quantity: sql`excluded.quantity`,
            currentValue: sql`excluded.current_value`,
            lastKnownValue: sql`coalesce(excluded.last_known_value, ${schema.investmentPosition.lastKnownValue})`,
            closedAt: null,
            valuedAt: sql`excluded.valued_at`,
            lastSyncedAt: sql`excluded.last_synced_at`,
            metadata: sql`excluded.metadata`,
            updatedAt: now,
          },
        })
      mirrored += rows.length
    }
    const keys = rows.map(row => row.positionKey)
    await db
      .update(schema.investmentPosition)
      .set({ closedAt: now, updatedAt: now })
      .where(
        and(
          eq(schema.investmentPosition.provider, 'powens'),
          eq(schema.investmentPosition.providerConnectionId, connectionId),
          eq(schema.investmentPosition.powensAccountId, account.powensAccountId),
          isNull(schema.investmentPosition.closedAt),
          ...(keys.length > 0 ? [notInArray(schema.investmentPosition.positionKey, keys)] : [])
        )
      )
  }
  return mirrored
}
