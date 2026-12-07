import { canTransition, type IntentState } from '@finance-os/finance-engine/automation'
import { clientOrderIdFor } from './intent'
import type { ExecutionIntent } from './types'

/**
 * The intent journal: the executor's only memory. Every decision is
 * re-derived from it, so a restarted process resumes from what is stored and
 * never from in-process state. Production backs it with the `exec_*` tables
 * (see the package README for the migration it needs); the in-memory
 * implementation below is the reference used by tests.
 */

export type JournalEvent = Readonly<{
  from: IntentState | null
  to: IntentState
  at: string
  detail: Readonly<Record<string, unknown>>
}>

export type JournalApproval = Readonly<{
  /** The canonical hash the owner approved; must equal the stored intent's hash. */
  challengeHash: string
  method: 'admin_session' | 'passkey'
  approvedAt: string
  expiresAt: string
}>

export type JournalFill = Readonly<{
  executionId: string
  quantity: number
  price: number
  executedAt: string | null
}>

export type JournalRecord = Readonly<{
  intent: ExecutionIntent
  state: IntentState
  approval: JournalApproval | null
  clientOrderId: string
  brokerOrderId: string | null
  fills: readonly JournalFill[]
  events: readonly JournalEvent[]
  updatedAt: string
}>

export interface ExecutionJournal {
  get(intentId: string): Promise<JournalRecord | null>
  list(): Promise<readonly JournalRecord[]>
  /** Inserts in PROPOSED unless the id or the canonical hash already exists. */
  create(
    intent: ExecutionIntent,
    at: string
  ): Promise<{ created: true; record: JournalRecord } | { created: false; existing: JournalRecord }>
  /** Compare-and-set: false when the stored state is not `from` or the move is not allowed. */
  transition(input: {
    intentId: string
    from: IntentState
    to: IntentState
    at: string
    detail?: Record<string, unknown>
  }): Promise<boolean>
  /** One approval per intent; false when one is already recorded. */
  recordApproval(intentId: string, approval: JournalApproval): Promise<boolean>
  /** Sets the broker order id once; false when a different one is already recorded. */
  recordBrokerOrder(intentId: string, brokerOrderId: string, at: string): Promise<boolean>
  /** Idempotent by execution id: false when this execution is already recorded. */
  recordFill(intentId: string, fill: JournalFill, at: string): Promise<boolean>
}

const clone = <T>(value: T): T => structuredClone(value)

/**
 * In-memory journal. Records are cloned in and out, like rows, so callers
 * can never mutate stored state by reference. `snapshot()` and the `seed`
 * argument model a process restart.
 */
export const createInMemoryJournal = (seed: readonly JournalRecord[] = []) => {
  const rows = new Map<string, JournalRecord>(seed.map(record => [record.intent.id, clone(record)]))

  const update = (intentId: string, change: (record: JournalRecord) => JournalRecord) => {
    const current = rows.get(intentId)
    if (!current) return false
    rows.set(intentId, change(current))
    return true
  }

  const journal: ExecutionJournal & { snapshot(): JournalRecord[] } = {
    get: async intentId => {
      const record = rows.get(intentId)
      return record ? clone(record) : null
    },
    list: async () => [...rows.values()].map(clone),
    create: async (intent, at) => {
      const existing =
        rows.get(intent.id) ??
        [...rows.values()].find(record => record.intent.canonicalHash === intent.canonicalHash)
      if (existing) return { created: false, existing: clone(existing) }
      const record: JournalRecord = {
        intent: clone(intent),
        state: 'PROPOSED',
        approval: null,
        clientOrderId: clientOrderIdFor(intent),
        brokerOrderId: null,
        fills: [],
        events: [{ from: null, to: 'PROPOSED', at, detail: {} }],
        updatedAt: at,
      }
      rows.set(intent.id, record)
      return { created: true, record: clone(record) }
    },
    transition: async ({ intentId, from, to, at, detail = {} }) => {
      const current = rows.get(intentId)
      if (!current || current.state !== from || !canTransition(from, to)) return false
      rows.set(intentId, {
        ...current,
        state: to,
        events: [...current.events, { from, to, at, detail: clone(detail) }],
        updatedAt: at,
      })
      return true
    },
    recordApproval: async (intentId, approval) => {
      const current = rows.get(intentId)
      if (!current || current.approval) return false
      return update(intentId, record => ({ ...record, approval: clone(approval) }))
    },
    recordBrokerOrder: async (intentId, brokerOrderId, at) => {
      const current = rows.get(intentId)
      if (!current) return false
      if (current.brokerOrderId !== null) return current.brokerOrderId === brokerOrderId
      return update(intentId, record => ({ ...record, brokerOrderId, updatedAt: at }))
    },
    recordFill: async (intentId, fill, at) => {
      const current = rows.get(intentId)
      if (!current || current.fills.some(item => item.executionId === fill.executionId))
        return false
      return update(intentId, record => ({
        ...record,
        fills: [...record.fills, clone(fill)],
        updatedAt: at,
      }))
    },
    snapshot: () => [...rows.values()].map(clone),
  }
  return journal
}

export const filledQuantityOf = (record: Pick<JournalRecord, 'fills'>) =>
  record.fills.reduce((sum, fill) => sum + fill.quantity, 0)
