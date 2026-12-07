import { describe, expect, it } from 'bun:test'
import { signPaperAuthorization } from './authorization'
import { createExecutor } from './executor'
import { clientOrderIdFor } from './intent'
import { createInMemoryJournal, filledQuantityOf } from './journal'
import { createSimulationAdapter } from './simulation-adapter'
import {
  authorizationFor,
  createKillSwitch,
  createPaperHarness,
  generateOwnerKeys,
  makeIntent,
  NOW,
  proposeAndApprove,
} from './test-support'

type Harness = Awaited<ReturnType<typeof createPaperHarness>>

const placements = (h: Harness) =>
  h.gateway.requests.filter(request => request.route === 'place_order').length
const stateOf = async (h: Harness, intentId: string) => (await h.journal.get(intentId))?.state
const brokerOrderIdOf = async (h: Harness, intentId: string) => {
  const id = (await h.journal.get(intentId))?.brokerOrderId
  if (!id) throw new Error('no broker order id')
  return id
}

describe('executor: the happy path in paper', () => {
  it('proposes, approves against the hash, submits once, and follows fills to FILLED', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    const executed = await h.executor.execute(intentId)
    expect(executed).toMatchObject({ ok: true, state: 'SUBMITTED', duplicate: false })
    expect(placements(h)).toBe(1)
    const brokerOrderId = await brokerOrderIdOf(h, intentId)
    h.gateway.fill(Number(brokerOrderId), 2, 100.3)
    expect(await h.executor.refresh(intentId)).toMatchObject({ state: 'FILLED', anomaly: null })
    const record = await h.journal.get(intentId)
    expect(record?.events.map(event => event.to)).toEqual([
      'PROPOSED',
      'AWAITING_APPROVAL',
      'APPROVED',
      'SUBMITTING',
      'SUBMITTED',
      'FILLED',
    ])
    expect(record?.clientOrderId).toBe(clientOrderIdFor(makeIntent()))
    expect(h.killSwitch.trips).toEqual([])
  })

  it('runs the simulation path with no gateway and no authorization', async () => {
    const journal = createInMemoryJournal()
    const executor = createExecutor({
      environment: 'simulation',
      adapter: createSimulationAdapter({ now: () => NOW }),
      journal,
      killSwitch: createKillSwitch(),
      venueAuthorization: async () => 'authorized',
      now: () => NOW,
    })
    const intent = makeIntent({ environment: 'simulation', accountId: 'acct-sim' })
    await executor.propose(intent)
    await executor.approve({ intentId: intent.id, challengeHash: intent.canonicalHash })
    expect(await executor.execute(intent.id)).toMatchObject({ ok: true, state: 'FILLED' })
    expect(filledQuantityOf((await journal.get(intent.id)) ?? { fills: [] })).toBe(2)
  })
})

describe('executor: construction refuses unsafe wiring', () => {
  it('needs a paper guard and an authorization port in paper, and matching environments', async () => {
    const h = await createPaperHarness()
    const base = {
      journal: createInMemoryJournal(),
      killSwitch: createKillSwitch(),
      venueAuthorization: async () => 'authorized' as const,
      now: () => NOW,
    }
    expect(() => createExecutor({ ...base, environment: 'paper', adapter: h.adapter })).toThrow(
      'paper guard'
    )
    expect(() =>
      createExecutor({ ...base, environment: 'simulation', adapter: h.adapter })
    ).toThrow('environment')
    expect(() =>
      createExecutor({ ...base, environment: 'paper', adapter: createSimulationAdapter() })
    ).toThrow('environment')
  })
})

