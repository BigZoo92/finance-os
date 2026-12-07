/**
 * Manual assets mirrored to the point-in-time ledger, against a real
 * PostgreSQL (TEST_DATABASE_URL) in a database created for this run.
 * Skipped without TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createDbClient } from '@finance-os/db'
import { createDecisionRepository, type DecisionRepository } from '@finance-os/db/decision'
import { createLedgerRepository, type LedgerRepository } from '@finance-os/db/ledger'
import { runMigrations } from '@finance-os/db/migrate'
import { runCoreDecision } from '@finance-os/finance-engine/decision'
import { seedIntelligence } from '../../../../../../packages/db/src/seeds/intelligence-seeds'
import { createDashboardReadRepository } from '../repositories/dashboard-read-repository'
import { createDashboardManualAssetUseCases } from './dashboard-manual-assets'
import { buildDecisionInput } from './intelligence/build-decision-input'

const baseUrl = process.env.TEST_DATABASE_URL
const run = `m${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_manual_${run}`
const DAY = 86_400_000
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
/** A watermark just after the rows recorded so far (recorded_at is the database clock). */
const settled = async () => {
  await pause(20)
  return new Date()
}

describe.skipIf(!baseUrl)('manual assets mirrored to the ledger against PostgreSQL', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  let ledger: LedgerRepository
  let decision: DecisionRepository
  let useCases: ReturnType<typeof createDashboardManualAssetUseCases>
  const twoDaysAgo = new Date(Date.now() - 2 * DAY)

  const balanceOf = async (accountId: string, point: { asOf: Date; knownAt: Date }) => {
    const [snapshot] = await ledger.holdingsAsOf({ ...point, accountIds: [accountId] })
    return snapshot ? snapshot.lines.map(line => [line.instrumentId, Number(line.quantity)]) : null
  }

  const decisionAt = async (asOf: Date) => {
    const knownAt = await settled()
    return buildDecisionInput(
      {
        ledger,
        decision,
        listGoals: async () => [],
        evaluateRegulatoryStatus: async () => ({ venues: [], tokens: [] }),
      },
      { asOf, knownAt, decidedAt: knownAt }
    )
  }

  const lddsBody = {
    assetType: 'cash' as const,
    name: 'LDDS Banque',
    currency: 'EUR',
    valuation: 9000,
    valuationAsOf: twoDaysAgo.toISOString(),
    note: null,
    category: 'Épargne réglementée',
    enabled: true,
  }

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
    ledger = createLedgerRepository(client.db)
    decision = createDecisionRepository(client.db)
    await seedIntelligence(client.db)
    await decision.recordHouseholdProfile({
      effectiveFrom: '2020-01-01',
      essentialMonthlySpend: '2000',
      monthlyNetIncome: '3500',
      incomeStability: 'stable',
      // A 24 000 € buffer keeps 15 000 € on the current account: 13 000 € idle to park.
      bufferMonthsOverride: '12',
      declaredBy: 'owner',
    })
    // A synced current account with idle cash, observed three days ago.
    await ledger.upsertAccount({
      id: 'current',
      wrapper: 'CURRENT',
      displayName: 'Compte courant',
      currency: 'EUR',
      source: 'powens',
    })
    await ledger.ensureInstrument({
      kind: 'cash',
      name: 'EUR cash',
      currency: 'EUR',
      source: 'powens',
    })
    const observedAt = new Date(Date.now() - 3 * DAY)
    await ledger.recordHoldingSnapshot({
      accountId: 'current',
      observedAt,
      availableAt: observedAt,
      source: 'powens',
      isComplete: true,
      includesCash: true,
      lines: [{ instrumentId: 'cash:EUR', quantity: '40000' }],
    })
    useCases = createDashboardManualAssetUseCases({
      repository: createDashboardReadRepository({ db: client.db }),
      ledger: { ledger, now: () => new Date() },
    })
  })

  afterAll(async () => {
    await client?.close()
    if (admin) {
      await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
      await admin.close()
    }
  })

  it('shares an LDDS with the advisor, retires it on disable and keeps its history', async () => {
    const created = await useCases.createManualAsset({ ...lddsBody, ledgerWrapper: 'LDDS' })
    expect(created.ledger).toBe('synced')
    expect(created.ledgerWrapper).toBe('LDDS')
    expect(created.category).toBe('Épargne réglementée')
    const accountId = `manual:${created.assetId}`

    const afterCreate = await settled()
    expect(await balanceOf(accountId, { asOf: afterCreate, knownAt: afterCreate })).toEqual([
      ['cash:EUR', 9000],
    ])
    const account = (await ledger.listAccounts()).find(row => row.id === accountId)
    expect(account).toMatchObject({
      wrapper: 'LDDS',
      source: 'manual',
      ownerDeclared: true,
      closedAt: null,
      displayName: 'LDDS Banque',
    })

    // The decision reads it as a regulated savings balance under its cap.
    const input = await decisionAt(afterCreate)
    expect(input.accounts.find(item => item.id === accountId)?.wrapper).toBe('LDDS')
    expect(input.holdings.find(item => item.accountId === accountId)).toMatchObject({
      assetClass: 'cash',
      valueEur: 9000,
    })
    expect(input.rules.lddsCap?.value).toBe(12_000)
    const park = runCoreDecision(input).recommendations.find(
      recommendation => recommendation.action === 'PARK' && recommendation.wrapper === 'LDDS'
    )
    expect(park?.accountId).toBe(accountId)
    expect(park?.amountEur).toBe(3000)

    // Disabling: gone from that instant, still there before it.
    const disabled = await useCases.updateManualAsset(created.assetId, {
      ...lddsBody,
      enabled: false,
      ledgerWrapper: 'LDDS',
    })
    expect(disabled?.ledger).toBe('not_shared')
    const afterDisable = await settled()
    expect(await balanceOf(accountId, { asOf: afterDisable, knownAt: afterDisable })).toEqual([])
    expect(await balanceOf(accountId, { asOf: afterCreate, knownAt: afterDisable })).toEqual([
      ['cash:EUR', 9000],
    ])
    // What was known before the disable is unchanged (append-only).
    expect(await balanceOf(accountId, { asOf: afterDisable, knownAt: afterCreate })).toEqual([
      ['cash:EUR', 9000],
    ])
    // A closed account is no parking target today, but replays still see it.
    const today = await decisionAt(afterDisable)
    expect(today.accounts.some(item => item.id === accountId)).toBe(false)
    const yesterday = await decisionAt(new Date(Date.now() - DAY))
    expect(yesterday.holdings.find(item => item.accountId === accountId)?.valueEur).toBe(9000)

    // Re-enabling without the field keeps the stored wrapper and shares again.
    expect('ledgerWrapper' in lddsBody).toBe(false)
    const reenabled = await useCases.updateManualAsset(created.assetId, lddsBody)
    expect(reenabled?.ledgerWrapper).toBe('LDDS')
    expect(reenabled?.ledger).toBe('synced')
    const afterReenable = await settled()
    expect(await balanceOf(accountId, { asOf: afterReenable, knownAt: afterReenable })).toEqual([
      ['cash:EUR', 9000],
    ])
    expect((await ledger.listAccounts()).find(row => row.id === accountId)?.closedAt).toBeNull()

    // Deleting retires the balance and keeps the ledger history.
    const deleted = await useCases.deleteManualAsset(created.assetId)
    expect(deleted).toEqual({ ok: true, assetId: created.assetId, ledger: 'not_shared' })
    const afterDelete = await settled()
    expect(await balanceOf(accountId, { asOf: afterDelete, knownAt: afterDelete })).toEqual([])
    expect(await balanceOf(accountId, { asOf: afterCreate, knownAt: afterDelete })).toEqual([
      ['cash:EUR', 9000],
    ])
  })

  it('leaves the ledger untouched for an asset not shared with the advisor', async () => {
    const created = await useCases.createManualAsset({ ...lddsBody, ledgerWrapper: null })
    expect(created.ledger).toBe('not_shared')
    expect(created.ledgerWrapper).toBeNull()
    const accountId = `manual:${created.assetId}`
    expect((await ledger.listAccounts()).some(row => row.id === accountId)).toBe(false)
    expect(await useCases.deleteManualAsset(created.assetId)).toEqual({
      ok: true,
      assetId: created.assetId,
      ledger: 'not_shared',
    })
  })

  it('shares an investment wrapper as one opaque, unclassified line', async () => {
    const created = await useCases.createManualAsset({
      ...lddsBody,
      assetType: 'investment',
      name: 'Assurance-vie Linxea',
      valuation: 25000,
      ledgerWrapper: 'ASSURANCE_VIE',
    })
    expect(created.ledger).toBe('synced')
    const input = await decisionAt(await settled())
    const holding = input.holdings.find(item => item.accountId === `manual:${created.assetId}`)
    expect(holding).toMatchObject({
      name: 'Assurance-vie Linxea',
      assetClass: 'unclassified',
      valueEur: 25000,
      quantity: 1,
    })
  })
})
