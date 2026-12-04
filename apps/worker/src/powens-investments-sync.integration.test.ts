/**
 * Powens investment lines -> `investment_position` mirror against a real
 * PostgreSQL. Runs only when TEST_DATABASE_URL points at a disposable,
 * migrated database; skipped otherwise. Seeded rows use a unique connection id
 * and are deleted at the end.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient, schema } from '@finance-os/db'
import { and, asc, eq } from 'drizzle-orm'
import { upsertPowensAccountAssets } from './powens-asset-upsert'
import { mirrorPowensInvestmentPositions } from './powens-investments-sync'

const databaseUrl = process.env.TEST_DATABASE_URL
const run = `inv${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`

describe.skipIf(!databaseUrl)('Powens investment positions mirror against PostgreSQL', () => {
  let client: ReturnType<typeof createDbClient>
  const connectionId = `${run}-conn`
  const peaId = `${run}-pea`
  const pea = {
    powensAccountId: peaId,
    name: 'PEA',
    currency: 'EUR',
    type: 'pea',
    enabled: true,
    balance: '5230.50',
    metadata: null,
  }

  beforeAll(() => {
    if (!databaseUrl) return
    client = createDbClient(databaseUrl)
  })

  afterAll(async () => {
    if (!client) return
    await client.db
      .delete(schema.investmentPosition)
      .where(eq(schema.investmentPosition.providerConnectionId, connectionId))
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

  const positions = () =>
    client.db
      .select({
        key: schema.investmentPosition.positionKey,
        assetId: schema.investmentPosition.assetId,
        value: schema.investmentPosition.currentValue,
        closed: schema.investmentPosition.closedAt,
        metadata: schema.investmentPosition.metadata,
      })
      .from(schema.investmentPosition)
      .where(eq(schema.investmentPosition.providerConnectionId, connectionId))
      .orderBy(asc(schema.investmentPosition.positionKey))

  it('bridges the lines to the account asset and closes them after a failed read', async () => {
    const now = new Date()
    await upsertPowensAccountAssets(client.db, {
      connectionId,
      accounts: [{ ...pea, assetType: 'investment', raw: null }],
      now,
    })
    const [asset] = await client.db
      .select({ id: schema.asset.id })
      .from(schema.asset)
      .where(eq(schema.asset.providerExternalAssetId, peaId))

    const read = {
      ok: true as const,
      fetchedAt: now,
      investments: [
        {
          id: 301,
          label: 'AMUNDI MSCI WORLD',
          code: 'LU1681043599',
          code_type: 'ISIN',
          quantity: 9,
          unitvalue: 552.3,
          valuation: 4970.7,
        },
      ],
    }
    const mirror = (
      fetched: Parameters<typeof mirrorPowensInvestmentPositions>[1]['investments']
    ) =>
      mirrorPowensInvestmentPositions(client.db, {
        connectionId,
        accounts: [pea],
        investments: fetched,
        now: new Date(),
      })

    expect(await mirror(new Map([[peaId, read]]))).toBe(2)
    // Idempotent on a re-delivery.
    expect(await mirror(new Map([[peaId, read]]))).toBe(2)
    expect(await positions()).toEqual([
      {
        key: `powens:${connectionId}:${peaId}:LU1681043599`,
        assetId: asset?.id ?? null,
        value: '4970.70',
        closed: null,
        metadata: { isin: 'LU1681043599', instrumentKind: 'etf', assetClass: 'etf' },
      },
      {
        key: `powens:${connectionId}:${peaId}:cash`,
        assetId: asset?.id ?? null,
        value: '259.80',
        closed: null,
        metadata: { isin: null, instrumentKind: 'cash', assetClass: 'cash' },
      },
    ])

    expect(
      await mirror(new Map([[peaId, { ok: false, fetchedAt: now, reason: 'http_error' }]]))
    ).toBe(0)
    expect((await positions()).every(position => position.closed !== null)).toBe(true)

    // A later successful read reopens the lines.
    await mirror(new Map([[peaId, read]]))
    expect((await positions()).every(position => position.closed === null)).toBe(true)
  })
})