describe('executor: idempotency', () => {
  it('stores a duplicate intent once and never submits it twice', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    const again = await h.executor.propose(makeIntent({ id: 'intent-2' }))
    expect(again).toMatchObject({ ok: true, intentId, duplicate: true })
    await h.executor.execute(intentId)
    expect(await h.executor.execute(intentId)).toMatchObject({
      ok: true,
      state: 'SUBMITTED',
      duplicate: true,
    })
    expect(placements(h)).toBe(1)
    expect(await h.journal.list()).toHaveLength(1)
  })

  it('refuses a different order reusing an existing id', async () => {
    const h = await createPaperHarness()
    await proposeAndApprove(h)
    expect(await h.executor.propose(makeIntent({ limitPrice: 100.7 }))).toMatchObject({
      ok: false,
      code: 'INVALID_INTENT',
    })
  })

  it('applies a duplicated fill callback once', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    await h.executor.execute(intentId)
    const brokerOrderId = await brokerOrderIdOf(h, intentId)
    const fill = {
      executionId: 'cb-exec-1',
      brokerOrderId,
      clientOrderId: clientOrderIdFor(makeIntent()),
      accountId: h.guard.accountId,
      conid: '756733',
      side: 'BUY' as const,
      quantity: 1,
      price: 100.2,
      executedAt: NOW.toISOString(),
    }
    const first = await h.executor.applyBrokerUpdate({ brokerOrderId, fills: [fill] })
    const second = await h.executor.applyBrokerUpdate({ brokerOrderId, fills: [fill] })
    expect(first).toMatchObject({ ok: true, applied: true, state: 'PARTIALLY_FILLED' })
    expect(second).toMatchObject({ ok: true, applied: false, state: 'PARTIALLY_FILLED' })
    expect((await h.journal.get(intentId))?.fills).toHaveLength(1)
    // A stale "working" callback after the fill does not move the state backwards.
    const stale = await h.executor.applyBrokerUpdate({
      order: {
        brokerOrderId,
        clientOrderId: fill.clientOrderId,
        accountId: h.guard.accountId,
        conid: '756733',
        side: 'BUY',
        totalQuantity: 2,
        filledQuantity: 0,
        averagePrice: null,
        state: 'working',
        rawStatus: 'Submitted',
      },
    })
    expect(stale).toMatchObject({ ok: true, state: 'PARTIALLY_FILLED' })
  })

  it('follows partial fills to FILLED, and partial-then-cancelled to CANCELLED', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    await h.executor.execute(intentId)
    const id = Number(await brokerOrderIdOf(h, intentId))
    h.gateway.fill(id, 0.5, 100.2)
    expect(await h.executor.refresh(intentId)).toMatchObject({ state: 'PARTIALLY_FILLED' })
    h.gateway.fill(id, 1.5, 100.25, { duplicateDelivery: true })
    expect(await h.executor.refresh(intentId)).toMatchObject({ state: 'FILLED', anomaly: null })
    expect(filledQuantityOf((await h.journal.get(intentId)) ?? { fills: [] })).toBe(2)

    const other = await createPaperHarness()
    const otherId = await proposeAndApprove(other)
    await other.executor.execute(otherId)
    const otherOrder = Number(await brokerOrderIdOf(other, otherId))
    other.gateway.fill(otherOrder, 1, 100.2)
    other.gateway.setStatus(otherOrder, 'Cancelled')
    expect(await other.executor.refresh(otherId)).toMatchObject({ state: 'CANCELLED' })
    expect((await other.journal.get(otherId))?.events.map(event => event.to).slice(-2)).toEqual([
      'PARTIALLY_FILLED',
      'CANCELLED',
    ])
  })

  it('trips the kill switch on an overfill', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    await h.executor.execute(intentId)
    const id = Number(await brokerOrderIdOf(h, intentId))
    h.gateway.fill(id, 3, 100.2)
    expect(await h.executor.refresh(intentId)).toMatchObject({ anomaly: 'overfill' })
    expect(h.killSwitch.trips).toEqual(['broker filled more than the intent'])
  })
})

