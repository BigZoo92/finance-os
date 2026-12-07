import { describe, expect, it } from 'bun:test'
import { FAKE_PAPER_ACCOUNT } from './fake-gateway'
import { brokerStateOf } from './ibkr-paper-adapter'
import { clientOrderIdFor } from './intent'
import { createPaperHarness, makeIntent } from './test-support'
import type { BrokerResult } from './types'

const intent = makeIntent()

const requestsTo = (harness: Awaited<ReturnType<typeof createPaperHarness>>, route: string) =>
  harness.gateway.requests.filter(request => request.route === route)

const errorOf = <T>(result: BrokerResult<T>) => (result.ok ? null : result.error)

describe('IBKR paper adapter: reads', () => {
  it('reads session status, accounts, positions and cash', async () => {
    const h = await createPaperHarness()
    expect(await h.adapter.status()).toEqual({
      ok: true,
      value: { authenticated: true, connected: true, competing: false },
    })
    expect(await h.adapter.accounts()).toEqual({
      ok: true,
      value: { accounts: [FAKE_PAPER_ACCOUNT], selectedAccount: FAKE_PAPER_ACCOUNT },
    })
    expect(await h.adapter.positions()).toEqual({ ok: true, value: [] })
    const cash = await h.adapter.cash()
    expect(cash.ok && cash.value.find(item => item.currency === 'EUR')?.cashBalance).toBe(100_000)
    expect((await h.adapter.keepAlive()).ok).toBe(true)
  })

  it('retries an idempotent read after a timeout, with jitter, then succeeds', async () => {
    const h = await createPaperHarness()
    h.gateway.injectFault('accounts', { kind: 'timeout' })
    expect((await h.adapter.accounts()).ok).toBe(true)
    expect(requestsTo(h, 'accounts')).toHaveLength(2)
    expect(h.delays).toEqual([125])
  })

  it('gives up after a bounded number of attempts', async () => {
    const h = await createPaperHarness()
    h.gateway.injectFault('accounts', { kind: 'timeout' }, 5)
    expect(errorOf(await h.adapter.accounts())?.code).toBe('timeout')
    expect(requestsTo(h, 'accounts')).toHaveLength(3)
  })

  it('backs off on 429, honouring Retry-After, and uses a floor without it', async () => {
    const h = await createPaperHarness()
    h.gateway.injectFault('accounts', { kind: 'http', status: 429, retryAfterSeconds: 2 })
    expect((await h.adapter.accounts()).ok).toBe(true)
    h.gateway.injectFault('accounts', { kind: 'http', status: 429 })
    expect((await h.adapter.accounts()).ok).toBe(true)
    expect(h.delays).toEqual([2_000, 5_000])
    h.gateway.injectFault('accounts', { kind: 'http', status: 429 }, 3)
    expect(errorOf(await h.adapter.accounts())).toMatchObject({
      code: 'rate_limited',
      httpStatus: 429,
    })
  })

  it('retries 5xx reads but not 4xx ones', async () => {
    const h = await createPaperHarness()
    h.gateway.injectFault('auth_status', { kind: 'http', status: 503 })
    expect((await h.adapter.status()).ok).toBe(true)
    expect(requestsTo(h, 'auth_status')).toHaveLength(2)
    const missing = await h.adapter.orderStatus('424242')
    expect(errorOf(missing)?.code).toBe('rejected')
    expect(requestsTo(h, 'order_status')).toHaveLength(1)
  })

  it('reports a network partition as a network error', async () => {
    const h = await createPaperHarness()
    h.gateway.setPartition(true)
    expect(errorOf(await h.adapter.status())?.code).toBe('network')
    expect(requestsTo(h, 'auth_status')).toHaveLength(3)
  })

  it('maps broker statuses, unknown ones included', () => {
    expect(brokerStateOf('PreSubmitted', 0)).toBe('working')
    expect(brokerStateOf('Submitted', 1)).toBe('partially_filled')
    expect(brokerStateOf('PendingCancel', 0)).toBe('cancel_pending')
    expect(brokerStateOf('Inactive', 0)).toBe('rejected')
    expect(brokerStateOf('SomethingNew', 0)).toBe('unknown')
  })
})

