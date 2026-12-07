import type { FetchLike } from './ibkr-paper-adapter'

/**
 * TEST SUPPORT ONLY. A deterministic in-process fake of the IBKR Client
 * Portal Gateway endpoints the paper adapter uses, with programmable faults.
 * It opens no socket: `fetch` is a plain function the adapter is given in
 * place of the real one. Response shapes follow the Client Portal Web API
 * v1.0 documentation; values are obviously fake (`DU0000001`, `.test` host).
 */

export const FAKE_GATEWAY_BASE_URL = 'https://paper-gateway.test:5000/v1/api'
export const FAKE_PAPER_ACCOUNT = 'DU0000001'

export type FakeRoute =
  | 'auth_status'
  | 'tickle'
  | 'accounts'
  | 'place_order'
  | 'reply'
  | 'live_orders'
  | 'order_status'
  | 'cancel'
  | 'trades'
  | 'portfolio_accounts'
  | 'positions'
  | 'ledger'

export type FakeFault =
  /** The request hangs until the client aborts it; nothing is processed. */
  | { kind: 'timeout' }
  /** An HTTP error answer; nothing is processed. */
  | { kind: 'http'; status: number; body?: unknown; retryAfterSeconds?: number }
  /** The connection fails before reaching the gateway; nothing is processed. */
  | { kind: 'network' }
  /** The gateway processes the request (an order IS placed), then the answer never comes. */
  | { kind: 'accept_then_timeout' }
  /** The gateway processes the request, then the connection drops. */
  | { kind: 'accept_then_network' }
  /** A 200 with a body that is not JSON. */
  | { kind: 'malformed' }

export type FakeOrder = {
  orderId: number
  account: string
  conid: number
  cOID: string
  side: 'BUY' | 'SELL'
  quantity: number
  price: number
  tif: string
  status: string
  filled: number
  avgPrice: number | null
}

type FakeExecution = {
  execution_id: string
  order_ref: string
  conid: number
  side: 'B' | 'S'
  size: number
  price: number
  trade_time_r: number
  account: string
}