describe('executor: approvals', () => {
  it('refuses an approval for another hash', async () => {
    const h = await createPaperHarness()
    const intent = makeIntent()
    await h.executor.propose(intent)
    expect(
      await h.executor.approve({ intentId: intent.id, challengeHash: 'f'.repeat(64) })
    ).toMatchObject({
      ok: false,
      code: 'HASH_MISMATCH',
    })
  })

  it('expires a stale approval past its TTL instead of submitting', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    h.clock.advance(16 * 60_000)
    expect(await h.executor.execute(intentId)).toMatchObject({
      ok: true,
      state: 'EXPIRED',
      reason: 'approval_expired',
    })
    expect(placements(h)).toBe(0)
  })

  it('rejects an intent modified after approval', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    // The stored row is altered behind the executor's back (as a compromised DB could).
    const [row] = h.journal.snapshot()
    if (!row) throw new Error('missing row')
    const tampered = createInMemoryJournal([
      { ...row, intent: { ...row.intent, size: { kind: 'quantity', quantity: 200 } } },
    ])
    const executor = createExecutor({
      environment: 'paper',
      adapter: h.adapter,
      journal: tampered,
      killSwitch: h.killSwitch,
      venueAuthorization: async () => 'authorized',
      now: h.clock.now,
      paper: {
        guard: h.guard,
        authorization: { current: async () => null, publicKey: h.keys.publicKey, nonces: h.nonces },
      },
    })
    expect(await executor.execute(intentId)).toMatchObject({
      state: 'RISK_REJECTED',
      reason: 'modified_after_approval',
    })
    expect(placements(h)).toBe(0)
  })
})

describe('executor: paper authorization', () => {
  it('refuses to submit without an authorization', async () => {
    const h = await createPaperHarness({ document: null })
    const intentId = await proposeAndApprove(h)
    expect(await h.executor.execute(intentId)).toMatchObject({
      state: 'RISK_REJECTED',
      reason: 'authorization_missing',
    })
    expect(placements(h)).toBe(0)
  })

  it('refuses an expired authorization', async () => {
    const keys = await generateOwnerKeys()
    const document = await signPaperAuthorization(
      authorizationFor({
        validFrom: '2026-09-01T00:00:00.000Z',
        validTo: '2026-10-01T00:00:00.000Z',
      }),
      keys.privateKey
    )
    const h = await createPaperHarness({ document, keys })
    const intentId = await proposeAndApprove(h)
    expect(await h.executor.execute(intentId)).toMatchObject({ reason: 'authorization_expired' })
    expect(placements(h)).toBe(0)
  })

  it('refuses a forged authorization and trips the kill switch', async () => {
    const attacker = await generateOwnerKeys()
    const forged = await signPaperAuthorization(
      authorizationFor({ maxOrderEur: 100_000, maxDailyEur: 100_000 }),
      attacker.privateKey
    )
    const h = await createPaperHarness({ document: forged })
    const intentId = await proposeAndApprove(h)
    expect(await h.executor.execute(intentId)).toMatchObject({
      reason: 'authorization_bad_signature',
    })
    expect(h.killSwitch.trips).toEqual(['paper authorization refused: bad_signature'])
    expect(placements(h)).toBe(0)
  })

  it('applies the authorization daily cap across orders', async () => {
    const h = await createPaperHarness()
    for (const [index, limitPrice] of [100.5, 100.6, 100.7, 100.8, 100.9].entries()) {
      const intent = makeIntent({ id: `intent-${index}`, limitPrice, notionalEur: 240 })
      await proposeAndApprove(h, intent)
      await h.executor.execute(intent.id)
    }
    const states = (await h.journal.list()).map(record => [record.intent.id, record.state])
    expect(states).toEqual([
      ['intent-0', 'SUBMITTED'],
      ['intent-1', 'SUBMITTED'],
      ['intent-2', 'SUBMITTED'],
      ['intent-3', 'SUBMITTED'],
      ['intent-4', 'RISK_REJECTED'],
    ])
    expect(placements(h)).toBe(4)
  })
})

