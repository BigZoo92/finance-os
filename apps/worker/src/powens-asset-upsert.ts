import { type createDbClient, schema } from '@finance-os/db'
import { sql } from 'drizzle-orm'

type WorkerDb = ReturnType<typeof createDbClient>['db']

/** One Powens account as mirrored to the `asset` table. */
export type PowensAccountAssetRow = {
  assetType: 'cash' | 'investment'
  powensAccountId: string
  name: string
  currency: string
  balance: string | null
  enabled: boolean
  raw: unknown
}

/**
 * Mirrors Powens accounts to `asset` rows, keyed by provider, connection and
 * account. `asset_type` is rewritten on every sync so a row classified with
 * an older mapping (a life insurance stored as cash) is corrected in place.
 */
export const upsertPowensAccountAssets = async (
  db: WorkerDb,
  {
    connectionId,
    accounts,
    now,
  }: { connectionId: string; accounts: PowensAccountAssetRow[]; now: Date }
) => {
  if (accounts.length === 0) return

  await db
    .insert(schema.asset)
    .values(
      accounts.map(account => ({
        assetType: account.assetType,
        origin: 'provider' as const,
        source: 'banking',
        provider: 'powens',
        providerConnectionId: connectionId,
        providerExternalAssetId: account.powensAccountId,
        powensConnectionId: connectionId,
        powensAccountId: account.powensAccountId,
        name: account.name,
        currency: account.currency,
        valuation: account.balance,
        valuationAsOf: now,
        enabled: account.enabled,
        raw: account.raw,
        updatedAt: now,
      }))
    )
    .onConflictDoUpdate({
      target: [
        schema.asset.provider,
        schema.asset.providerConnectionId,
        schema.asset.providerExternalAssetId,
      ],
      set: {
        assetType: sql`excluded.asset_type`,
        source: sql`excluded.source`,
        powensConnectionId: sql`excluded.powens_connection_id`,
        powensAccountId: sql`excluded.powens_account_id`,
        name: sql`excluded.name`,
        currency: sql`excluded.currency`,
        valuation: sql`excluded.valuation`,
        valuationAsOf: sql`excluded.valuation_as_of`,
        enabled: sql`excluded.enabled`,
        raw: sql`excluded.raw`,
        updatedAt: now,
      },
    })
}
