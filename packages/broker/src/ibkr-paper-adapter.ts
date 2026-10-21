import { clientOrderIdFor, intentHashIsIntact, maskAccountId } from './intent'
import { isIssuedPaperGuard, PAPER_ACCOUNT_PATTERN, type PaperGuard } from './paper-guard'
import {
  brokerError,
  type BrokerAccounts,
  type BrokerAdapter,
  type BrokerCash,
  type BrokerError,
  type BrokerFill,
  type BrokerOrder,
  type BrokerOrderState,
  type BrokerOrdersSnapshot,
  type BrokerPosition,
  type BrokerResult,
  type ExecutionIntent,
  type GatewayStatus,
  type OrderSide,
  type SubmitOptions,
  type SubmitOutcome,
} from './types'

/**
 * IBKR Client Portal Gateway adapter, PAPER ONLY (AF-08). It talks to a
 * self-hosted gateway (default `https://localhost:5000/v1/api`) that the
 * owner logged into with a paper user; it holds no credential.
 *
 * Endpoints used (Client Portal Web API v1.0):
 * - `POST /iserver/auth/status`, `POST /tickle`, `GET /iserver/accounts`
 * - `POST /iserver/account/{accountId}/orders`, `POST /iserver/reply/{replyId}`
 * - `GET /iserver/account/orders`, `GET /iserver/account/order/status/{orderId}`
 * - `DELETE /iserver/account/{accountId}/order/{orderId}`
 * - `GET /iserver/account/trades`, `GET /portfolio/accounts`,
 *   `GET /portfolio/{accountId}/positions/{pageId}`, `GET /portfolio/{accountId}/ledger`
 *
 * Rules:
 * - Reads are retried a bounded number of times with full jitter; a 429
 *   waits at least its Retry-After (IBKR pacing: 10 req/s on the gateway,
 *   1 per 5 s on order and trade lists, repeat offenders are put in a
 *   penalty box).
 * - Writes (order, reply, cancel) are sent once. An ambiguous order outcome
 *   (timeout, partition, 5xx, 429, unrecognised body) is `unknown`: never
 *   re-sent, settled by reconciliation through the client order id.
 * - Order-reply questions are refused (answered `confirmed: false`) unless
 *   every message id is in the explicit allowlist, which is empty by default.
 *   The websocket "order server prompt" is never acknowledged.
 * - Every operation re-verifies the session and that the gateway reports
 *   only paper accounts, ours included: a gateway logged into a live user
 *   makes submission (and every read) fail with `auth`.
 */

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export type RetryPolicy = Readonly<{ maxAttempts: number; baseDelayMs: number; maxDelayMs: number }>

export type IbkrPaperAdapterOptions = Readonly<{
  guard: PaperGuard
  fetch: FetchLike
  timeoutMs?: number
  retry?: RetryPolicy
  /** Minimum wait after a 429 without Retry-After. */
  rateLimitDelayMs?: number
  sleep?: (ms: number) => Promise<void>
  random?: () => number
  /** Order-reply message ids the owner explicitly accepts (e.g. `o163`). Empty by default. */
  allowedReplyMessageIds?: readonly string[]
  maxReplyRounds?: number
  tradesLookbackDays?: number
}>

export type IbkrPaperAdapter = BrokerAdapter<'paper'> & {
  /** `POST /tickle`: keeps the gateway session alive (IBKR suggests about once a minute). */
  keepAlive(): Promise<BrokerResult<GatewayStatus>>
}

const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 3, baseDelayMs: 250, maxDelayMs: 4_000 }
const RETRYABLE = new Set<BrokerError['code']>([
  'timeout',
  'network',
  'server_error',
  'rate_limited',
])
/** Numeric broker order ids only: `-1` would cancel every open order. */
const ORDER_ID = /^\d{1,20}$/
const REPLY_ID = /^[A-Za-z0-9-]{1,64}$/
const POSITIONS_PAGE_SIZE = 100
const MAX_POSITION_PAGES = 10

type Method = 'GET' | 'POST' | 'DELETE'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const num = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.replace(/,/g, ''))
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== ''
    ? value
    : typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : null