describe('executor: gateway faults', () => {
  it('detects a live account, trips the kill switch and sends nothing', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    h.gateway.login(['U0000001'])
    expect(await h.executor.execute(intentId)).toMatchObject({
      state: 'RISK_REJECTED',
      reason: 'live_account_detected',
    })
    expect(h.killSwitch.trips).toEqual(['the gateway is logged into a non-paper account'])
    expect(placements(h)).toBe(0)
  })

  it('stops when the kill switch trips mid-flow, before the order leaves', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    let accountsCalls = 0
    h.gateway.onRequest(route => {
      // Preflight reads accounts once, the adapter's own re-verification a second time.
      if (route === 'accounts' && ++accountsCalls === 2) h.killSwitch.set('TRIPPED')
    })
    expect(await h.executor.execute(intentId)).toMatchObject({
      state: 'REJECTED',
      reason: 'blocked_before_send',
    })
    expect(placements(h)).toBe(0)

    const early = await createPaperHarness()
    const earlyId = await proposeAndApprove(early)
    early.gateway.onRequest(route => {
      if (route === 'auth_status') early.killSwitch.set('TRIPPED')
    })
    expect(await early.executor.execute(earlyId)).toMatchObject({
      state: 'RISK_REJECTED',
      reason: 'kill_switch_not_armed',
    })
    expect(placements(early)).toBe(0)
  })

  it('keeps the intent APPROVED through a gateway restart, then submits after login', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    h.gateway.restart()
    expect(await h.executor.execute(intentId)).toMatchObject({
      ok: false,
      code: 'BROKER_UNAVAILABLE',
      error: { code: 'auth' },
    })
    expect(await stateOf(h, intentId)).toBe('APPROVED')
    h.gateway.login()
    expect(await h.executor.execute(intentId)).toMatchObject({ ok: true, state: 'SUBMITTED' })
    expect(placements(h)).toBe(1)
  })

  it('keeps the intent APPROVED on 429, 5xx and partition before submission', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    h.gateway.injectFault('auth_status', { kind: 'http', status: 429 }, 3)
    expect(await h.executor.execute(intentId)).toMatchObject({
      code: 'BROKER_UNAVAILABLE',
      error: { code: 'rate_limited' },
    })
    h.gateway.injectFault('accounts', { kind: 'http', status: 502 }, 3)
    expect(await h.executor.execute(intentId)).toMatchObject({
      code: 'BROKER_UNAVAILABLE',
      error: { code: 'server_error' },
    })
    h.gateway.setPartition(true)
    expect(await h.executor.execute(intentId)).toMatchObject({
      code: 'BROKER_UNAVAILABLE',
      error: { code: 'network' },
    })
    h.gateway.setPartition(false)
    expect(await stateOf(h, intentId)).toBe('APPROVED')
    expect(await h.executor.execute(intentId)).toMatchObject({ ok: true, state: 'SUBMITTED' })
    expect(placements(h)).toBe(1)
  })

  it('marks an ambiguous submission UNKNOWN, never re-sends, and settles it by reconciliation', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    h.gateway.injectFault('place_order', { kind: 'accept_then_timeout' })
    expect(await h.executor.execute(intentId)).toMatchObject({
      state: 'UNKNOWN',
      reason: 'ambiguous_timeout',
    })
    expect(await h.executor.execute(intentId)).toMatchObject({ state: 'UNKNOWN', duplicate: true })
    expect(placements(h)).toBe(1)

    const first = await h.executor.reconcile()
    expect(first.ok && first.report.counts.matched).toBe(1)
    expect((await h.journal.get(intentId))?.brokerOrderId).not.toBeNull()
    // Located and working at the broker: back to SUBMITTED (UNKNOWN → SUBMITTED), not re-sent.
    expect(await stateOf(h, intentId)).toBe('SUBMITTED')
    expect((await h.journal.get(intentId))?.events.map(event => event.to).slice(-2)).toEqual([
      'UNKNOWN',
      'SUBMITTED',
    ])
    const [order] = h.gateway.orders()
    h.gateway.fill(order?.orderId ?? 0, 2, 100.4)
    const second = await h.executor.reconcile()
    expect(second.ok && second.tripped).toBe(false)
    expect(await stateOf(h, intentId)).toBe('FILLED')
    expect(placements(h)).toBe(1)
  })

  it('closes an UNKNOWN order absent from a complete broker snapshot after the grace period', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    h.gateway.injectFault('place_order', { kind: 'http', status: 503 })
    expect(await h.executor.execute(intentId)).toMatchObject({ state: 'UNKNOWN' })
    const young = await h.executor.reconcile()
    expect(young.ok && young.report.counts.missing_at_broker).toBe(1)
    expect(await stateOf(h, intentId)).toBe('UNKNOWN')
    h.clock.advance(16 * 60_000)
    await h.executor.reconcile()
    expect(await stateOf(h, intentId)).toBe('REJECTED')
    expect(h.killSwitch.trips).toEqual([])
    expect(placements(h)).toBe(1)
  })

  it('marks an unknown broker status UNKNOWN', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    await h.executor.execute(intentId)
    h.gateway.setStatus(Number(await brokerOrderIdOf(h, intentId)), 'Mystery')
    expect(await h.executor.refresh(intentId)).toMatchObject({ state: 'UNKNOWN' })
  })
})