describe('IBKR paper adapter: submission', () => {
  it('places a limit order once, with the hash-derived client order id', async () => {
    const h = await createPaperHarness()
    const outcome = await h.adapter.submit(intent)
    expect(outcome).toMatchObject({
      kind: 'accepted',
      state: 'working',
      clientOrderId: clientOrderIdFor(intent),
    })
    const [order] = h.gateway.orders()
    expect(order).toMatchObject({
      cOID: clientOrderIdFor(intent),
      quantity: 2,
      price: 100.5,
      account: FAKE_PAPER_ACCOUNT,
    })
    const [request] = requestsTo(h, 'place_order')
    expect(request?.body).toEqual({
      orders: [
        {
          acctId: FAKE_PAPER_ACCOUNT,
          conid: 756733,
          cOID: clientOrderIdFor(intent),
          orderType: 'LMT',
          price: 100.5,
          side: 'BUY',
          tif: 'DAY',
          quantity: 2,
          outsideRTH: false,
        },
      ],
    })
  })

  it('treats a lost answer after acceptance as unknown and never re-sends', async () => {
    const h = await createPaperHarness()
    h.gateway.injectFault('place_order', { kind: 'accept_then_timeout' })
    const outcome = await h.adapter.submit(intent)
    expect(outcome).toMatchObject({
      kind: 'unknown',
      error: { code: 'unknown_state', reason: 'ambiguous_timeout' },
    })
    expect(h.gateway.placements()).toBe(1)
    expect(requestsTo(h, 'place_order')).toHaveLength(1)
    expect(h.gateway.orders()[0]?.cOID).toBe(outcome.clientOrderId)
  })

  it('treats a partition after acceptance, a 5xx, a 429 and a garbled body as unknown, sent once each', async () => {
    for (const fault of [
      { kind: 'accept_then_network' as const },
      { kind: 'http' as const, status: 500 },
      { kind: 'http' as const, status: 429 },
      { kind: 'malformed' as const },
    ]) {
      const h = await createPaperHarness()
      h.gateway.injectFault('place_order', fault)
      const outcome = await h.adapter.submit(intent)
      expect(outcome.kind).toBe('unknown')
      expect(requestsTo(h, 'place_order')).toHaveLength(1)
      expect(h.delays).toEqual([])
    }
  })

  it('sends nothing when the gateway is unreachable', async () => {
    const h = await createPaperHarness()
    h.gateway.setPartition(true)
    const outcome = await h.adapter.submit(intent)
    expect(outcome).toMatchObject({ kind: 'not_sent', error: { code: 'network' } })
    expect(requestsTo(h, 'place_order')).toHaveLength(0)
  })

  it('refuses order-reply questions by default and answers no', async () => {
    const h = await createPaperHarness()
    h.gateway.askOnNextOrder(['o163'])
    const outcome = await h.adapter.submit(intent)
    expect(outcome).toMatchObject({ kind: 'rejected', error: { reason: 'confirmation_refused' } })
    expect(requestsTo(h, 'reply').map(request => request.body)).toEqual([{ confirmed: false }])
    expect(h.gateway.orders()).toHaveLength(0)
  })

  it('confirms only questions whose every message id is allowlisted', async () => {
    const allowed = await createPaperHarness({ adapter: { allowedReplyMessageIds: ['o163'] } })
    allowed.gateway.askOnNextOrder(['o163'])
    expect((await allowed.adapter.submit(intent)).kind).toBe('accepted')
    expect(requestsTo(allowed, 'reply').map(request => request.body)).toEqual([{ confirmed: true }])

    const partial = await createPaperHarness({ adapter: { allowedReplyMessageIds: ['o163'] } })
    partial.gateway.askOnNextOrder(['o163', 'o354'])
    expect((await partial.adapter.submit(intent)).kind).toBe('rejected')
    expect(partial.gateway.orders()).toHaveLength(0)
  })

  it('makes submission impossible when the gateway is logged into a live account', async () => {
    const h = await createPaperHarness()
    h.gateway.login(['U0000001'])
    const outcome = await h.adapter.submit(intent)
    expect(outcome).toMatchObject({
      kind: 'not_sent',
      error: { code: 'auth', reason: 'live_account_detected' },
    })
    expect(requestsTo(h, 'place_order')).toHaveLength(0)
    expect(errorOf(await h.adapter.orders())?.reason).toBe('live_account_detected')
    expect(errorOf(await h.adapter.positions())?.reason).toBe('live_account_detected')

    h.gateway.login([FAKE_PAPER_ACCOUNT, 'U0000001'])
    expect((await h.adapter.submit(intent)).kind).toBe('not_sent')
    expect(requestsTo(h, 'place_order')).toHaveLength(0)
  })

  it('fails with auth after a gateway restart and recovers after login', async () => {
    const h = await createPaperHarness()
    h.gateway.restart()
    expect(await h.adapter.submit(intent)).toMatchObject({
      kind: 'not_sent',
      error: { code: 'auth', reason: 'not_authenticated' },
    })
    h.gateway.login()
    expect((await h.adapter.submit(intent)).kind).toBe('accepted')
  })

  it('reports a duplicate client order id as a definite rejection', async () => {
    const h = await createPaperHarness()
    expect((await h.adapter.submit(intent)).kind).toBe('accepted')
    const duplicate = await h.adapter.submit(intent)
    expect(duplicate).toMatchObject({ kind: 'rejected', error: { reason: 'broker_error' } })
    expect(h.gateway.orders()).toHaveLength(1)
  })

  it('refuses intents it cannot send safely without contacting the gateway', async () => {
    const h = await createPaperHarness()
    const other = makeIntent({ accountId: 'DU0000002' })
    expect(await h.adapter.submit(other)).toMatchObject({
      kind: 'not_sent',
      error: { reason: 'intent_not_for_paper_account' },
    })
    const notional = makeIntent({ size: { kind: 'notional', notional: 200 } })
    expect(await h.adapter.submit(notional)).toMatchObject({
      kind: 'not_sent',
      error: { reason: 'quantity_required' },
    })
    const tampered = { ...intent, limitPrice: 150 }
    expect(await h.adapter.submit(tampered)).toMatchObject({
      kind: 'not_sent',
      error: { reason: 'intent_hash_mismatch' },
    })
    expect(h.gateway.requests).toHaveLength(0)
  })

  it('never puts the account id in an error message', async () => {
    const h = await createPaperHarness()
    h.gateway.injectFault('place_order', {
      kind: 'http',
      status: 400,
      body: { error: `account ${FAKE_PAPER_ACCOUNT} refused` },
    })
    const outcome = await h.adapter.submit(intent)
    expect(outcome.kind).toBe('rejected')
    expect(JSON.stringify(outcome)).not.toContain(FAKE_PAPER_ACCOUNT)
  })
})

