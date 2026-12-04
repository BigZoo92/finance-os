/**
 * Powens account -> `asset` mirror against a real PostgreSQL. Runs only when
 * TEST_DATABASE_URL points at a disposable, migrated database; skipped
 * otherwise. Seeded rows use a unique connection id and are deleted at the end.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient, schema } from '@finance-os/db'
import { and, eq } from 'drizzle-orm'
import { resolveAssetTypeFromPowensAccountType } from './powens-account-type'
import { upsertPowensAccountAssets } from './powens-asset-upsert'

const databaseUrl = process.env.TEST_DATABASE_URL
const run = `asset${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`

describe.skipIf(!databaseUrl)('Powens asset upsert against PostgreSQL', () => {
  let client: ReturnType<typeof createDbClient>
  const connectionId = `${run}-conn`

  beforeAll(() => {
    if (!databaseUrl) return
    client = createDbClient(databaseUrl)
  })

  afterAll(async () => {
    if (!client) return
    await client.db
      .delete(schema.asset)
      .where(
        and(
          eq(schema.asset.provider, 'powens'),
          eq(schema.asset.providerConnectionId, connectionId)
        )
      )
    await client.close()
  })

  const assetTypes = async () => {
    const rows = await client.db
      .select({ accountId: schema.asset.powensAccountId, assetType: schema.asset.assetType })
      .from(schema.asset)
      .where(
        and(
          eq(schema.asset.provider, 'powens'),
          eq(schema.asset.providerConnectionId, connectionId)
        )
      )
    return Object.fromEntries(rows.map(row => [row.accountId, row.assetType]))
  }

  it('corrects a life insurance persisted as cash on the next sync', async () => {
    const lifeInsuranceId = `${run}-gmo`
    const checkingId = `${run}-checking`
    // A row written by the former mapping: `lifeinsurance` was stored as cash.
    await client.db.insert(schema.asset).values({
      assetType: 'cash',
      origin: 'provider',
      source: 'banking',
      provider: 'powens',
      providerConnectionId: connectionId,
      providerExternalAssetId: lifeInsuranceId,
      powensConnectionId: connectionId,
      powensAccountId: lifeInsuranceId,
      name: 'GMO',
      currency: 'EUR',
      valuation: '1000.00',
    })
    expect(await assetTypes()).toEqual({ [lifeInsuranceId]: 'cash' })

    const now = new Date('2026-12-04T08:00:00.000Z')
    await upsertPowensAccountAssets(client.db, {
      connectionId,
      now,
      accounts: [
        {
          assetType: resolveAssetTypeFromPowensAccountType('lifeinsurance'),
          powensAccountId: lifeInsuranceId,
          name: 'GMO',
          currency: 'EUR',
          balance: '1200.00',
          enabled: true,
          raw: { id: lifeInsuranceId },
        },
        {
          assetType: resolveAssetTypeFromPowensAccountType('checking'),
          powensAccountId: checkingId,
          name: 'Compte courant',
          currency: 'EUR',
          balance: '300.00',
          enabled: true,
          raw: { id: checkingId },
        },
      ],
    })

    expect(await assetTypes()).toEqual({
      [lifeInsuranceId]: 'investment',
      [checkingId]: 'cash',
    })
    const [corrected] = await client.db
      .select({ valuation: schema.asset.valuation })
      .from(schema.asset)
      .where(eq(schema.asset.providerExternalAssetId, lifeInsuranceId))
    expect(corrected?.valuation).toBe('1200.00')
  })
})