describe('executor: restarts', () => {
  it('resumes from the journal: an interrupted submission becomes UNKNOWN, never a re-send', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    // The process dies after SUBMITTING was journaled and the order reached the broker.
    let crashed = false
    h.gateway.onRequest(route => {
      if (route === 'place_order') crashed = true
    })
    await h.executor.execute(intentId)
    expect(crashed).toBe(true)
    const snapshot = h.journal.snapshot().map(record =>
      record.intent.id === intentId
        ? {
            ...record,
            state: 'SUBMITTING' as const,
            brokerOrderId: null,
            events: record.events.slice(0, 4),
          }
        : record
    )

    const restarted = createExecutor({
      environment: 'paper',
      adapter: h.adapter,
      journal: createInMemoryJournal(snapshot),
      killSwitch: h.killSwitch,
      venueAuthorization: async () => 'authorized',
      now: h.clock.now,
      paper: {
        guard: h.guard,
        authorization: { current: async () => null, publicKey: h.keys.publicKey, nonces: h.nonces },
      },
    })
    expect(await restarted.execute(intentId)).toMatchObject({
      state: 'SUBMITTING',
      duplicate: true,
    })
    expect(await restarted.recover()).toEqual([intentId])
    expect(await restarted.execute(intentId)).toMatchObject({ state: 'UNKNOWN', duplicate: true })
    const reconciled = await restarted.reconcile()
    expect(reconciled.ok && reconciled.report.counts.matched).toBe(1)
    expect((await restarted.get(intentId))?.brokerOrderId).not.toBeNull()
    expect(placements(h)).toBe(1)
  })

  it('refuses to re-use an authorization for the same order after a restart', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    await h.nonces.consume('test-nonce-not-random-0001', makeIntent().canonicalHash)
    expect(await h.executor.execute(intentId)).toMatchObject({
      reason: 'authorization_nonce_replayed',
    })
    expect(placements(h)).toBe(0)
  })
})

describe('executor: kill switch actions', () => {
  it('cancels open orders on request without changing journal states', async () => {
    const h = await createPaperHarness()
    const intentId = await proposeAndApprove(h)
    await h.executor.execute(intentId)
    expect(await h.executor.cancelOpenOrders()).toEqual([{ intentId, ok: true }])
    expect(await stateOf(h, intentId)).toBe('SUBMITTED')
    expect(await h.executor.refresh(intentId)).toMatchObject({ state: 'CANCELLED' })
  })
})
