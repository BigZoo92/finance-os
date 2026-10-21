import type { IntentState } from '@finance-os/finance-engine/automation'

/**
 * The broker boundary (AlphaFabric AF-08). Two environments exist and no
 * third one can be named: there is no live adapter, no live type and no
 * configuration value that produces one. Going live would need new code, a
 * migration and a separate written authorization (see `live-gate.ts`).
 */
export type BrokerEnvironment = 'simulation' | 'paper'

export const BROKER_ENVIRONMENTS: readonly BrokerEnvironment[] = ['simulation', 'paper']

export const isBrokerEnvironment = (value: unknown): value is BrokerEnvironment =>
  value === 'simulation' || value === 'paper'

export type OrderSide = 'BUY' | 'SELL'
export type TimeInForce = 'DAY' | 'GTC'

/** An instrument as the broker knows it (IBKR conid) and as the owner reads it (ISIN). */
export type InstrumentRef = Readonly<{
  conid: string | null
  isin: string | null
  symbol: string | null
  /** ISO 4217 currency the limit price is expressed in. */
  currency: string
}>

/** Paper submission only accepts a quantity; a notional is kept for simulation. */
export type OrderSize =
  | Readonly<{ kind: 'quantity'; quantity: number }>
  | Readonly<{ kind: 'notional'; notional: number }>

/** The limit is bounded by a recent reference price (07 §10, price collar). */
export type PriceCollar = Readonly<{
  referencePrice: number
  referenceAsOf: string
  maxDeviationPct: number
}>

/** The stored decision the intent comes from: a DecisionEpisode and its selected action. */
export type IntentSource = Readonly<{ decisionEpisodeId: string; selectedActionId: string }>

/**
 * An order proposal, immutable once created (`createExecutionIntent` freezes
 * it). `canonicalHash` covers every material field; approvals and the
 * client order id are bound to it.
 */
export type ExecutionIntent = Readonly<{
  id: string
  canonicalHash: string
  environment: BrokerEnvironment
  venueId: string
  accountId: string
  instrument: InstrumentRef
  side: OrderSide
  size: OrderSize
  limitPrice: number
  collar: PriceCollar
  /** Largest notional the order can reach at its limit, in EUR. Caps apply to it. */
  notionalEur: number
  timeInForce: TimeInForce
  source: IntentSource
  createdAt: string
}>

/**
 * Normalised broker-side order state. IBKR statuses (PendingSubmit,
 * PreSubmitted, Submitted, Filled, PendingCancel, PreCancelled, Cancelled,
 * Inactive) map onto it; anything else is `unknown`.
 */
export type BrokerOrderState =
  | 'pending_submit'
  | 'working'
  | 'partially_filled'
  | 'filled'
  | 'cancel_pending'
  | 'cancelled'
  | 'rejected'
  | 'unknown'

/** Where each broker state lands in the existing IntentState machine (finance-engine). */
export const INTENT_STATE_FOR_BROKER_STATE: Readonly<Record<BrokerOrderState, IntentState>> = {
  pending_submit: 'SUBMITTED',
  working: 'SUBMITTED',
  cancel_pending: 'SUBMITTED',
  partially_filled: 'PARTIALLY_FILLED',
  filled: 'FILLED',
  cancelled: 'CANCELLED',
  rejected: 'REJECTED',
  unknown: 'UNKNOWN',
}

export type BrokerErrorCode =
  | 'timeout'
  | 'rate_limited'
  | 'server_error'
  | 'network'
  | 'rejected'
  | 'unknown_state'
  | 'auth'

/**
 * A safe, normalised error: `reason` is a machine code, `message` a short
 * human text that never carries a secret, a session value or a raw payload.
 */
export type BrokerError = Readonly<{
  code: BrokerErrorCode
  reason: string
  message: string
  httpStatus?: number
  retryAfterMs?: number
}>

export type BrokerResult<T> = { ok: true; value: T } | { ok: false; error: BrokerError }