type PendingReply = {
  id: string
  messageIds: string[]
  order: Omit<FakeOrder, 'orderId' | 'status' | 'filled' | 'avgPrice'>
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hang = (signal: AbortSignal | null | undefined) =>
  new Promise<never>((_, reject) => {
    if (!signal) return
    if (signal.aborted) reject(new Error('aborted'))
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
  })

const networkError = () => new TypeError('fetch failed: connection refused (fake partition)')

export const createFakeIbkrGateway = (
  options: {
    baseUrl?: string
    accounts?: readonly string[]
    now?: () => Date
    /** Positions held before the test, by conid. */
    positions?: Readonly<Record<string, number>>
  } = {}
) => {
  const baseUrl = options.baseUrl ?? FAKE_GATEWAY_BASE_URL
  const basePath = new URL(baseUrl).pathname.replace(/\/+$/, '')
  const now = options.now ?? (() => new Date('2026-10-21T09:00:00.000Z'))
  let accounts = [...(options.accounts ?? [FAKE_PAPER_ACCOUNT])]
  let authenticated = true
  let partitioned = false
  let nextOrderId = 1000
  let nextExecution = 1
  let nextReply = 1
  let questionsForNextOrder: string[] = []
  const orders = new Map<number, FakeOrder>()
  const executions: FakeExecution[] = []
  const pendingReplies = new Map<string, PendingReply>()
  const positions = new Map<string, number>(Object.entries(options.positions ?? {}))
  const faults = new Map<FakeRoute, FakeFault[]>()
  const requests: Array<{ method: string; route: FakeRoute | null; path: string; body: unknown }> =
    []
  let placements = 0
  let hook: ((route: FakeRoute) => void) | null = null

  const route = (method: string, path: string): { route: FakeRoute; params: string[] } | null => {
    const table: Array<[string, RegExp, FakeRoute]> = [
      ['POST', /^\/iserver\/auth\/status$/, 'auth_status'],
      ['POST', /^\/tickle$/, 'tickle'],
      ['GET', /^\/iserver\/accounts$/, 'accounts'],
      ['GET', /^\/iserver\/account\/orders$/, 'live_orders'],
      ['GET', /^\/iserver\/account\/trades$/, 'trades'],
      ['GET', /^\/iserver\/account\/order\/status\/([^/]+)$/, 'order_status'],
      ['POST', /^\/iserver\/account\/([^/]+)\/orders$/, 'place_order'],
      ['POST', /^\/iserver\/reply\/([^/]+)$/, 'reply'],
      ['DELETE', /^\/iserver\/account\/([^/]+)\/order\/([^/]+)$/, 'cancel'],
      ['GET', /^\/portfolio\/accounts$/, 'portfolio_accounts'],
      ['GET', /^\/portfolio\/([^/]+)\/positions\/(\d+)$/, 'positions'],
      ['GET', /^\/portfolio\/([^/]+)\/ledger$/, 'ledger'],
    ]
    for (const [verb, pattern, name] of table) {
      const match = verb === method ? pattern.exec(path) : null
      if (match) return { route: name, params: match.slice(1) }
    }
    return null
  }

  const createOrder = (order: PendingReply['order']) => {
    nextOrderId += 1
    const created: FakeOrder = {
      ...order,
      orderId: nextOrderId,
      status: 'PreSubmitted',
      filled: 0,
      avgPrice: null,
    }
    orders.set(created.orderId, created)
    return [
      { order_id: String(created.orderId), order_status: created.status, encrypt_message: '1' },
    ]
  }

  const liveOrder = (order: FakeOrder) => ({
    acct: order.account,
    conid: order.conid,
    orderId: order.orderId,
    order_ref: order.cOID,
    side: order.side,
    orderType: 'LMT',
    timeInForce: order.tif,
    totalSize: order.quantity,
    filledQuantity: order.filled,
    remainingQuantity: Math.max(order.quantity - order.filled, 0),
    avgPrice: order.avgPrice === null ? '' : String(order.avgPrice),
    status: order.status,
  })

  const handle = (name: FakeRoute, params: string[], body: unknown): Response => {
    if (!authenticated && name !== 'auth_status' && name !== 'tickle') {
      return json({ error: 'not authenticated' }, 401)
    }
    const account = accounts[0] ?? null
    switch (name) {
      case 'auth_status':
        return json({
          authenticated,
          competing: false,
          connected: true,
          message: '',
          serverInfo: { serverName: 'FakeGateway', serverVersion: 'fake' },
        })
      case 'tickle':
        return json({
          session: 'fake-session',
          iserver: { authStatus: { authenticated, competing: false, connected: true } },
        })
      case 'accounts':
        return json({ accounts, selectedAccount: account, aliases: {} })
      case 'place_order': {
        placements += 1
        const [pathAccount] = params
        const order = isRecord(body) && Array.isArray(body.orders) ? body.orders[0] : null
        if (
          !isRecord(order) ||
          order.acctId !== pathAccount ||
          !accounts.includes(String(pathAccount))
        ) {
          return json({ error: 'invalid order request' }, 400)
        }
        const cOID = String(order.cOID)
        if ([...orders.values()].some(existing => existing.cOID === cOID)) {
          return json({ error: `Local order ID=${cOID} is already registered.` })
        }
        const draft: PendingReply['order'] = {
          account: String(order.acctId),
          conid: Number(order.conid),
          cOID,
          side: order.side === 'SELL' ? 'SELL' : 'BUY',
          quantity: Number(order.quantity),
          price: Number(order.price),
          tif: String(order.tif),
        }
        if (questionsForNextOrder.length > 0) {
          const id = `fake-reply-${nextReply}`
          nextReply += 1
          pendingReplies.set(id, { id, messageIds: questionsForNextOrder, order: draft })
          const messageIds = questionsForNextOrder
          questionsForNextOrder = []
          return json([
            { id, message: ['Fake confirmation question'], isSuppressed: false, messageIds },
          ])
        }
        return json(createOrder(draft))
      }
      case 'reply': {
        const [id = ''] = params
        const pending = pendingReplies.get(id)
        if (!pending) return json({ error: 'invalid reply id' }, 503)
        pendingReplies.delete(id)
        if (!isRecord(body) || body.confirmed !== true) return json({ confirmed: false })
        return json(createOrder(pending.order))
      }
      case 'live_orders':
        return json({ orders: [...orders.values()].map(liveOrder), snapshot: true })
      case 'order_status': {
        const order = orders.get(Number(params[0]))
        if (!order) return json({ error: 'order not found' }, 400)
        return json({
          order_id: order.orderId,
          conid: order.conid,
          side: order.side === 'BUY' ? 'B' : 'S',
          order_status: order.status,
          cum_fill: String(order.filled),
          total_size: String(order.quantity),
          average_price: order.avgPrice === null ? '' : String(order.avgPrice),
          account: order.account,
        })
      }
      case 'cancel': {
        const order = orders.get(Number(params[1]))
        if (!order || order.account !== params[0]) return json({ error: 'order not found' }, 400)
        if (order.status !== 'Filled') order.status = 'Cancelled'
        return json({
          msg: 'Request was submitted',
          order_id: order.orderId,
          conid: order.conid,
          account: order.account,
        })
      }
      case 'trades':
        return json(executions)
      case 'portfolio_accounts':
        return json(accounts.map(id => ({ id, accountId: id, type: 'DEMO' })))
      case 'positions': {
        if (params[1] !== '0') return json([])
        return json(
          [...positions].map(([conid, position]) => ({
            acctId: params[0],
            conid: Number(conid),
            position,
            avgCost: 100,
            currency: 'EUR',
          }))
        )
      }
      case 'ledger':
        return json({
          EUR: { cashbalance: 100_000, settledcash: 100_000, currency: 'EUR' },
          BASE: { cashbalance: 100_000, settledcash: 100_000, currency: 'BASE' },
        })
    }
  }

  const fetch: FetchLike = async (input, init) => {
    const url = new URL(input)
    const method = (init.method ?? 'GET').toUpperCase()
    const path = url.pathname.startsWith(basePath)
      ? url.pathname.slice(basePath.length)
      : url.pathname
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : null
    const matched = route(method, path)
    requests.push({ method, route: matched?.route ?? null, path, body })
    if (partitioned) throw networkError()
    if (!matched) return json({ error: 'not found' }, 404)
    hook?.(matched.route)
    const fault = faults.get(matched.route)?.shift()
    switch (fault?.kind) {
      case 'timeout':
        return hang(init.signal)
      case 'network':
        throw networkError()
      case 'http':
        return json(
          fault.body ?? { error: 'fake fault' },
          fault.status,
          fault.retryAfterSeconds === undefined
            ? {}
            : { 'retry-after': String(fault.retryAfterSeconds) }
        )
      case 'malformed':
        return new Response('<html>gateway error</html>', { status: 200 })
      case 'accept_then_timeout':
        handle(matched.route, matched.params, body)
        return hang(init.signal)
      case 'accept_then_network':
        handle(matched.route, matched.params, body)
        throw networkError()
      case undefined:
        return handle(matched.route, matched.params, body)
    }
  }

  const findOrder = (orderId: number) => {
    const order = orders.get(orderId)
    if (!order) throw new Error(`fake gateway: no order ${orderId}`)
    return order
  }

  return {
    baseUrl,
    fetch,
    requests,
    /** Order placements that reached the gateway, including ones whose answer was lost. */
    placements: () => placements,
    orders: (): readonly FakeOrder[] => [...orders.values()].map(order => ({ ...order })),
    injectFault: (target: FakeRoute, fault: FakeFault, times = 1) => {
      faults.set(target, [
        ...(faults.get(target) ?? []),
        ...Array.from({ length: times }, () => fault),
      ])
    },
    setPartition: (on: boolean) => {
      partitioned = on
    },
    /** Gateway restart: the session is lost; orders at the broker survive. */
    restart: () => {
      authenticated = false
      pendingReplies.clear()
    },
    /** A (re-)login; pass a non-DU account to simulate a live login. */
    login: (loginAccounts: readonly string[] = [FAKE_PAPER_ACCOUNT]) => {
      accounts = [...loginAccounts]
      authenticated = true
    },
    /** The next order placement answers with a confirmation question carrying these ids. */
    askOnNextOrder: (messageIds: readonly string[]) => {
      questionsForNextOrder = [...messageIds]
    },
    /** An execution at the broker; `duplicateDelivery` lists it twice in the trades feed. */
    fill: (
      orderId: number,
      quantity: number,
      price: number,
      fillOptions: { duplicateDelivery?: boolean } = {}
    ) => {
      const order = findOrder(orderId)
      const execution: FakeExecution = {
        execution_id: `fake-exec-${nextExecution}`,
        order_ref: order.cOID,
        conid: order.conid,
        side: order.side === 'BUY' ? 'B' : 'S',
        size: quantity,
        price,
        trade_time_r: now().getTime(),
        account: order.account,
      }
      nextExecution += 1
      executions.push(execution)
      if (fillOptions.duplicateDelivery) executions.push({ ...execution })
      const previous = order.filled
      order.filled += quantity
      order.avgPrice = ((order.avgPrice ?? 0) * previous + price * quantity) / order.filled
      order.status = order.filled >= order.quantity ? 'Filled' : 'Submitted'
      const key = String(order.conid)
      positions.set(key, (positions.get(key) ?? 0) + (order.side === 'BUY' ? quantity : -quantity))
      return execution.execution_id
    },
    /** Forces a status, including ones the adapter does not know. */
    setStatus: (orderId: number, status: string) => {
      findOrder(orderId).status = status
    },
    /** Places an order directly at the broker (e.g. by hand in TWS): an orphan for Finance-OS. */
    placeExternalOrder: (order: Omit<FakeOrder, 'orderId' | 'status' | 'filled' | 'avgPrice'>) => {
      createOrder(order)
      return nextOrderId
    },
    onRequest: (callback: ((route: FakeRoute) => void) | null) => {
      hook = callback
    },
  }
}

export type FakeIbkrGateway = ReturnType<typeof createFakeIbkrGateway>
