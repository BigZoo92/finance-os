/**
 * The paper execution chain over PostgreSQL, with the broker's deterministic
 * fake gateway standing in for IBKR (nothing leaves the process): the
 * PostgreSQL journal and nonce store behind the real executor, the signed
 * authorization stored through the boundary use case, restart safety and
 * single use of an authorization per order. Runs in a database created for
 * this run when TEST_DATABASE_URL is set; skipped otherwise. Test keys are
 * generated per run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import {
  createExecutionIntent,
  signPaperAuthorization,
  type AuthorizationKey,
  type ExecutionIntent,
  type PaperTradingAuthorization,
} from '@finance-os/broker'
import {
  createFakeIbkrGateway,
  FAKE_GATEWAY_BASE_URL,
  FAKE_PAPER_ACCOUNT,
} from '@finance-os/broker/fake-gateway'
import { createDbClient } from '@finance-os/db'
import { createPaperExecutionRepository } from '@finance-os/db/execution'
import { runMigrations } from '@finance-os/db/migrate'
import { createExecutionRepository } from '@finance-os/db/research'
import { createPaperBoundaryUseCases } from './paper-boundary'
import { createPostgresExecutionJournal } from './postgres-journal'

const baseUrl = process.env.TEST_DATABASE_URL
const run = `x${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const databaseName = `finance_os_paper_chain_${run}`
const NOW = new Date('2026-10-21T09:00:00.000Z')
const hours = (count: number) => new Date(NOW.getTime() + count * 3_600_000).toISOString()

const intentFor = (id: string, overrides: { limitPrice?: number } = {}): ExecutionIntent => {
  const result = createExecutionIntent({
    id,
    environment: 'paper',
    venueId: 'ibkr',
    accountId: FAKE_PAPER_ACCOUNT,
    instrument: { conid: '756733', isin: 'IE00B4L5Y983', symbol: 'IWDA', currency: 'EUR' },
    side: 'BUY',
    size: { kind: 'quantity', quantity: 2 },
    limitPrice: overrides.limitPrice ?? 100.5,
    collar: { referencePrice: 100, referenceAsOf: hours(-1), maxDeviationPct: 0.01 },
    notionalEur: 2 * (overrides.limitPrice ?? 100.5),
    timeInForce: 'DAY',
    source: { decisionEpisodeId: 'episode-1', selectedActionId: 'action-1' },
    createdAt: NOW.toISOString(),
  })
  if (!result.ok) throw new Error(result.problems.join(', '))
  return result.intent
}

describe.skipIf(!baseUrl)('paper execution chain over PostgreSQL (fake gateway)', () => {
  let admin: ReturnType<typeof createDbClient>
  let client: ReturnType<typeof createDbClient>
  let keys: { publicKey: AuthorizationKey; privateKey: AuthorizationKey }
  let publicBase64 = ''
  let now = NOW
  const gateway = createFakeIbkrGateway({ now: () => now })

  const boundary = () => {
    const execution = createExecutionRepository(client.db)
    return createPaperBoundaryUseCases({
      env: {
        BROKER_ENVIRONMENT: 'paper',
        IBKR_PAPER_GATEWAY_URL: FAKE_GATEWAY_BASE_URL,
        IBKR_PAPER_GATEWAY_ALLOWED_HOSTS: 'paper-gateway.test',
        IBKR_PAPER_ACCOUNT_ID: FAKE_PAPER_ACCOUNT,
        IBKR_PAPER_TIMEOUT_MS: '1000',
        PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY: publicBase64,
      },
      paper: createPaperExecutionRepository(client.db),
      killSwitch: {
        state: async () => (await execution.killSwitchState())?.state ?? null,
        trip: reason => execution.recordKillSwitch({ state: 'TRIPPED', reason, actor: 'system' }),
      },
      now: () => now,
    })
  }
  const executor = async () => {
    const built = await boundary().createPaperExecutor({
      fetch: gateway.fetch,
      venueAuthorization: async () => 'authorized',
    })
    if (!built.ok) throw new Error(`paper executor not built: ${built.problems.join(', ')}`)
    return built.executor
  }
  const placements = () =>
    gateway.requests.filter(request => request.route === 'place_order').length

  beforeAll(async () => {
    if (!baseUrl) return
    admin = createDbClient(baseUrl)
    await admin.sql.unsafe(`create database "${databaseName}"`)
    const url = new URL(baseUrl)
    url.pathname = `/${databaseName}`
    await runMigrations({ databaseUrl: url.toString() })
    client = createDbClient(url.toString())
    keys = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
      'sign',
      'verify',
    ])) as unknown as typeof keys
    publicBase64 = Buffer.from(
      new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))
    ).toString('base64')
    await createExecutionRepository(client.db).recordKillSwitch({
      state: 'ARMED',
      reason: 'integration test',
      actor: 'owner',
    })
  })

  afterAll(async () => {
    await client?.close()
    if (admin) {
      await admin.sql.unsafe(`drop database if exists "${databaseName}" with (force)`)
      await admin.close()
    }
  })

  it('refuses execution without a stored authorization, then follows the full chain once one is stored', async () => {
    const paper = await executor()
    const intent = intentFor('intent-1')
    expect(await paper.propose(intent)).toMatchObject({ ok: true, state: 'AWAITING_APPROVAL' })
    // Approval is bound to the canonical hash.
    expect(
      await paper.approve({ intentId: intent.id, challengeHash: 'f'.repeat(64) })
    ).toMatchObject({ ok: false, code: 'HASH_MISMATCH' })
    expect(
      await paper.approve({ intentId: intent.id, challengeHash: intent.canonicalHash })
    ).toMatchObject({ ok: true, state: 'APPROVED' })
    // Approved, armed, configured — but no signed authorization stored: nothing is sent.
    expect(await paper.execute(intent.id)).toMatchObject({
      state: 'RISK_REJECTED',
      reason: 'authorization_missing',
    })
    expect(placements()).toBe(0)

    const authorization: PaperTradingAuthorization = {
      version: 1,
      scope: 'paper',
      accountId: FAKE_PAPER_ACCOUNT,
      maxOrderEur: 500,
      maxDailyEur: 1_000,
      instruments: [{ conid: '756733', isin: 'IE00B4L5Y983' }],
      validFrom: hours(-24),
      validTo: hours(24 * 30),
      nonce: `nonce-${run}-padded-to-length`,
      issuedAt: hours(-24),
    }
    expect(
      await boundary().storeAuthorization(
        await signPaperAuthorization(authorization, keys.privateKey)
      )
    ).toMatchObject({ ok: true, status: 'stored' })

    const second = intentFor('intent-2', { limitPrice: 100.6 })
    await paper.propose(second)
    await paper.approve({ intentId: second.id, challengeHash: second.canonicalHash })
    expect(await paper.execute(second.id)).toMatchObject({ ok: true, state: 'SUBMITTED' })
    expect(placements()).toBe(1)
    // A repeated execute is a no-op, never a second order.
    expect(await paper.execute(second.id)).toMatchObject({ state: 'SUBMITTED', duplicate: true })
    expect(placements()).toBe(1)

    const record = await paper.get(second.id)
    gateway.fill(Number(record?.brokerOrderId), 2, 100.5)
    expect(await paper.refresh(second.id)).toMatchObject({ state: 'FILLED', anomaly: null })
    // A duplicated execution report changes nothing.
    expect(await paper.refresh(second.id)).toMatchObject({ applied: false, state: 'FILLED' })

    const stored = await paper.get(second.id)
    expect(stored?.events.map(event => event.to)).toEqual([
      'PROPOSED',
      'AWAITING_APPROVAL',
      'APPROVED',
      'SUBMITTING',
      'SUBMITTED',
      'FILLED',
    ])
    expect(stored?.fills).toHaveLength(1)
    expect(stored?.intent).toEqual(second)
    // The authorization was consumed once, for this order's hash only.
    const uses = await client.sql<{ intent_hash: string }[]>`
      select intent_hash from exec_paper_authorization_use where nonce = ${authorization.nonce}
    `
    expect(uses.map(row => row.intent_hash)).toEqual([second.canonicalHash])
  })

  it('resumes from the database after a restart: an interrupted submission becomes UNKNOWN, never a re-send', async () => {
    const paper = await executor()
    const intent = intentFor('intent-3', { limitPrice: 100.7 })
    await paper.propose(intent)
    await paper.approve({ intentId: intent.id, challengeHash: intent.canonicalHash })
    // The process dies after SUBMITTING was journaled, before the order left.
    const journal = createPostgresExecutionJournal(
      createPaperExecutionRepository(client.db),
      'paper'
    )
    expect(
      await journal.transition({
        intentId: intent.id,
        from: 'APPROVED',
        to: 'SUBMITTING',
        at: now.toISOString(),
        detail: { simulated: 'crash' },
      })
    ).toBe(true)
    const before = placements()

    const restarted = await executor()
    expect(await restarted.execute(intent.id)).toMatchObject({
      state: 'SUBMITTING',
      duplicate: true,
    })
    expect(await restarted.recover()).toEqual([intent.id])
    expect((await restarted.get(intent.id))?.state).toBe('UNKNOWN')
    expect(placements()).toBe(before)

    // Absent from a complete broker snapshot after the grace period: closed, still never re-sent.
    now = new Date(now.getTime() + 16 * 60_000)
    await restarted.reconcile()
    expect((await restarted.get(intent.id))?.state).toBe('REJECTED')
    expect(placements()).toBe(before)
  })

  it('applies compare-and-set and the IntentState edges in the PostgreSQL journal', async () => {
    const journal = createPostgresExecutionJournal(
      createPaperExecutionRepository(client.db),
      'paper'
    )
    const intent = intentFor('intent-4', { limitPrice: 100.8 })
    const created = await journal.create(intent, NOW.toISOString())
    expect(created.created).toBe(true)
    expect(
      await journal.create(intentFor('intent-5', { limitPrice: 100.8 }), NOW.toISOString())
    ).toMatchObject({
      created: false,
      existing: { intent: { id: 'intent-4' } },
    })
    const move = (from: 'PROPOSED' | 'AWAITING_APPROVAL', to: 'SUBMITTED' | 'AWAITING_APPROVAL') =>
      journal.transition({ intentId: intent.id, from, to, at: NOW.toISOString() })
    // An edge the machine does not have is refused before the database is touched.
    expect(await move('PROPOSED', 'SUBMITTED')).toBe(false)
    expect(await move('PROPOSED', 'AWAITING_APPROVAL')).toBe(true)
    expect(await move('PROPOSED', 'AWAITING_APPROVAL')).toBe(false)
    expect((await journal.get(intent.id))?.state).toBe('AWAITING_APPROVAL')
    // The simulation executor shares the tables but never sees paper intents.
    const simulation = createPostgresExecutionJournal(
      createPaperExecutionRepository(client.db),
      'simulation'
    )
    expect(await simulation.list()).toEqual([])
  })
})