describe('IBKR paper adapter: orders, fills, cancel', () => {
  it('follows partial fills, duplicate deliveries and unknown statuses', async () => {
    const h = await createPaperHarness()
    const outcome = await h.adapter.submit(intent)
    if (outcome.kind !== 'accepted') throw new Error('expected acceptance')
    const id = Number(outcome.brokerOrderId)
    h.gateway.fill(id, 1, 100.4, { duplicateDelivery: true })
    const status = await h.adapter.orderStatus(outcome.brokerOrderId)
    expect(status.ok && status.value).toMatchObject({
      state: 'partially_filled',
      filledQuantity: 1,
      totalQuantity: 2,
    })
    const fills = await h.adapter.fills()
    expect(fills.ok && fills.value.map(fill => fill.executionId)).toEqual([
      'fake-exec-1',
      'fake-exec-1',
    ])
    expect(fills.ok && fills.value[0]).toMatchObject({
      clientOrderId: outcome.clientOrderId,
      side: 'BUY',
      quantity: 1,
    })
    h.gateway.setStatus(id, 'Mystery')
    const unknown = await h.adapter.orderStatus(outcome.brokerOrderId)
    expect(unknown.ok && unknown.value.state).toBe('unknown')
    const listed = await h.adapter.orders()
    expect(listed.ok && listed.value).toMatchObject({
      complete: true,
      orders: [{ brokerOrderId: outcome.brokerOrderId }],
    })
  })

  it('cancels one order and refuses the cancel-all id', async () => {
    const h = await createPaperHarness()
    const outcome = await h.adapter.submit(intent)
    if (outcome.kind !== 'accepted') throw new Error('expected acceptance')
    expect(await h.adapter.cancel(outcome.brokerOrderId)).toEqual({
      ok: true,
      value: { brokerOrderId: outcome.brokerOrderId },
    })
    expect(h.gateway.orders()[0]?.status).toBe('Cancelled')
    const before = h.gateway.requests.length
    expect(errorOf(await h.adapter.cancel('-1'))?.reason).toBe('invalid_order_id')
    expect(h.gateway.requests).toHaveLength(before)
  })
})
