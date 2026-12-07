import type { IntentState } from '@finance-os/finance-engine/automation'
import { indicativeQuantity } from './intent'
import { filledQuantityOf, type JournalRecord } from './journal'
import type {
  BrokerFill,
  BrokerOrder,
  BrokerOrderState,
  BrokerOrdersSnapshot,
  BrokerPosition,
} from './types'

/**
 * Reconciliation: compares the intent journal with the broker's orders,
 * executions and positions, and classifies every difference. It is a pure
 * report. It never sends, amends or cancels an order; the executor may only
 * copy broker facts into the journal (fills, final states), and a human
 * resolves everything else.
 */

export type ReconciliationClass =
  | 'matched'
  | 'partial_fill'
  | 'missing_at_broker'
  | 'unknown_at_broker'
  | 'quantity_mismatch'

export type ReconciliationEntry = Readonly<{
  classification: ReconciliationClass
  scope: 'order' | 'position'
  intentId: string | null
  clientOrderId: string | null
  brokerOrderId: string | null
  conid: string | null
  journalState: IntentState | null
  brokerState: BrokerOrderState | null
  intendedQuantity: number | null
  journalFilledQuantity: number
  brokerFilledQuantity: number
  detail: string
  /** Broker facts the executor may copy into the journal. */
  brokerOrder: BrokerOrder | null
  brokerFills: readonly BrokerFill[]
}>

export type ReconciliationReport = Readonly<{
  generatedAt: string
  ordersSnapshotComplete: boolean
  positionsChecked: boolean
  entries: readonly ReconciliationEntry[]
  counts: Readonly<Record<ReconciliationClass, number>>
  /** Any orphan, mismatch or missing order: alert, and the executor trips the kill switch. */
  requiresAttention: boolean
}>

const EPSILON = 1e-9
const DAY_MS = 86_400_000

/** Journal states in which the order never left Finance-OS. */
const NEVER_SENT = new Set<IntentState>([
  'PROPOSED',
  'AWAITING_APPROVAL',
  'APPROVED',
  'RISK_REJECTED',
  'EXPIRED',
])
/** Journal states that claim the broker holds (or may hold) the order. */
const EXPECTED_AT_BROKER = new Set<IntentState>([
  'SUBMITTING',
  'SUBMITTED',
  'PARTIALLY_FILLED',
  'FILLED',
  'UNKNOWN',
])
const CLOSED_IN_JOURNAL = new Set<IntentState>(['REJECTED', 'CANCELLED'])
const LIVE_AT_BROKER = new Set<BrokerOrderState>([
  'pending_submit',
  'working',
  'partially_filled',
  'cancel_pending',
])

const sum = (fills: readonly BrokerFill[]) =>
  fills.reduce((total, fill) => total + fill.quantity, 0)

const signed = (side: 'BUY' | 'SELL' | null, quantity: number) =>
  side === 'SELL' ? -quantity : quantity