const sideOf = (value: unknown): OrderSide | null => {
  const raw = typeof value === 'string' ? value.toUpperCase() : ''
  if (raw === 'B' || raw === 'BUY' || raw === 'BOT') return 'BUY'
  if (raw === 'S' || raw === 'SELL' || raw === 'SLD') return 'SELL'
  return null
}

/** Account ids or other long digit runs never reach an error message. */
const sanitize = (message: string) =>
  message
    .replace(/\b[A-Z]{1,3}\d{4,}\b/g, match => maskAccountId(match))
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 160)

/** IBKR order status text to the normalised broker state. */
export const brokerStateOf = (rawStatus: string, filledQuantity: number): BrokerOrderState => {
  switch (rawStatus.toLowerCase().replace(/[\s_]/g, '')) {
    case 'pendingsubmit':
    case 'apipending':
      return 'pending_submit'
    case 'presubmitted':
    case 'submitted':
      return filledQuantity > 0 ? 'partially_filled' : 'working'
    case 'filled':
      return 'filled'
    case 'pendingcancel':
    case 'precancelled':
      return 'cancel_pending'
    case 'cancelled':
    case 'apicancelled':
      return 'cancelled'
    case 'inactive':
      return filledQuantity > 0 ? 'cancelled' : 'rejected'
    default:
      return 'unknown'
  }
}

const tradeTime = (record: Record<string, unknown>): string | null => {
  const ms = num(record.trade_time_r)
  if (ms !== null) return new Date(ms).toISOString()
  const raw = typeof record.trade_time === 'string' ? record.trade_time : ''
  const match = /^(\d{4})(\d{2})(\d{2})-(\d{2}):(\d{2}):(\d{2})$/.exec(raw)
  return match
    ? `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.000Z`
    : null
}