export type GatewayStatus = Readonly<{
  authenticated: boolean
  connected: boolean
  competing: boolean
}>

export type BrokerAccounts = Readonly<{
  accounts: readonly string[]
  selectedAccount: string | null
}>

export type BrokerOrder = Readonly<{
  brokerOrderId: string
  clientOrderId: string | null
  accountId: string | null
  conid: string | null
  side: OrderSide | null
  totalQuantity: number | null
  filledQuantity: number
  averagePrice: number | null
  state: BrokerOrderState
  /** The broker's own status text, kept for diagnosis. */
  rawStatus: string
}>

export type BrokerOrdersSnapshot = Readonly<{
  orders: readonly BrokerOrder[]
  /** True only when the broker says the list is a full snapshot. */
  complete: boolean
}>

export type BrokerFill = Readonly<{
  executionId: string
  brokerOrderId: string | null
  clientOrderId: string | null
  accountId: string | null
  conid: string | null
  side: OrderSide | null
  quantity: number
  price: number
  executedAt: string | null
}>

export type BrokerPosition = Readonly<{
  accountId: string
  conid: string
  quantity: number
  averageCost: number | null
  currency: string | null
}>

export type BrokerCash = Readonly<{
  currency: string
  cashBalance: number
  settledCash: number | null
}>

/**
 * Outcome of one submission attempt. `not_sent` and `rejected` are definite:
 * the broker holds no order. `unknown` is ambiguous (timeout, partition, 5xx
 * after the request left): the order may exist, so it is never re-sent and
 * reconciliation settles it through the client order id.
 */
export type SubmitOutcome =
  | Readonly<{
      kind: 'accepted'
      brokerOrderId: string
      clientOrderId: string
      state: BrokerOrderState
    }>
  | Readonly<{ kind: 'not_sent'; clientOrderId: string; error: BrokerError }>
  | Readonly<{ kind: 'rejected'; clientOrderId: string; error: BrokerError }>
  | Readonly<{ kind: 'unknown'; clientOrderId: string; error: BrokerError }>

export type SubmitOptions = Readonly<{
  /**
   * Called immediately before the order request leaves; a refusal stops the
   * submission (`not_sent`). The executor re-reads the kill switch here.
   */
  beforeSend?: () => Promise<{ allowed: true } | { allowed: false; reason: string }>
}>

/**
 * The one interface every execution path implements. `E` is the environment
 * the adapter is pinned to; no implementation exists for anything else.
 */
export interface BrokerAdapter<E extends BrokerEnvironment = BrokerEnvironment> {
  readonly environment: E
  status(): Promise<BrokerResult<GatewayStatus>>
  accounts(): Promise<BrokerResult<BrokerAccounts>>
  /** Session + account verification that submission requires; no order is sent. */
  preflight(): Promise<BrokerResult<{ accountId: string }>>
  submit(intent: ExecutionIntent, options?: SubmitOptions): Promise<SubmitOutcome>
  cancel(brokerOrderId: string): Promise<BrokerResult<{ brokerOrderId: string }>>
  orderStatus(brokerOrderId: string): Promise<BrokerResult<BrokerOrder>>
  orders(): Promise<BrokerResult<BrokerOrdersSnapshot>>
  fills(): Promise<BrokerResult<readonly BrokerFill[]>>
  positions(): Promise<BrokerResult<readonly BrokerPosition[]>>
  cash(): Promise<BrokerResult<readonly BrokerCash[]>>
}

export type KillSwitchState = 'ARMED' | 'TRIPPED' | 'RECOVERY'

export type VenueAuthorization = 'authorized' | 'struck_off' | 'not_listed' | 'unknown'

export const brokerError = (
  code: BrokerErrorCode,
  reason: string,
  message: string,
  extra: { httpStatus?: number; retryAfterMs?: number } = {}
): BrokerError => ({ code, reason, message, ...extra })