export const reconcile = (input: {
  now: Date
  records: readonly JournalRecord[]
  orders: BrokerOrdersSnapshot
  fills: readonly BrokerFill[]
  positions?: readonly BrokerPosition[]
  /** Quantity per conid held before paper trading started; enables the position check. */
  positionBaseline?: Readonly<Record<string, number>>
  /** Closed records older than this are not compared (the broker's history is short). */
  lookbackDays?: number
}): ReconciliationReport => {
  const lookbackMs = (input.lookbackDays ?? 7) * DAY_MS
  const seen = new Set<string>()
  // A duplicated delivery of the same execution is one execution.
  const fills = input.fills.filter(fill => {
    if (seen.has(fill.executionId)) return false
    seen.add(fill.executionId)
    return true
  })
  const usedOrders = new Set<BrokerOrder>()
  const usedFills = new Set<BrokerFill>()
  const entries: ReconciliationEntry[] = []

  for (const record of input.records) {
    const matchedOrders = input.orders.orders.filter(
      order =>
        (record.brokerOrderId !== null && order.brokerOrderId === record.brokerOrderId) ||
        order.clientOrderId === record.clientOrderId
    )
    const orderIds = new Set(matchedOrders.map(order => order.brokerOrderId))
    if (record.brokerOrderId !== null) orderIds.add(record.brokerOrderId)
    const matchedFills = fills.filter(
      fill =>
        fill.clientOrderId === record.clientOrderId ||
        (fill.brokerOrderId !== null && orderIds.has(fill.brokerOrderId))
    )
    for (const order of matchedOrders) usedOrders.add(order)
    for (const fill of matchedFills) usedFills.add(fill)

    const intended =
      record.intent.size.kind === 'quantity'
        ? record.intent.size.quantity
        : indicativeQuantity(record.intent)
    const journalFilled = filledQuantityOf(record)
    const [order] = matchedOrders
    const fillsTotal = sum(matchedFills)
    const brokerFilled = order ? Math.max(order.filledQuantity, 0) : fillsTotal
    const base = {
      scope: 'order' as const,
      intentId: record.intent.id,
      clientOrderId: record.clientOrderId,
      brokerOrderId: order?.brokerOrderId ?? record.brokerOrderId,
      conid: record.intent.instrument.conid,
      journalState: record.state,
      brokerState: order?.state ?? null,
      intendedQuantity: intended,
      journalFilledQuantity: journalFilled,
      brokerFilledQuantity: brokerFilled,
      brokerOrder: order ?? null,
      brokerFills: matchedFills,
    }
    const push = (classification: ReconciliationClass, detail: string) =>
      entries.push({ ...base, classification, detail })

    if (matchedOrders.length === 0 && matchedFills.length === 0) {
      const recent = input.now.getTime() - Date.parse(record.updatedAt) <= lookbackMs
      const open = record.state !== 'FILLED'
      if (EXPECTED_AT_BROKER.has(record.state) && (open || recent)) {
        push(
          'missing_at_broker',
          'the journal expects this order at the broker; the broker shows nothing'
        )
      }
      continue
    }
    if (NEVER_SENT.has(record.state)) {
      push('unknown_at_broker', 'the broker holds an order the journal never submitted')
      continue
    }
    if (matchedOrders.length > 1) {
      push(
        'quantity_mismatch',
        'several broker orders carry this client order id (duplicate submission)'
      )
      continue
    }
    if (CLOSED_IN_JOURNAL.has(record.state) && order && LIVE_AT_BROKER.has(order.state)) {
      push('unknown_at_broker', 'the broker order is live while the journal considers it closed')
      continue
    }
    if (order && fillsTotal > order.filledQuantity + EPSILON) {
      push('quantity_mismatch', 'executions exceed the order’s cumulative fill')
      continue
    }
    if (order?.totalQuantity !== null && order?.totalQuantity !== undefined) {
      if (Math.abs(order.totalQuantity - intended) > EPSILON) {
        push('quantity_mismatch', 'the broker order size differs from the intent')
        continue
      }
    }
    if (brokerFilled > intended + EPSILON) {
      push('quantity_mismatch', 'the broker filled more than the intent')
      continue
    }
    if (journalFilled > brokerFilled + EPSILON) {
      push('quantity_mismatch', 'the journal records fills the broker does not show')
      continue
    }
    if (brokerFilled > EPSILON && brokerFilled < intended - EPSILON) {
      push('partial_fill', 'partially filled at the broker')
      continue
    }
    push('matched', 'journal and broker agree')
  }

  for (const order of input.orders.orders) {
    if (usedOrders.has(order)) continue
    const orphanFills = fills.filter(
      fill =>
        !usedFills.has(fill) &&
        (fill.brokerOrderId === order.brokerOrderId ||
          (order.clientOrderId !== null && fill.clientOrderId === order.clientOrderId))
    )
    for (const fill of orphanFills) usedFills.add(fill)
    entries.push({
      classification: 'unknown_at_broker',
      scope: 'order',
      intentId: null,
      clientOrderId: order.clientOrderId,
      brokerOrderId: order.brokerOrderId,
      conid: order.conid,
      journalState: null,
      brokerState: order.state,
      intendedQuantity: null,
      journalFilledQuantity: 0,
      brokerFilledQuantity: order.filledQuantity,
      detail: 'the broker holds an order the journal does not know (orphan)',
      brokerOrder: order,
      brokerFills: orphanFills,
    })
  }
  const orphanFills = new Map<string, BrokerFill[]>()
  for (const fill of fills) {
    if (usedFills.has(fill)) continue
    const key = fill.brokerOrderId ?? fill.clientOrderId ?? fill.executionId
    orphanFills.set(key, [...(orphanFills.get(key) ?? []), fill])
  }
  for (const group of orphanFills.values()) {
    const [first] = group
    if (!first) continue
    entries.push({
      classification: 'unknown_at_broker',
      scope: 'order',
      intentId: null,
      clientOrderId: first.clientOrderId,
      brokerOrderId: first.brokerOrderId,
      conid: first.conid,
      journalState: null,
      brokerState: null,
      intendedQuantity: null,
      journalFilledQuantity: 0,
      brokerFilledQuantity: sum(group),
      detail: 'the broker shows executions the journal does not know (orphan)',
      brokerOrder: null,
      brokerFills: group,
    })
  }

  const positionsChecked = input.positions !== undefined && input.positionBaseline !== undefined
  if (input.positions && input.positionBaseline) {
    const expected = new Map<string, number>(Object.entries(input.positionBaseline))
    for (const record of input.records) {
      const { conid } = record.intent.instrument
      if (conid === null) continue
      expected.set(
        conid,
        (expected.get(conid) ?? 0) + signed(record.intent.side, filledQuantityOf(record))
      )
    }
    const actual = new Map<string, number>()
    for (const position of input.positions) {
      actual.set(position.conid, (actual.get(position.conid) ?? 0) + position.quantity)
    }
    for (const conid of new Set([...expected.keys(), ...actual.keys()])) {
      const want = expected.get(conid) ?? 0
      const have = actual.get(conid) ?? 0
      if (Math.abs(want - have) <= EPSILON) continue
      entries.push({
        classification: 'quantity_mismatch',
        scope: 'position',
        intentId: null,
        clientOrderId: null,
        brokerOrderId: null,
        conid,
        journalState: null,
        brokerState: null,
        intendedQuantity: want,
        journalFilledQuantity: want,
        brokerFilledQuantity: have,
        detail: `position ${have} at the broker, ${want} expected from the baseline and the journal`,
        brokerOrder: null,
        brokerFills: [],
      })
    }
  }

  const counts: Record<ReconciliationClass, number> = {
    matched: 0,
    partial_fill: 0,
    missing_at_broker: 0,
    unknown_at_broker: 0,
    quantity_mismatch: 0,
  }
  for (const entry of entries) counts[entry.classification] += 1
  return {
    generatedAt: input.now.toISOString(),
    ordersSnapshotComplete: input.orders.complete,
    positionsChecked,
    entries,
    counts,
    requiresAttention:
      counts.missing_at_broker + counts.unknown_at_broker + counts.quantity_mismatch > 0,
  }
}