export const createIbkrPaperAdapter = (options: IbkrPaperAdapterOptions): IbkrPaperAdapter => {
  if (!isIssuedPaperGuard(options.guard)) {
    throw new Error('the IBKR paper adapter requires a guard built by createPaperGuard')
  }
  const { guard } = options
  const timeoutMs = options.timeoutMs ?? 10_000
  if (!(timeoutMs > 0)) throw new Error('timeoutMs must be positive')
  const retry = options.retry ?? DEFAULT_RETRY
  const rateLimitDelayMs = options.rateLimitDelayMs ?? 5_000
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const random = options.random ?? Math.random
  const allowedReplies = new Set(options.allowedReplyMessageIds ?? [])
  const maxReplyRounds = options.maxReplyRounds ?? 3
  const lookbackDays = Math.min(Math.max(options.tradesLookbackDays ?? 7, 1), 7)
  const account = guard.accountId
  let portfolioPrimed = false

  /** One HTTP exchange, bounded by the timeout, classified into a result. */
  const once = async (
    method: Method,
    path: string,
    body?: unknown
  ): Promise<BrokerResult<unknown>> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const init: RequestInit = {
      method,
      headers:
        body === undefined
          ? { accept: 'application/json', 'user-agent': 'finance-os-broker' }
          : {
              accept: 'application/json',
              'content-type': 'application/json',
              'user-agent': 'finance-os-broker',
            },
      signal: controller.signal,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }
    try {
      const response = await options.fetch(`${guard.gatewayBaseUrl}${path}`, init)
      const raw = await response.text()
      return classify(response, raw)
    } catch {
      if (controller.signal.aborted) {
        return {
          ok: false,
          error: brokerError('timeout', 'timeout', `no answer within ${timeoutMs} ms`),
        }
      }
      return {
        ok: false,
        error: brokerError('network', 'network', 'the gateway could not be reached'),
      }
    } finally {
      clearTimeout(timer)
    }
  }

  const classify = (response: Response, raw: string): BrokerResult<unknown> => {
    const status = response.status
    let json: unknown = null
    let parsed = true
    if (raw.trim() !== '') {
      try {
        json = JSON.parse(raw)
      } catch {
        parsed = false
      }
    }
    const brokerMessage =
      isRecord(json) && typeof json.error === 'string' ? sanitize(json.error) : `HTTP ${status}`
    if (status === 401 || status === 403) {
      if (status === 401) portfolioPrimed = false
      return {
        ok: false,
        error: brokerError(
          'auth',
          status === 401 ? 'not_authenticated' : 'forbidden',
          brokerMessage,
          {
            httpStatus: status,
          }
        ),
      }
    }
    if (status === 429) {
      const seconds = num(response.headers.get('retry-after'))
      return {
        ok: false,
        error: brokerError('rate_limited', 'rate_limited', 'the gateway pacing limit was hit', {
          httpStatus: status,
          ...(seconds !== null && seconds >= 0 ? { retryAfterMs: seconds * 1_000 } : {}),
        }),
      }
    }
    if (status >= 500) {
      return {
        ok: false,
        error: brokerError('server_error', 'server_error', brokerMessage, { httpStatus: status }),
      }
    }
    if (status >= 400) {
      return {
        ok: false,
        error: brokerError('rejected', 'http_client_error', brokerMessage, { httpStatus: status }),
      }
    }
    if (!parsed) {
      return {
        ok: false,
        error: brokerError('server_error', 'malformed_response', 'the gateway answered non-JSON', {
          httpStatus: status,
        }),
      }
    }
    if (isRecord(json) && typeof json.error === 'string') {
      return {
        ok: false,
        error: brokerError('rejected', 'broker_error', brokerMessage, { httpStatus: status }),
      }
    }
    return { ok: true, value: json }
  }

  /** Idempotent read: bounded retries with full jitter; 429 waits at least Retry-After. */
  const read = async (method: Method, path: string): Promise<BrokerResult<unknown>> => {
    let result = await once(method, path)
    for (let attempt = 1; attempt < retry.maxAttempts; attempt += 1) {
      if (result.ok || !RETRYABLE.has(result.error.code)) return result
      const jitter = random() * Math.min(retry.maxDelayMs, retry.baseDelayMs * 2 ** (attempt - 1))
      const delay =
        result.error.code === 'rate_limited'
          ? Math.max(result.error.retryAfterMs ?? rateLimitDelayMs, jitter)
          : jitter
      await sleep(delay)
      result = await once(method, path)
    }
    return result
  }

  const status = async (): Promise<BrokerResult<GatewayStatus>> => {
    const result = await read('POST', '/iserver/auth/status')
    if (!result.ok) return result
    const body = isRecord(result.value) ? result.value : {}
    return {
      ok: true,
      value: {
        authenticated: body.authenticated === true,
        connected: body.connected === true,
        competing: body.competing === true,
      },
    }
  }

  const accounts = async (): Promise<BrokerResult<BrokerAccounts>> => {
    const result = await read('GET', '/iserver/accounts')
    if (!result.ok) return result
    const body = isRecord(result.value) ? result.value : {}
    const list = Array.isArray(body.accounts) ? body.accounts.flatMap(item => text(item) ?? []) : []
    return { ok: true, value: { accounts: list, selectedAccount: text(body.selectedAccount) } }
  }

  /** Session authenticated and every reported account is paper, ours included. */
  const verifySession = async (): Promise<BrokerResult<{ accountId: string }>> => {
    const session = await status()
    if (!session.ok) return session
    if (!session.value.authenticated || !session.value.connected) {
      portfolioPrimed = false
      return {
        ok: false,
        error: brokerError(
          'auth',
          'not_authenticated',
          'the paper gateway session is not authenticated'
        ),
      }
    }
    if (session.value.competing) {
      return {
        ok: false,
        error: brokerError('auth', 'competing_session', 'another session competes for this user'),
      }
    }
    const listed = await accounts()
    if (!listed.ok) return listed
    const verdict = guard.verifyGatewayAccounts(listed.value)
    if (!verdict.ok) {
      return {
        ok: false,
        error: brokerError(
          'auth',
          verdict.reason,
          verdict.reason === 'live_account_detected'
            ? 'the gateway is logged into a non-paper account: submission is impossible'
            : `the gateway does not report paper account ${maskAccountId(account)}`
        ),
      }
    }
    return { ok: true, value: { accountId: account } }
  }

  const refusedLiveAccount = (accountId: string | null) =>
    accountId !== null && !PAPER_ACCOUNT_PATTERN.test(accountId)

  const liveDetected = (): BrokerResult<never> => ({
    ok: false,
    error: brokerError(
      'auth',
      'live_account_detected',
      'the gateway returned data for a non-paper account'
    ),
  })

  const parseOrder = (
    record: Record<string, unknown>,
    fallbackId: string | null
  ): BrokerOrder | null => {
    const brokerOrderId = text(record.orderId) ?? text(record.order_id) ?? fallbackId
    if (brokerOrderId === null) return null
    const filled = num(record.filledQuantity) ?? num(record.cum_fill) ?? 0
    const remaining = num(record.remainingQuantity)
    const total =
      num(record.totalSize) ??
      num(record.total_size) ??
      num(record.size) ??
      (remaining !== null ? filled + remaining : null)
    const rawStatus = text(record.status) ?? text(record.order_status) ?? 'unknown'
    return {
      brokerOrderId,
      clientOrderId: text(record.order_ref) ?? text(record.cOID),
      accountId: text(record.acct) ?? text(record.account),
      conid: text(record.conid),
      side: sideOf(record.side),
      totalQuantity: total,
      filledQuantity: filled,
      averagePrice: num(record.avgPrice) ?? num(record.average_price),
      state: brokerStateOf(rawStatus, filled),
      rawStatus,
    }
  }

  const orders = async (): Promise<BrokerResult<BrokerOrdersSnapshot>> => {
    const session = await verifySession()
    if (!session.ok) return session
    const result = await read('GET', '/iserver/account/orders')
    if (!result.ok) return result
    const body = isRecord(result.value) ? result.value : {}
    const items = Array.isArray(body.orders) ? body.orders.filter(isRecord) : []
    const parsed = items.flatMap(item => parseOrder(item, null) ?? [])
    if (parsed.some(order => refusedLiveAccount(order.accountId))) return liveDetected()
    return {
      ok: true,
      value: {
        orders: parsed.filter(order => order.accountId === null || order.accountId === account),
        complete: body.snapshot === true,
      },
    }
  }

  const orderStatus = async (brokerOrderId: string): Promise<BrokerResult<BrokerOrder>> => {
    if (!ORDER_ID.test(brokerOrderId)) {
      return {
        ok: false,
        error: brokerError('rejected', 'invalid_order_id', 'not a broker order id'),
      }
    }
    const session = await verifySession()
    if (!session.ok) return session
    const result = await read('GET', `/iserver/account/order/status/${brokerOrderId}`)
    if (!result.ok) return result
    const order = isRecord(result.value) ? parseOrder(result.value, brokerOrderId) : null
    if (!order) {
      return {
        ok: false,
        error: brokerError('unknown_state', 'unrecognised_response', 'order status not understood'),
      }
    }
    if (refusedLiveAccount(order.accountId)) return liveDetected()
    return { ok: true, value: order }
  }

  const fills = async (): Promise<BrokerResult<readonly BrokerFill[]>> => {
    const session = await verifySession()
    if (!session.ok) return session
    const result = await read('GET', `/iserver/account/trades?days=${lookbackDays}`)
    if (!result.ok) return result
    const items = Array.isArray(result.value) ? result.value.filter(isRecord) : []
    const parsed: BrokerFill[] = []
    for (const item of items) {
      const executionId = text(item.execution_id)
      const quantity = num(item.size)
      const price = num(item.price)
      if (executionId === null || quantity === null || price === null) continue
      const accountId = text(item.account) ?? text(item.accountCode) ?? text(item.acct)
      if (refusedLiveAccount(accountId)) return liveDetected()
      if (accountId !== null && accountId !== account) continue
      parsed.push({
        executionId,
        brokerOrderId: text(item.order_id) ?? text(item.orderId),
        clientOrderId: text(item.order_ref),
        accountId,
        conid: text(item.conid),
        side: sideOf(item.side),
        quantity: Math.abs(quantity),
        price,
        executedAt: tradeTime(item),
      })
    }
    return { ok: true, value: parsed }
  }

  /** `/portfolio/accounts` must be read once per session before other portfolio endpoints. */
  const primePortfolio = async (): Promise<BrokerResult<null>> => {
    if (portfolioPrimed) return { ok: true, value: null }
    const result = await read('GET', '/portfolio/accounts')
    if (!result.ok) return result
    const listed = Array.isArray(result.value) ? result.value.filter(isRecord) : []
    const ids = listed.flatMap(item => text(item.accountId) ?? text(item.id) ?? [])
    if (ids.some(id => !PAPER_ACCOUNT_PATTERN.test(id))) return liveDetected()
    portfolioPrimed = true
    return { ok: true, value: null }
  }

  const positions = async (): Promise<BrokerResult<readonly BrokerPosition[]>> => {
    const session = await verifySession()
    if (!session.ok) return session
    const primed = await primePortfolio()
    if (!primed.ok) return primed
    const all: BrokerPosition[] = []
    for (let page = 0; page < MAX_POSITION_PAGES; page += 1) {
      const result = await read('GET', `/portfolio/${account}/positions/${page}`)
      if (!result.ok) return result
      const items = Array.isArray(result.value) ? result.value.filter(isRecord) : []
      for (const item of items) {
        const conid = text(item.conid)
        const quantity = num(item.position)
        if (conid === null || quantity === null) continue
        all.push({
          accountId: account,
          conid,
          quantity,
          averageCost: num(item.avgCost) ?? num(item.avgPrice),
          currency: text(item.currency),
        })
      }
      if (items.length < POSITIONS_PAGE_SIZE) break
    }
    return { ok: true, value: all }
  }

  const cash = async (): Promise<BrokerResult<readonly BrokerCash[]>> => {
    const session = await verifySession()
    if (!session.ok) return session
    const primed = await primePortfolio()
    if (!primed.ok) return primed
    const result = await read('GET', `/portfolio/${account}/ledger`)
    if (!result.ok) return result
    const body = isRecord(result.value) ? result.value : {}
    const balances = Object.entries(body).flatMap(([key, value]) => {
      if (!isRecord(value)) return []
      const cashBalance = num(value.cashbalance)
      if (cashBalance === null) return []
      return [
        { currency: text(value.currency) ?? key, cashBalance, settledCash: num(value.settledcash) },
      ]
    })
    return { ok: true, value: balances }
  }

  const settle = async (
    result: BrokerResult<unknown>,
    clientOrderId: string,
    round: number
  ): Promise<SubmitOutcome> => {
    if (!result.ok) {
      const { error } = result
      // The gateway refused the request itself: nothing was placed.
      if (error.code === 'rejected' || error.code === 'auth') {
        return { kind: 'rejected', clientOrderId, error }
      }
      return {
        kind: 'unknown',
        clientOrderId,
        error: brokerError(
          'unknown_state',
          `ambiguous_${error.code}`,
          'the order may or may not exist at the broker; reconciliation decides',
          error.httpStatus === undefined ? {} : { httpStatus: error.httpStatus }
        ),
      }
    }
    const first: unknown = Array.isArray(result.value) ? result.value[0] : result.value
    if (isRecord(first) && first.order_id !== undefined) {
      const brokerOrderId = text(first.order_id)
      if (brokerOrderId === null || !ORDER_ID.test(brokerOrderId)) {
        return {
          kind: 'unknown',
          clientOrderId,
          error: brokerError('unknown_state', 'unrecognised_order_id', 'order id not understood'),
        }
      }
      return {
        kind: 'accepted',
        brokerOrderId,
        clientOrderId,
        state: brokerStateOf(text(first.order_status) ?? 'PendingSubmit', 0),
      }
    }
    if (
      isRecord(first) &&
      first.id !== undefined &&
      (Array.isArray(first.messageIds) || Array.isArray(first.message))
    ) {
      const replyId = text(first.id)
      const messageIds = Array.isArray(first.messageIds)
        ? first.messageIds.flatMap(id => text(id) ?? [])
        : []
      if (replyId === null || !REPLY_ID.test(replyId)) {
        return {
          kind: 'rejected',
          clientOrderId,
          error: brokerError(
            'rejected',
            'malformed_question',
            'a confirmation question was not understood'
          ),
        }
      }
      const accepted =
        round < maxReplyRounds &&
        messageIds.length > 0 &&
        messageIds.every(id => allowedReplies.has(id))
      if (!accepted) {
        // Declined explicitly; an unconfirmed order is never placed either way.
        await once('POST', `/iserver/reply/${replyId}`, { confirmed: false })
        return {
          kind: 'rejected',
          clientOrderId,
          error: brokerError(
            'rejected',
            'confirmation_refused',
            `the broker asked for confirmation (${messageIds.join(', ') || 'no message id'}); not allowlisted`
          ),
        }
      }
      return settle(
        await once('POST', `/iserver/reply/${replyId}`, { confirmed: true }),
        clientOrderId,
        round + 1
      )
    }
    return {
      kind: 'unknown',
      clientOrderId,
      error: brokerError('unknown_state', 'unrecognised_response', 'order response not understood'),
    }
  }

  const submit = async (
    intent: ExecutionIntent,
    submitOptions: SubmitOptions = {}
  ): Promise<SubmitOutcome> => {
    const clientOrderId = clientOrderIdFor(intent)
    const notSent = (
      reason: string,
      message: string,
      code: BrokerError['code'] = 'rejected'
    ): SubmitOutcome => ({
      kind: 'not_sent',
      clientOrderId,
      error: brokerError(code, reason, message),
    })
    if (!guard.coversIntent(intent)) {
      return notSent(
        'intent_not_for_paper_account',
        'the intent is not for the configured paper account'
      )
    }
    if (!intentHashIsIntact(intent)) {
      return notSent('intent_hash_mismatch', 'the intent no longer matches its canonical hash')
    }
    const { conid } = intent.instrument
    if (conid === null) return notSent('missing_conid', 'paper orders need an IBKR conid')
    if (intent.size.kind !== 'quantity') {
      return notSent('quantity_required', 'paper orders are sent by quantity only')
    }
    const session = await verifySession()
    if (!session.ok) return { kind: 'not_sent', clientOrderId, error: session.error }
    if (submitOptions.beforeSend) {
      const verdict = await submitOptions.beforeSend()
      if (!verdict.allowed) return notSent('blocked_before_send', verdict.reason)
    }
    const order = {
      acctId: account,
      conid: Number(conid),
      cOID: clientOrderId,
      orderType: 'LMT',
      price: intent.limitPrice,
      side: intent.side,
      tif: intent.timeInForce,
      quantity: intent.size.quantity,
      outsideRTH: false,
    }
    // Sent exactly once: an ambiguous answer becomes `unknown`, never a retry.
    const placed = await once('POST', `/iserver/account/${account}/orders`, { orders: [order] })
    return settle(placed, clientOrderId, 0)
  }

  const cancel = async (
    brokerOrderId: string
  ): Promise<BrokerResult<{ brokerOrderId: string }>> => {
    if (!ORDER_ID.test(brokerOrderId)) {
      return {
        ok: false,
        error: brokerError('rejected', 'invalid_order_id', 'not a broker order id'),
      }
    }
    const session = await verifySession()
    if (!session.ok) return session
    // Sent once; the acknowledgement does not mean cancelled: status or reconciliation confirms.
    const result = await once('DELETE', `/iserver/account/${account}/order/${brokerOrderId}`)
    if (!result.ok) return result
    if (
      isRecord(result.value) &&
      (result.value.order_id !== undefined || typeof result.value.msg === 'string')
    ) {
      return { ok: true, value: { brokerOrderId } }
    }
    return {
      ok: false,
      error: brokerError(
        'unknown_state',
        'unrecognised_response',
        'cancel response not understood'
      ),
    }
  }

  const keepAlive = async (): Promise<BrokerResult<GatewayStatus>> => {
    const result = await read('POST', '/tickle')
    if (!result.ok) return result
    const body = isRecord(result.value) ? result.value : {}
    const iserver = isRecord(body.iserver) ? body.iserver : {}
    const auth = isRecord(iserver.authStatus) ? iserver.authStatus : {}
    return {
      ok: true,
      value: {
        authenticated: auth.authenticated === true,
        connected: auth.connected === true,
        competing: auth.competing === true,
      },
    }
  }

  return {
    environment: 'paper',
    status,
    accounts,
    preflight: verifySession,
    submit,
    cancel,
    orderStatus,
    orders,
    fills,
    positions,
    cash,
    keepAlive,
  }
}
